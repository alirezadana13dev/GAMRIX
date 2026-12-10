# Deployment

Two parts: the **static frontend** (GitHub Pages) and the **WebSocket backend** (any host that runs long-lived Node processes).

## 1. Backend (Node container)
Recommended: Render, Fly.io, or Railway (free or low-cost tiers with WebSocket support).

1. Create a service from this folder (`backend/`) using the included `Dockerfile`, or use `npm start` with Node 18+.
2. Set environment variables from `.env.example` (at minimum `ALLOWED_ORIGINS=https://<user>.github.io`). Do not commit `.env`.
3. Health check path: `/health`.
4. Note the public URL, e.g. `https://gamrix-server.example.com`. The WebSocket endpoint is `wss://gamrix-server.example.com/ws` (TLS terminated by the host).

Why not Cloudflare Workers / Durable Objects now: it is the better long-term choice for scale and global latency, but it requires rewriting this server against the Durable Objects API and deploying with Wrangler, which I could not do or test here. The Node server is the portable baseline.

## 2. Frontend (GitHub Pages)
1. Copy `frontend/` contents to the repository root (or a `gh-pages` branch): `index.html`, `three.min.js`, `config.js`.
2. Edit `config.js`:
   ```js
   window.GAMRIX_SERVER_URL = 'wss://gamrix-server.example.com/ws';
   ```
   This value is public, not a secret. Leave it empty for local development.
3. Enable GitHub Pages (Settings → Pages → deploy from branch).
4. Paths are relative (`three.min.js`, `config.js`), so the site works under `https://<user>.github.io/<repo>/`.

## 3. Verify
Open the site in two different browsers (or one normal + one private window). Use the in-game menu: "آنلاین" → create a room in one window and join with the code in the other. Note: the first request may take a moment if the free backend tier was asleep.
