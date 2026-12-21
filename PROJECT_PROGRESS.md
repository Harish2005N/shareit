# SyncDrop progress

All planned features are implemented. See README for setup.

Not yet verified (needs `npm install` and external services):
- `npm install` / `vite build` of the client; `npm install` and a live run of the server.
- Real MongoDB, S3-compatible storage, TURN, and cross-device WebRTC behaviour.

What was verified: syntax of every server/client file, resolution of all imports/exports (esbuild), and server unit tests (`npm test`).

Next steps: install deps, run both apps, work through the manual flow in README "Testing", then add an integration test with mongodb-memory-server.
