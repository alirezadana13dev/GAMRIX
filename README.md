# GAMRIX — realtime backend

Server-authoritative WebSocket backend for the GAMRIX browser game.
The game frontend (static files) is hosted separately (e.g. GitHub Pages). **GitHub Pages cannot run this server.**

## What the server does
- Anonymous players: a random id plus a secret reconnect token (kept in the player's browser; never shown to others).
- Rooms with 5-character codes; join by code; ready/not-ready; host-only start with countdown; host migration; leave.
- Public queue (`queue`): strangers are placed in a public room that auto-starts when enough players are present.
- Match phases: `lobby → countdown → live → ended → lobby`. Winner = last player alive, with a finishing order.
- Validated actions:
  - **state**: position updates are relayed at 10 Hz; teleports (speed > 9.5 m/s + tolerance) are rejected and the client gets a `correct` message with the authoritative position.
  - **hit**: attacker and target must be in the same live match, both alive, distance ≤ `MAX_HIT_DIST` (70 m), at most one hit per 50 ms per attacker, damage clamped to 110.
  - **loot**: first claim wins; a second claim on the same item is refused.
- Disconnect: the slot is kept for `RECONNECT_MS`; reconnecting with the token resumes the match from the last accepted position.

## Not implemented here
Aircraft / parachute phases, practice mode, server-side zone damage, networked grenades and tracers, and deployment-specific hardening (see the project report).

## Run locally
```bash
npm install
npm test                       # protocol tests (real WebSocket clients, real server process)
PORT=8080 npm start            # ws://localhost:8080/ws
```
Browser test (two real sessions, needs Python + Playwright + Chromium):
```bash
SERVE_STATIC=../public python3 test_two_players.py
```

## Configuration
See `.env.example`. Secrets: none are required. If you add any later, keep them in the host's environment variables only.

## Health
`GET /health` → `{ ok, rooms, players }`.
