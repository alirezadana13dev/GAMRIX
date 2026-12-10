'use strict';
/* GAMRIX realtime backend (server-authoritative rooms, match phases, validated actions).
   Env: PORT (8080), MIN_PLAYERS (2), MAX_PLAYERS (8), ALLOWED_ORIGINS (comma list; empty = any),
        RECONNECT_MS (45000), COUNTDOWN_S (5), LOBBY_AUTOSTART_S (10), SERVE_STATIC (optional dir for local tests). */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');

const CFG = {
  port: +process.env.PORT || 8080,
  minPlayers: +process.env.MIN_PLAYERS || 2,
  maxPlayers: +process.env.MAX_PLAYERS || 8,
  origins: (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
  reconnectMs: +process.env.RECONNECT_MS || 45000,
  countdownS: +process.env.COUNTDOWN_S || 5,
  autostartS: +process.env.LOBBY_AUTOSTART_S || 10,
  endReturnMs: +process.env.ENDRETURN_MS || 10000,
  staticDir: process.env.SERVE_STATIC || '',
  tickMs: 100,                 // snapshot rate: 10 Hz
  maxSpeed: 9.5,               // m/s, sprint + tolerance (server rejects teleports)
  maxHitDist: +process.env.MAX_HIT_DIST || 70,   // m, attacker→target distance validation
  hitCooldownMs: 50,           // min ms between accepted shots per attacker
  maxDmg: 110,
  msgPerSec: 60,
};
const SPAWNS = {
  mall: [[0, 60], [12, 56], [-12, 56], [20, 48], [-20, 48], [6, 70], [-6, 70], [16, 64], [-16, 64], [0, 76]],
  park: [[-150, 0], [-150, -12], [-150, 12], [-155, -30], [-155, 30], [-40, 150], [0, 150], [40, 150], [-60, 150], [60, 150]],
};
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const players = new Map();   // id -> player
const byToken = new Map();   // token -> id
const rooms = new Map();     // code -> room
const queue = new Set();     // public-queue player ids

const now = () => Date.now();
const log = (...a) => { if (!process.env.QUIET) console.log(new Date().toISOString(), ...a) };
const newCode = () => { let c; do { c = Array.from(crypto.randomBytes(5), b => CODE_CHARS[b % CODE_CHARS.length]).join('') } while (rooms.has(c)); return c };
const cleanName = s => String(s || '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 14) || 'Player';

function send(p, msg) { if (p && p.ws && p.ws.readyState === 1 && p.connected) p.ws.send(JSON.stringify(msg)) }
function roomPlayers(room) { return [...room.players].map(id => players.get(id)).filter(Boolean) }
function alive(room) { return roomPlayers(room).filter(p => p.alive && p.connected) }
function broadcast(room, msg) { for (const p of roomPlayers(room)) send(p, msg) }
function roomView(room) {
  return { code: room.code, host: room.host, map: room.map, phase: room.phase, public: room.public, minPlayers: CFG.minPlayers,
    players: roomPlayers(room).map(p => ({ id: p.id, name: p.name, ready: p.ready, connected: p.connected, alive: p.alive, hp: p.hp })) };
}
function pushRoom(room) { broadcast(room, { t: 'room', room: roomView(room) }) }

function createRoom(opts) {
  const room = { code: newCode(), host: null, map: 'mall', phase: 'lobby', public: !!opts.public, players: new Set(), startAt: 0,
    winner: null, claimed: new Set(), places: [], timers: [], lastSnapAt: 0, lastElimAt: 0 };
  rooms.set(room.code, room); return room;
}
function addToRoom(p, room) {
  if (p.room) leaveRoom(p, 'switch');
  room.players.add(p.id); p.room = room.code; p.ready = false; p.alive = true; p.hp = 100;
  if (!room.host || !players.get(room.host)?.connected) room.host = p.id;
}
function clearTimers(room) { for (const t of room.timers) clearTimeout(t); room.timers = [] }
function schedule(room, ms, fn) { const t = setTimeout(fn, ms); room.timers.push(t); return t }
function leaveRoom(p, why) {
  const room = rooms.get(p.room); p.room = null; p.ready = false;
  if (!room) return;
  room.players.delete(p.id);
  if (room.phase === 'live' || room.phase === 'countdown') {
    if (p.alive) { p.alive = false; room.places.push(p.id) }
  }
  if (room.host === p.id) room.host = [...room.players].find(id => players.get(id)?.connected) ?? [...room.players][0] ?? null;
  if (room.players.size === 0) { clearTimers(room); rooms.delete(room.code); return }
  broadcast(room, { t: 'event', ev: 'left', id: p.id, why });
  pushRoom(room);
  checkEnd(room);
}

/* ---------- match flow ---------- */
function startCountdown(room, byHost) {
  if (room.phase !== 'lobby') return { err: 'not in lobby' };
  const humans = roomPlayers(room).filter(p => p.connected);
  if (humans.length < CFG.minPlayers) return { err: `need ${CFG.minPlayers} players` };
  if (!byHost && !room.public) return { err: 'host only' };
  if (!humans.every(p => p.ready || p.id === room.host)) return { err: 'not everyone ready' };
  room.phase = 'countdown'; room.startAt = now() + CFG.countdownS * 1000; room.claimed = new Set(); room.places = []; room.winner = null;
  schedule(room, CFG.countdownS * 1000, () => goLive(room));
  broadcast(room, { t: 'phase', phase: 'countdown', startAt: room.startAt, map: room.map });
  pushRoom(room);
  return { ok: true };
}
function goLive(room) {
  if (!rooms.has(room.code) || room.phase !== 'countdown') return;
  const humans = roomPlayers(room).filter(p => p.connected);
  if (humans.length < CFG.minPlayers) { room.phase = 'lobby'; pushRoom(room); return }
  const spawns = {};
  const pool = SPAWNS[room.map] || SPAWNS.mall;
  humans.forEach((p, i) => { const s = pool[i % pool.length]; spawns[p.id] = s; p.alive = true; p.hp = 100; p.x = s[0]; p.z = s[1]; p.y = 0; p.lastMoveAt = now() });
  room.phase = 'live'; room.liveAt = now();
  broadcast(room, { t: 'phase', phase: 'live', map: room.map, spawns, at: now() });
  pushRoom(room);
}
function checkEnd(room) {
  if (room.phase !== 'live' && room.phase !== 'countdown') return;
  const a = alive(room);
  if (a.length > 1) return;
  room.phase = 'ended';
  room.winner = a.length === 1 ? a[0].id : (room.places[room.places.length - 1] ?? null);
  const order = [...a.map(p => p.id), ...room.places.slice().reverse()];
  broadcast(room, { t: 'end', winner: room.winner, winnerName: players.get(room.winner)?.name ?? null, order });
  pushRoom(room);
  schedule(room, CFG.endReturnMs, () => { if (rooms.has(room.code)) resetToLobby(room) });
}
function resetToLobby(room) {
  clearTimers(room); room.phase = 'lobby'; room.winner = null; room.claimed = new Set(); room.places = [];
  for (const p of roomPlayers(room)) { p.ready = false; p.alive = true; p.hp = 100 }
  broadcast(room, { t: 'phase', phase: 'lobby' }); pushRoom(room);
}
function publicAutostart(room) {
  if (!room.public || room.phase !== 'lobby') return;
  const n = roomPlayers(room).filter(p => p.connected).length;
  if (n >= CFG.minPlayers) schedule(room, CFG.autostartS * 1000, () => { if (room.phase === 'lobby' && roomPlayers(room).filter(p => p.connected).length >= CFG.minPlayers) startCountdown(room, true) });
}

/* ---------- validated actions ---------- */
function onState(p, m) {
  const room = rooms.get(p.room); if (!room || room.phase !== 'live' || !p.alive) return;
  const x = +m.x, y = +m.y, z = +m.z; if (![x, y, z].every(Number.isFinite)) return;
  if (Math.abs(x) > 170 || Math.abs(z) > 170 || y < -5 || y > 60) return;   // map bounds (aircraft height allowed later)
  const t = now(), dt = Math.max(.05, (t - (p.lastMoveAt || t)) / 1000);
  if (p.x !== undefined && Math.hypot(x - p.x, z - p.z) > CFG.maxSpeed * dt + 2) {   // speed/teleport check
    // rejected: tell the client the authoritative position so both sides re-converge (throttled)
    if (!p.lastCorrAt || t - p.lastCorrAt > 500) { p.lastCorrAt = t; send(p, { t: 'correct', x: p.x, y: p.y, z: p.z }) }
    return;
  }
  p.x = x; p.y = y; p.z = z; p.ry = +m.ry || 0; p.anim = String(m.anim || '').slice(0, 12); p.w = String(m.w || '').slice(0, 12); p.aim = !!m.aim; p.lastMoveAt = t;
}
function onHit(p, m) {
  const room = rooms.get(p.room); if (!room || room.phase !== 'live' || !p.alive) return;
  const target = players.get(m.target); if (!target || target.room !== room.code || !target.alive || target.id === p.id) return;
  const t = now(); if (t - (p.lastHitAt || 0) < CFG.hitCooldownMs) return; p.lastHitAt = t;
  if (p.x === undefined || target.x === undefined) return;
  const d = Math.hypot(p.x - target.x, p.z - target.z);
  if (d > CFG.maxHitDist) return;
  const dmg = Math.max(0, Math.min(CFG.maxDmg, +m.dmg || 0));
  if (!dmg) return;
  target.hp = Math.max(0, target.hp - dmg);
  broadcast(room, { t: 'hp', id: target.id, hp: target.hp, by: p.id });
  if (target.hp <= 0) eliminate(room, target, p.id);
}
function eliminate(room, victim, by) {
  if (!victim.alive) return;
  victim.alive = false; room.places.push(victim.id);
  const place = alive(room).length + 1;
  broadcast(room, { t: 'elim', id: victim.id, by, place });
  checkEnd(room);
}
function onLoot(p, m) {
  const room = rooms.get(p.room); if (!room || room.phase !== 'live' || !p.alive) return;
  const id = String(m.id || '');
  if (!/^[abc]\d{1,3}$/.test(id)) return send(p, { t: 'loot', id, ok: false });
  if (room.claimed.has(id)) return send(p, { t: 'loot', id, ok: false });
  room.claimed.add(id);
  send(p, { t: 'loot', id, ok: true });
  broadcast(room, { t: 'event', ev: 'loot-taken', id, by: p.id });
}

function handle(p, m) {
  switch (m.t) {
    case 'ping': return send(p, { t: 'pong', ts: m.ts });
    case 'name': p.name = cleanName(m.name); if (p.room) pushRoom(rooms.get(p.room)); return;
    case 'create': { if (p.room) leaveRoom(p, 'create'); const room = createRoom({}); addToRoom(p, room); return send(p, { t: 'room', room: roomView(room) }) }
    case 'join': {
      const code = String(m.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const room = rooms.get(code); if (!room) return send(p, { t: 'err', msg: 'room not found' });
      if (room.phase !== 'lobby') return send(p, { t: 'err', msg: 'match already started' });
      if (room.players.size >= CFG.maxPlayers) return send(p, { t: 'err', msg: 'room is full' });
      addToRoom(p, room); pushRoom(room); return send(p, { t: 'room', room: roomView(room) });
    }
    case 'queue': {
      if (p.room) leaveRoom(p, 'queue');
      let room = [...rooms.values()].find(r => r.public && r.phase === 'lobby' && r.players.size < CFG.maxPlayers);
      if (!room) room = createRoom({ public: true });
      addToRoom(p, room); p.ready = true; pushRoom(room); publicAutostart(room);
      return send(p, { t: 'room', room: roomView(room) });
    }
    case 'leave': return leaveRoom(p, 'left');
    case 'ready': { const room = rooms.get(p.room); if (!room || room.phase !== 'lobby') return; p.ready = !!m.v; return pushRoom(room) }
    case 'map': { const room = rooms.get(p.room); if (!room || room.phase !== 'lobby' || room.host !== p.id) return; if (!SPAWNS[m.map]) return; room.map = m.map; pushRoom(room) ; return }
    case 'start': {
      const room = rooms.get(p.room); if (!room || room.host !== p.id) return send(p, { t: 'err', msg: 'host only' });
      const r = startCountdown(room, true); if (r.err) send(p, { t: 'err', msg: r.err });
      return;
    }
    case 'state': return onState(p, m);
    case 'hit': return onHit(p, m);
    case 'loot': return onLoot(p, m);
    default: return;
  }
}

/* ---------- connections ---------- */
function attach(ws, req) {
  let p = null; const bucket = { n: CFG.msgPerSec, at: now() };
  ws.on('message', raw => {
    if (raw.length > 4096) return;
    const t = now(); bucket.n = Math.min(CFG.msgPerSec, bucket.n + (t - bucket.at) * CFG.msgPerSec / 1000); bucket.at = t;
    if (--bucket.n < 0) return;
    let m; try { m = JSON.parse(raw) } catch { return }
    if (!m || typeof m !== 'object') return;
    if (!p) {
      if (m.t !== 'hello') return ws.send(JSON.stringify({ t: 'err', msg: 'hello first' }));
      if (m.token && byToken.has(m.token)) {                   // reconnect
        p = players.get(byToken.get(m.token));
        if (p.ws && p.ws !== ws) try { p.ws.terminate() } catch {}
        p.ws = ws; p.connected = true; p.disconnectedAt = 0;
        if (p.rejoinTimer) clearTimeout(p.rejoinTimer);
        send(p, { t: 'welcome', id: p.id, token: p.token, name: p.name, reconnected: true });
        if (p.room && rooms.has(p.room)) {
          const room = rooms.get(p.room); pushRoom(room); if (room.phase === 'lobby') send(p, { t: 'room', room: roomView(room) });
          broadcast(room, { t: 'event', ev: 'reconnected', id: p.id });
          if (room.phase === 'live') {   // resume the match from the last server-accepted positions
            const spawns = {}; for (const q of roomPlayers(room)) if (q.connected && q.alive) spawns[q.id] = [q.x ?? 0, q.z ?? 0];
            send(p, { t: 'phase', phase: 'live', map: room.map, spawns, at: now(), resumed: true });
          }
        }
        else p.room = null;
        log('reconnect', p.id);
        return;
      }
      p = { id: crypto.randomUUID(), token: crypto.randomBytes(24).toString('hex'), name: cleanName(m.name), ws, connected: true, room: null, ready: false, alive: true, hp: 100 };
      players.set(p.id, p); byToken.set(p.token, p.id);
      return send(p, { t: 'welcome', id: p.id, token: p.token, name: p.name, reconnected: false });
    }
    try { handle(p, m) } catch (e) { log('handler error', e && e.message) }
  });
  ws.on('close', () => {
    if (!p) return;
    p.connected = false; p.disconnectedAt = now(); queue.delete(p.id);
    const room = rooms.get(p.room);
    if (room) {
      broadcast(room, { t: 'event', ev: 'disconnected', id: p.id });
      if (room.host === p.id) { room.host = [...room.players].find(id => id !== p.id && players.get(id)?.connected) ?? room.host; pushRoom(room) } else pushRoom(room);
    }
    p.rejoinTimer = setTimeout(() => {          // grace period, then drop from room
      if (p.connected) return;
      if (room && rooms.has(room.code)) {
        if (room.phase === 'live' || room.phase === 'countdown') { if (p.alive) eliminate(room, p, null) }
        leaveRoom(p, 'timeout');
      }
      players.delete(p.id); byToken.delete(p.token);
    }, CFG.reconnectMs);
  });
}

/* live snapshots at 10 Hz (only players that moved / changed) */
setInterval(() => {
  const t = now();
  for (const room of rooms.values()) {
    if (room.phase !== 'live') continue;
    const list = roomPlayers(room).filter(p => p.x !== undefined).map(p => ({ id: p.id, x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), ry: +(p.ry || 0).toFixed(3), anim: p.anim || '', w: p.w || '', aim: !!p.aim, hp: p.hp, alive: p.alive }));
    if (list.length) broadcast(room, { t: 'snap', at: t, p: list });
  }
}, CFG.tickMs);

function httpHandler(req, res) {
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, rooms: rooms.size, players: players.size })) }
  if (CFG.staticDir) {
    const f = path.join(CFG.staticDir, decodeURIComponent(req.url.split('?')[0]) === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
    if (f.startsWith(path.resolve(CFG.staticDir)) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      const ext = path.extname(f), type = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.css': 'text/css' }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'content-type': type }); return fs.createReadStream(f).pipe(res);
    }
  }
  res.writeHead(404); res.end('not found');
}
function start() {
  const server = http.createServer(httpHandler);
  const wss = new WebSocketServer({ server, path: '/ws', verifyClient: (info, cb) => {
    if (!CFG.origins.length) return cb(true);
    const o = info.origin || ''; cb(CFG.origins.includes(o), 403, 'origin not allowed');
  } });
  wss.on('connection', attach);
  return new Promise(res => server.listen(CFG.port, () => { log('GAMRIX server on', CFG.port); res({ server, wss, close: () => new Promise(r => { wss.close(); server.close(r) }) }) }));
}
if (require.main === module) start();
module.exports = { start, CFG, players, rooms, SPAWNS };
