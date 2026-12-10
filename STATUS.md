# GAMRIX online — status (honest)

## Verified
- **Backend protocol tests: 11/11** (`backend/test/protocol.test.js`): rooms by code, join, host-only start with ready check, countdown → live with distinct spawns, state relay and teleport rejection (with `correct` resync), loot claim race (exactly one winner), validated hits (cooldown, distance, damage clamp, elimination, winner), disconnect → reconnect with same identity, host migration, public queue auto-start, 3-player last-standing, return to lobby.
- **Two real browser sessions** (`tests/test_two_players.py`): separate contexts → separate identities. Create/join by code, ready, host start with countdown, both go live, exactly one remote human per client (no bots), username labels, positions synced to the other client, loot race resolved on the server, validated hit reduces HP on the target and broadcasts it, disconnect shown as offline, reconnect with the same identity.
  - One full run passed **25/25** (`tests/passing_run_25of25.txt`).
  - In later runs the reconnect step **crashed the headless renderer** ("Target crashed") 4 of 6 times on the software-GL harness.
  - The same reconnect sequence, run standalone (`tests/debug_resume_sequence.py`), resumed the match cleanly: heap stable at ~30 MB, match state `play`, no errors.
- **Offline single-player regression: 23/23** (combat, grenades, scope, FX pools) on the online-enabled build.

## Not done
- **Aircraft drop, jump, parachute, landing:** not built. Matches start on the ground.
- **Practice mode:** not built. Online matches never use bots.
- **Park map online:** spawn points exist; not tested end-to-end.
- **Controller settings page** and connection indicator for gamepads: not built; gamepad mapping is tested only with a mocked API.
- **Combat gaps:** remote grenades and tracers not synced; zone damage not server-side; local self-damage ignored online; dropped loot not networked.
- **Deployment:** not deployed. Not tested on GitHub Pages, HTTPS/WSS, or a real host. Mobile browsers not tested.
- **Renderer crash:** the reconnect/resume crash is unresolved in the automated harness. Root cause not identified.

## Next steps
1. Identify the resume crash: capture GPU/renderer memory around `begin()` after a reconnect, or run the two-session test on a real GPU.
2. Build the aircraft phase (model, route per map, jump, parachute, landing validation) and extend the protocol.
3. Deploy backend (see `backend/DEPLOY.md`), set `frontend/config.js`, verify on the live URL with two browsers.
