'use strict';
// Protocol / authority tests with REAL ws clients against a real server process (no bots).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');
const PORT = 18090 + Math.floor(Math.random() * 500);
let srv;
const URL = `ws://127.0.0.1:${PORT}/ws`;
before(async () => {
  srv = spawn(process.execPath, [require('path').join(__dirname, 'server.js')], { env: { ...process.env, PORT, MIN_PLAYERS: '2', COUNTDOWN_S: '1', LOBBY_AUTOSTART_S: '1', RECONNECT_MS: '1500', ENDRETURN_MS: '800', MAX_HIT_DIST: '15', DROP: '0', QUIET: '1' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/health`); return } catch { await sleep(100) } }
  throw new Error('server did not start');
});
after(() => { try { srv.kill() } catch {} });
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* minimal client: keeps every message, lets tests await the next message of a given type */
function client(name, token) {
  const c = { msgs: [], waiters: [], ws: null, token: null, id: null };
  c.ws = new WebSocket(URL);
  c.open = new Promise((res, rej) => { c.ws.on('open', res); c.ws.on('error', rej) });
  c.ws.on('message', raw => {
    const m = JSON.parse(raw); c.msgs.push(m);
    if (m.t === 'welcome') { c.id = m.id; c.token = m.token }
    c.waiters = c.waiters.filter(w => { if (w.pred(m)) { w.res(m); return false } return true });
  });
  c.send = o => c.ws.send(JSON.stringify(o));
  c.next = (pred, ms = 4000) => new Promise((res, rej) => {
    const hit = c.msgs.find(pred); if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error('timeout waiting for message')), ms);
    c.waiters.push({ pred, res: m => { clearTimeout(t); res(m) } });
  });
  c.last = t => [...c.msgs].reverse().find(m => m.t === t);
  c.hello = () => { c.send({ t: 'hello', name, token }); return c.next(m => m.t === 'welcome') };
  c.close = () => c.ws.close();
  return c;
}
const roomOf = c => c.last('room')?.room;

/* legal, speed-limited walk (server rejects teleports); ~3.3 m per 150 ms ≈ 22 m/s burst limit-safe */
async function walk(c, x0, x1, z) {
  const step = x1 > x0 ? 3.3 : -3.3; let x = x0;
  while (Math.abs(x1 - x) > 3.3) { x += step; c.send({ t: 'state', x, y: 0, z, ry: 0, anim: 'Run' }); await sleep(150) }
  c.send({ t: 'state', x: x1, y: 0, z, ry: 0, anim: 'Run' }); await sleep(150);
}
test('room: create, join by code, both see the player list', async () => {
  const a = client('Alice'); await a.open; await a.hello();
  a.send({ t: 'create' }); const ra = (await a.next(m => m.t === 'room')).room;
  assert.match(ra.code, /^[A-Z0-9]{5}$/);
  const b = client('Bob'); await b.open; await b.hello();
  b.send({ t: 'join', code: ra.code.toLowerCase() });
  await b.next(m => m.t === 'room' && m.room.players.length === 2);
  const rb = roomOf(b);
  assert.equal(rb.code, ra.code); assert.equal(rb.players.length, 2); assert.equal(rb.host, a.id);
  a.close(); b.close();
});

test('room: unknown code is rejected', async () => {
  const c = client('Eve'); await c.open; await c.hello();
  c.send({ t: 'join', code: 'ZZZZZ' }); const e = await c.next(m => m.t === 'err'); assert.match(e.msg, /not found/);
  c.close();
});

test('lobby: start is host-only, requires ready, then countdown -> live with distinct spawns', async () => {
  const a = client('Hostie'), b = client('Guest'); await a.open; await b.open; await a.hello(); await b.hello();
  a.send({ t: 'create' }); const code = (await a.next(m => m.t === 'room')).room.code;
  b.send({ t: 'join', code }); await b.next(m => m.t === 'room');
  b.send({ t: 'start' }); await b.next(m => m.t === 'err' && /host only/.test(m.msg));
  a.send({ t: 'start' }); await a.next(m => m.t === 'err' && /ready/.test(m.msg));
  b.send({ t: 'ready', v: true }); await a.next(m => m.t === 'room' && m.room.players.find(p => p.id === b.id)?.ready);
  a.send({ t: 'start' });
  await a.next(m => m.t === 'phase' && m.phase === 'countdown');
  const live = await a.next(m => m.t === 'phase' && m.phase === 'live', 5000);
  const s = Object.values(live.spawns); assert.equal(s.length, 2); assert.notDeepEqual(s[0], s[1]);
  a.close(); b.close();
});

test('state sync: positions are relayed at 10 Hz; teleports are rejected (anti-cheat)', async () => {
  const a = client('Mover'), b = client('Watcher'); await a.open; await b.open; await a.hello(); await b.hello();
  a.send({ t: 'create' }); const code = (await a.next(m => m.t === 'room')).room.code;
  b.send({ t: 'join', code }); await b.next(m => m.t === 'room');
  b.send({ t: 'ready', v: true }); await sleep(100); a.send({ t: 'start' });
  await a.next(m => m.t === 'phase' && m.phase === 'live', 6000);
  a.send({ t: 'state', x: 0, y: 0, z: 60, ry: 1, anim: 'Run' }); await sleep(160);
  const snap = await b.next(m => m.t === 'snap' && m.p.find(p => p.id === a.id && Math.abs(p.z - 60) < .01), 2000);
  assert.ok(snap);
  a.send({ t: 'state', x: 0, y: 0, z: 160, ry: 0, anim: 'Idle' }); await sleep(250);   // 100 m teleport
  const later = b.msgs.filter(m => m.t === 'snap').flatMap(m => m.p).filter(p => p.id === a.id).pop();
  assert.ok(Math.abs(later.z - 60) < 1, 'teleport must not be accepted, got z=' + later.z);
  a.close(); b.close();
});

test('loot: two players claim the same item — exactly one wins', async () => {
  const a = client('Greedy'), b = client('Fast'); await a.open; await b.open; await a.hello(); await b.hello();
  a.send({ t: 'create' }); const code = (await a.next(m => m.t === 'room')).room.code;
  b.send({ t: 'join', code }); await b.next(m => m.t === 'room');
  b.send({ t: 'ready', v: true }); await sleep(100); a.send({ t: 'start' });
  await a.next(m => m.t === 'phase' && m.phase === 'live', 6000);
  a.send({ t: 'loot', id: 'a3' }); b.send({ t: 'loot', id: 'a3' });
  const ra = await a.next(m => m.t === 'loot' && m.id === 'a3'); const rb = await b.next(m => m.t === 'loot' && m.id === 'a3');
  assert.equal([ra.ok, rb.ok].filter(Boolean).length, 1, 'exactly one claim must succeed');
  a.send({ t: 'loot', id: 'zzz' }); await sleep(50); assert.equal(a.last('loot').ok, false);
  a.close(); b.close();
});

test('combat: validated hits, cooldown, distance check, damage clamp, elimination and winner', async () => {
  const a = client('Shooter'), b = client('Target'); await a.open; await b.open; await a.hello(); await b.hello();
  a.send({ t: 'create' }); const code = (await a.next(m => m.t === 'room')).room.code;
  b.send({ t: 'join', code }); await b.next(m => m.t === 'room');
  b.send({ t: 'ready', v: true }); await sleep(100); a.send({ t: 'start' });
  await a.next(m => m.t === 'phase' && m.phase === 'live', 6000);
  const sp = (await a.last('phase') || {}).spawns || {};
  const sa = sp[a.id], sb = sp[b.id]; assert.ok(sa && sb, 'spawns are assigned to live players');
  a.send({ t: 'state', x: sa[0], y: 0, z: sa[1], ry: 0, anim: '' }); b.send({ t: 'state', x: sb[0], y: 0, z: sb[1], ry: 0, anim: '' }); await sleep(150);
  a.send({ t: 'hit', target: b.id, dmg: 60 });
  const h1 = await b.next(m => m.t === 'hp' && m.id === b.id, 2000); assert.equal(h1.hp, 40);
  a.send({ t: 'hit', target: b.id, dmg: 60 }); await sleep(20);          // inside cooldown → ignored
  assert.equal(b.last('hp').hp, 40, 'hit inside cooldown must be ignored');
  await walk(b, sb[0], sa[0] + 30, sb[1]);                     // legal walk to 30 m away (limit 15 m)
  await sleep(80); a.send({ t: 'hit', target: b.id, dmg: 5 }); await sleep(60);
  assert.equal(b.last('hp').hp, 40, 'hit from afar must be rejected');
  await walk(b, sa[0] + 30, sb[0], sb[1]); await sleep(80);
  a.send({ t: 'hit', target: b.id, dmg: 99999 });
  const el = await a.next(m => m.t === 'elim' && m.id === b.id, 2000);
  assert.equal(el.by, a.id);
  const end = await a.next(m => m.t === 'end', 2000);
  assert.equal(end.winner, a.id); assert.equal(end.winnerName, 'Shooter');
  a.close(); b.close();
});

test('disconnect → reconnect within grace keeps the same identity and room', async () => {
  const a = client('Stayer'), b = client('Leaver'); await a.open; await b.open; await a.hello(); const bw = await b.hello();
  a.send({ t: 'create' }); const code = (await a.next(m => m.t === 'room')).room.code;
  b.send({ t: 'join', code }); await b.next(m => m.t === 'room');
  b.close(); await a.next(m => m.t === 'event' && m.ev === 'disconnected' && m.id === bw.id, 2000);
  const b2 = client('Leaver', bw.token); await b2.open;
  const w2 = await b2.hello();
  assert.equal(w2.id, bw.id, 'same player id after reconnect'); assert.equal(w2.reconnected, true);
  const rb = await b2.next(m => m.t === 'room' && m.room.code === code, 2000);
  assert.equal(rb.room.players.filter(p => p.id === bw.id && p.connected).length, 1);
  a.close(); b2.close();
});

test('host migration: when the host leaves, the next player becomes host', async () => {
  const a = client('Host1'), b = client('Next1'); await a.open; await b.open; await a.hello(); await b.hello();
  a.send({ t: 'create' }); const code = (await a.next(m => m.t === 'room')).room.code;
  b.send({ t: 'join', code }); await b.next(m => m.t === 'room');
  a.send({ t: 'leave' }); const r = await b.next(m => m.t === 'room' && m.room.players.length === 1, 2000);
  assert.equal(r.room.host, b.id);
  b.close();
});

test('public queue: two strangers are matched into the same room and auto-start', async () => {
  const c = client('Qa'), d = client('Qb'); await c.open; await d.open; await c.hello(); await d.hello();
  c.send({ t: 'queue' }); const rc = (await c.next(m => m.t === 'room')).room;
  d.send({ t: 'queue' }); const rd = (await d.next(m => m.t === 'room')).room;
  assert.equal(rc.code, rd.code, 'same public room');
  const live = await c.next(m => m.t === 'phase' && m.phase === 'countdown', 6000);
  assert.ok(live);
  c.close(); d.close();
});

test('three players: last one standing wins; winner order is reported', async () => {
  const cs = ['Tri1', 'Tri2', 'Tri3'].map(n => client(n)); await Promise.all(cs.map(c => c.open)); for (const c of cs) await c.hello();
  const [a, b, c3] = cs;
  a.send({ t: 'create' }); const code = (await a.next(m => m.t === 'room')).room.code;
  for (const x of [b, c3]) { x.send({ t: 'join', code }); await x.next(m => m.t === 'room'); x.send({ t: 'ready', v: true }) }
  await sleep(120); a.send({ t: 'start' });
  await a.next(m => m.t === 'phase' && m.phase === 'live', 6000);
  for (const x of cs) x.send({ t: 'state', x: 0, y: 0, z: 60, ry: 0, anim: '' });
  await sleep(150);
  a.send({ t: 'hit', target: b.id, dmg: 200 }); await a.next(m => m.t === 'elim' && m.id === b.id, 2000);
  await sleep(40);
  a.send({ t: 'hit', target: c3.id, dmg: 200 }); await sleep(10);   // b eliminated; a vs c3 still alive → 2 alive
  // c3 is eliminated by a only after cooldown
  await sleep(80); a.send({ t: 'hit', target: c3.id, dmg: 200 });
  const end = await a.next(m => m.t === 'end', 3000);
  assert.equal(end.winner, a.id);
  assert.equal(end.order[0], a.id); assert.equal(end.order.length, 3);
  cs.forEach(x => x.close());
});

test('match end returns the room to the lobby', async () => {
  const a = client('Ret1'), b = client('Ret2'); await a.open; await b.open; await a.hello(); await b.hello();
  a.send({ t: 'create' }); const code = (await a.next(m => m.t === 'room')).room.code;
  b.send({ t: 'join', code }); await b.next(m => m.t === 'room');
  b.send({ t: 'ready', v: true }); await sleep(100); a.send({ t: 'start' });
  await a.next(m => m.t === 'phase' && m.phase === 'live', 6000);
  a.send({ t: 'state', x: 0, y: 0, z: 60, ry: 0, anim: '' }); b.send({ t: 'state', x: 5, y: 0, z: 60, ry: 0, anim: '' }); await sleep(150);
  a.send({ t: 'hit', target: b.id, dmg: 500 }); await a.next(m => m.t === 'end', 2000);
  const lobby = await a.next(m => m.t === 'phase' && m.phase === 'lobby', 3000);
  assert.ok(lobby);
  a.close(); b.close();
});

// Origin allow-list: a page from a foreign origin must not be able to open the realtime socket.
test('origin allow-list: a foreign origin is refused, the configured origin is accepted', async () => {
  const port = 19800 + Math.floor(Math.random() * 150);
  const p = spawn(process.execPath, [require('path').join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(port), ALLOWED_ORIGINS: 'https://game.example.github.io', QUIET: '1' }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${port}/health`); break } catch { await sleep(100) } }
    const refused = await new Promise(res => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'https://evil.example' } });
      ws.on('open', () => { ws.close(); res('opened') });
      ws.on('error', e => res(String(e.message)));
      ws.on('unexpected-response', (req, r) => res(String(r.statusCode)));
    });
    assert.ok(/403|Unexpected server response|refused|origin/i.test(refused), 'foreign origin must be refused, got: ' + refused);
    const accepted = await new Promise(res => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'https://game.example.github.io' } });
      ws.on('open', () => { ws.close(); res('opened') });
      ws.on('error', e => res('error:' + e.message));
    });
    assert.equal(accepted, 'opened', 'the configured origin must be accepted');
  } finally { try { p.kill() } catch {} }
});

// Grenade and shot relay: the other player sees them; implausible grenades and invalid directions are dropped.
test('grenade and shot are relayed to the other player; implausible ones are dropped', async () => {
  const a = client('Thrower'), b = client('Watcher'); await a.open; await b.open; await a.hello(); await b.hello();
  a.send({ t: 'create' }); const code = (await a.next(m => m.t === 'room')).room.code;
  b.send({ t: 'join', code }); await b.next(m => m.t === 'room'); b.send({ t: 'ready', v: true }); await sleep(120);
  a.send({ t: 'start' }); await a.next(m => m.t === 'phase' && m.phase === 'live', 6000);
  const sp = a.last('phase').spawns[a.id]; a.send({ t: 'state', x: sp[0], y: 0, z: sp[1], ry: 0, anim: '' }); await sleep(150);
  a.send({ t: 'grenade', x: sp[0], y: sp[1] * 0 + 1.45, z: sp[1], vx: 3, vy: 6, vz: 4 });
  const g = await b.next(m => m.t === 'event' && m.ev === 'grenade' && m.id === a.id, 2000);
  assert.equal(g.vx, 3); assert.equal(g.vz, 4);
  a.send({ t: 'grenade', x: sp[0] + 60, y: 1.45, z: sp[1], vx: 3, vy: 6, vz: 4 });          // launched 60 m away from where he is
  await sleep(500);
  assert.equal(b.msgs.filter(m => m.ev === 'grenade' && m.x === sp[0] + 60).length, 0, 'teleported grenade must be dropped');
  a.send({ t: 'shot', ox: sp[0], oy: 1.2, oz: sp[1], dx: 0, dy: 0, dz: 1, w: 'akm' });
  const s = await b.next(m => m.t === 'event' && m.ev === 'shot' && m.id === a.id, 2000);
  assert.deepEqual(s.d, [0, 0, 1]);
  await sleep(40); a.send({ t: 'shot', ox: sp[0], oy: 1.2, oz: sp[1], dx: 5, dy: 0, dz: 0, w: 'akm' });   // not a unit direction
  await sleep(300);
  assert.equal(b.msgs.filter(m => m.ev === 'shot' && m.d && m.d[0] === 5).length, 0, 'invalid direction must be dropped');
  a.close(); b.close();
});
