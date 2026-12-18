'use strict';
// Aircraft / jump / parachute-landing protocol tests with real WebSocket clients and real server processes.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const WebSocket = require('ws');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const procs = [];
function startServer(port, env) {
  const p = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { ...process.env, PORT: String(port), MIN_PLAYERS: '2', COUNTDOWN_S: '1', RECONNECT_MS: '60000', ENDRETURN_MS: '800', DROP: '1', ROUTE_T: '8', QUIET: '1', ...env }, stdio: 'ignore' });
  procs.push(p); return p;
}
async function waitHealth(port) { for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${port}/health`); return } catch { await sleep(100) } } throw new Error('no server') }
function client(port, name) {
  const c = { msgs: [], waiters: [] };
  c.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  c.open = new Promise((res, rej) => { c.ws.on('open', res); c.ws.on('error', rej) });
  c.ws.on('message', raw => { const m = JSON.parse(raw); c.msgs.push(m); if (m.t === 'welcome') c.id = m.id;
    c.waiters = c.waiters.filter(w => { if (w.pred(m)) { w.res(m); return false } return true }) });
  c.send = o => c.ws.send(JSON.stringify(o));
  c.next = (pred, ms = 6000) => new Promise((res, rej) => { const hit = c.msgs.find(pred); if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error('timeout')), ms); c.waiters.push({ pred, res: m => { clearTimeout(t); res(m) } }) });
  c.last = t => [...c.msgs].reverse().find(m => m.t === t);
  c.hello = async () => { c.send({ t: 'hello', name }); await c.next(m => m.t === 'welcome') };
  return c;
}
async function setupMatch(port, names = ['Pilot1', 'Pilot2']) {
  const cs = names.map(n => client(port, n)); await Promise.all(cs.map(c => c.open)); for (const c of cs) await c.hello();
  const [host, ...rest] = cs;
  host.send({ t: 'create' }); const code = (await host.next(m => m.t === 'room')).room.code;
  host.send({ t: 'map', map: 'park' });
  for (const c of rest) { c.send({ t: 'join', code }); await c.next(m => m.t === 'room'); c.send({ t: 'ready', v: true }) }
  await sleep(120); host.send({ t: 'start' });
  const drop = await host.next(m => m.t === 'phase' && m.phase === 'drop', 6000);
  return { cs, host, rest, drop };
}
// wait until the plane is over the map (|x| < bound), then return its current position
async function planeOverMap(drop) {
  const T = drop.route.T;
  for (;;) {
    const k = (Date.now() - drop.startAt) / 1000 / T;
    const x = drop.route.s[0] + (drop.route.e[0] - drop.route.s[0]) * k;
    if (k >= 0.35 && k <= 0.9 && Math.abs(x) >= 45) return { x, z: drop.route.s[2] + (drop.route.e[2] - drop.route.s[2]) * k };   // outside the mall roof footprint
    if (k > 0.9) throw new Error('route finished without a valid window');
    await sleep(100);
  }
}
let PORT1, PORT2;
before(async () => {
  PORT1 = 19200 + Math.floor(Math.random() * 300); PORT2 = PORT1 + 1;
  startServer(PORT1, { DROP_MAX_MS: '90000' }); startServer(PORT2, { DROP_MAX_MS: '2500' });
  await waitHealth(PORT1); await waitHealth(PORT2);
});
after(() => procs.forEach(p => { try { p.kill() } catch {} }));

test('drop phase: countdown → drop (with plane route) → live after everyone lands', async () => {
  const { cs, host, drop } = await setupMatch(PORT1);
  assert.equal(drop.route.s[1], 160, 'plane flies at 160 m altitude');
  assert.ok(drop.startAt && drop.serverNow);
  const { x: px, z: pz } = await planeOverMap(drop);
  for (const c of cs) c.send({ t: 'jump', x: px, y: 158, z: pz });
  await host.next(m => m.t === 'event' && m.ev === 'jump' && m.id === cs[0].id, 3000);
  await sleep(3200);
  for (const c of cs) c.send({ t: 'land', x: px + 5, y: 0, z: pz + 5 });
  const live = await host.next(m => m.t === 'phase' && m.phase === 'live', 4000);
  assert.ok(live.spawns, 'live carries landed positions');
  cs.forEach(c => c.ws.close());
});

test('jump is rejected when the plane is not over the drop zone', async () => {
  const { cs, host } = await setupMatch(PORT1, ['Far1', 'Far2']);
  cs[0].send({ t: 'jump', x: 170, y: 160, z: 170 });           // far corner of the map: not under the plane
  const e = await cs[0].next(m => m.t === 'err' && /jump rejected/.test(m.msg), 3000);
  assert.ok(e);
  cs.forEach(c => c.ws.close());
});

test('landing is rejected too early and when outside the map', async () => {
  const { cs, host } = await setupMatch(PORT1, ['Early1', 'Early2']);
  const drop = await host.next(m => m.t === 'phase' && m.phase === 'drop');
  const { x: px, z: pz } = await planeOverMap(drop);
  cs[0].send({ t: 'jump', x: px, y: 158, z: pz });
  await cs[0].next(m => m.t === 'event' && m.ev === 'jump', 3000);
  cs[0].send({ t: 'land', x: px, y: 0, z: pz });
  const early = await cs[0].next(m => m.t === 'err' && /too early/.test(m.msg), 3000); assert.ok(early);
  await sleep(3100);
  cs[0].send({ t: 'land', x: 400, y: 0, z: 0 });
  const out = await cs[0].next(m => m.t === 'err' && /outside map|drift/.test(m.msg), 3000); assert.ok(out);
  cs.forEach(c => c.ws.close());
});

test('vertical speed limit: a 150 m drop in 100 ms during freefall is rejected (correction sent)', async () => {
  const { cs, host } = await setupMatch(PORT1, ['Fall1', 'Fall2']);
  const drop = await host.next(m => m.t === 'phase' && m.phase === 'drop');
  const { x: px, z: pz } = await planeOverMap(drop);
  cs[0].send({ t: 'jump', x: px, y: 158, z: pz }); await cs[0].next(m => m.t === 'event' && m.ev === 'jump', 3000);
  cs[0].send({ t: 'state', x: px, y: 8, z: pz, ry: 0, anim: 'Fall' });    // 150 m in one update: impossible
  const corr = await cs[0].next(m => m.t === 'correct', 2000);
  assert.ok(corr.y > 100, 'server keeps the authoritative (high) altitude');
  cs.forEach(c => c.ws.close());
});

test('forced landing: players who never jump are placed and the match goes live (timeout path)', async () => {
  const { cs, host } = await setupMatch(PORT2, ['Stay1', 'Stay2']);
  const forced = await cs[0].next(m => m.t === 'event' && m.ev === 'forced-land', 6000);
  assert.ok(forced);
  const live = await host.next(m => m.t === 'phase' && m.phase === 'live', 6000);
  assert.ok(live);
  cs.forEach(c => c.ws.close());
});

test('reconnect during the drop resends the drop phase (plane route) to the returning player', async () => {
  const { cs, host } = await setupMatch(PORT1, ['Back1', 'Back2']);
  const tok = cs[1].msgs.find(m => m.t === 'welcome').token;
  cs[1].ws.close(); await sleep(200);
  const c = client(PORT1, 'Back2'); await c.open;
  c.send({ t: 'hello', name: 'Back2', token: tok });
  const re = await c.next(m => m.t === 'phase' && m.phase === 'drop', 3000);
  assert.ok(re.route && re.startAt);
  c.ws.close(); cs[0].ws.close(); host.ws.close();
});

test('the mall has no aircraft: a mall match goes straight to live after the countdown', async () => {
  const cs = ['Ground1', 'Ground2'].map(n => client(PORT1, n)); await Promise.all(cs.map(c => c.open)); for (const c of cs) await c.hello();
  const [host, guest] = cs;
  host.send({ t: 'create' }); const code = (await host.next(m => m.t === 'room')).room.code;
  guest.send({ t: 'join', code }); await guest.next(m => m.t === 'room'); guest.send({ t: 'ready', v: true });
  await sleep(120); host.send({ t: 'start' });
  const live = await host.next(m => m.t === 'phase' && (m.phase === 'live' || m.phase === 'drop'), 8000);
  assert.equal(live.phase, 'live', 'mall must not enter the drop phase');
  assert.ok(live.spawns, 'mall players get ground spawns');
  cs.forEach(c => c.ws.close());
});
