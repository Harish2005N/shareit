# SyncDrop

**Universal clipboard and real-time cross-device file sharing.** Copy text on your laptop, open SyncDrop on your phone, and it's there. Send PDFs, images, videos and documents between your own devices, directly when possible.

> SyncDrop is **not** cloud storage. Files go device-to-device over WebRTC. Only if that fails is a private, temporary copy uploaded, and it is **deleted within 5 minutes, no matter what**.

## Features

- Email/password accounts (bcrypt + JWT), protected routes, profile/settings
- Device registration, online/offline presence, last-active time, revoke/disconnect
- QR pairing with short-lived, single-use tokens and explicit approval from your signed-in device
- Universal clipboard: text, URLs, code; one-click copy, history, search, delete, real-time sync, 7-day retention (configurable)
- File sharing: drag & drop, type/size validation, progress, accept/decline, cancel, direct WebRTC transfer, temporary cloud fallback
- Real-time dashboard (devices, clipboard, active transfers, activity), light/dark theme, responsive layout, installable PWA

## Stack

React + Vite + Tailwind + React Router + Axios + Socket.IO client + Lucide (client) · Node + Express + MongoDB/Mongoose + Socket.IO + JWT + bcryptjs + Multer + Zod (server) · WebRTC data channels · any S3-compatible private bucket for the fallback.

> `bcryptjs` (a pure-JS bcrypt implementation) is used instead of native `bcrypt` to avoid compiler requirements on install. Hashes are standard bcrypt.

## Architecture

```
Device A ──(Socket.IO: signalling only)── Server ──(Socket.IO)── Device B
    │                                                               │
    └────────────── WebRTC data channel (file bytes) ───────────────┘   ← preferred, nothing stored

   direct path fails / peer offline
    └─ upload ─▶ private bucket (signed URLs) ─▶ deleted ≤ 5 min after upload (worker + verification)
```

- Socket.IO carries signalling and small status messages only (`maxHttpBufferSize` is 64 KB, so file data can't travel over it).
- MongoDB never stores file contents. `FileTransfer` rows exist only while a cloud copy exists.
- Clipboard text is separate from files and expires via a Mongo TTL index after `CLIPBOARD_RETENTION_DAYS`.

### The 5-minute rule

1. `expiresAt = upload completion time + FILE_TTL_SECONDS` (default and **hard maximum 300 s**, enforced in code). The clock starts at upload success and nothing (disconnects, downloads, cancels) stops or extends it.
2. A worker (`server/jobs/cleanup.js`) runs every `CLEANUP_INTERVAL_SECONDS` (15 s default) and at startup. It atomically claims each expired record (with a lease, so overlapping runs or crashes are safe), deletes the object, **verifies the object is gone** (`HeadObject` → 404), and only then deletes the metadata.
3. If deletion fails, the record stays (it holds the storage key needed to retry), is marked `failed` with the error, and is retried with exponential backoff (5 s → 5 min cap). It is never reported as deleted. `/api/health` exposes the count of failed deletions.
4. Downloads are refused after `expiresAt` even if deletion is still being retried. Signed download URLs last ≤ 60 s and never past the expiry.
5. **No Mongo TTL index on files, on purpose**: it would drop the metadata (and the key needed to retry) without touching the bucket.
6. Optional backstop: `STORAGE_APPLY_LIFECYCLE=true` sets a bucket lifecycle rule on `transfers/`. S3 lifecycle granularity is **1 day**, so it only cleans orphans (e.g. a crash between upload and DB write). It cannot enforce 5 minutes; the worker does.
7. If storage isn't configured or is down, the upload endpoint returns `503 STORAGE_UNAVAILABLE` and the UI says the fallback can't be used. Nothing is stored anywhere else.

Receivers keep files they download; SyncDrop only deletes its temporary copy. TURN relays (if you configure one) forward encrypted WebRTC traffic and do not store it.

## Folder structure

```
SyncDrop/
  client/   React app (src/{components,pages,layouts,context,services,utils}, public/ with PWA manifest + service worker)
  server/   Express API (config, controllers, middleware, models, routes, services, sockets, jobs, tests)
  README.md  .gitignore  .env.example
```

## Prerequisites

Node.js 18+, MongoDB 6+ (local or Atlas), optionally an S3-compatible bucket and a TURN server.

## Setup

```bash
# 1. Backend
cd server
npm install
cp .env.example .env        # then edit: JWT_SECRET (required), MONGODB_URI, storage, TURN
npm run dev                 # http://localhost:5000

# 2. Frontend (second terminal)
cd client
npm install
cp .env.example .env        # leave VITE_API_URL empty in dev (Vite proxies /api and /socket.io)
npm run dev                 # http://localhost:5173
```

Generate a secret: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`

### MongoDB
Local: `mongodb://127.0.0.1:27017/syncdrop`. Atlas: use the `mongodb+srv://…` string in `MONGODB_URI`. Indexes (including TTL indexes) are created automatically on first start.

### Storage provider (optional but needed for the fallback)
Create a **private** bucket (block all public access) and an access key limited to that bucket (get/put/delete objects; add lifecycle permission only if you enable `STORAGE_APPLY_LIFECYCLE`). Fill `STORAGE_*` in `server/.env`. Tested design targets: AWS S3, Cloudflare R2, MinIO, Backblaze B2. No CORS config is needed for the bucket: uploads go through the API and downloads are plain navigations to a signed URL.

### STUN / TURN
`STUN_URLS` defaults to a public Google STUN server. Direct connections fail on some networks (symmetric NAT, strict firewalls); add a TURN server (e.g. coturn, or a hosted TURN service) via `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`. Credentials are served only to signed-in clients via `GET /api/config`. Without TURN, those transfers fall back to temporary cloud storage.

## Testing

```bash
cd server && npm test        # unit tests: cleanup/retry/backoff logic, file validation
cd client && npm run build   # production build check
```

Manual flow: register → open a second browser profile/phone → Pairing page → scan/open the link on the second device → approve → share text (appears live) → send a file (direct), then stop one device mid-transfer or block UDP to exercise the cloud fallback and watch the countdown. `GET /api/health` shows storage status and failed deletions.

## Browser clipboard limitation

Web apps can't silently watch the OS clipboard. SyncDrop reads it only when you press **Paste from clipboard** (needs a user gesture and browser permission, HTTPS or localhost) and writes it when you press **Copy**. Otherwise paste into the text box manually.

## Deployment

- Serve the client over **HTTPS** (required for clipboard API, camera QR scanning, service worker, WebRTC on mobile). Build with `npm run build`; set `VITE_API_URL` to the API's public URL if it's on another origin, or reverse-proxy `/api` and `/socket.io` to the server on the same origin.
- Set `CLIENT_URL` to the exact client origin(s), `NODE_ENV=production`, `TRUST_PROXY=true` behind a proxy, a strong `JWT_SECRET`, and a protected MongoDB.
- Run a **single** server instance, or add the Socket.IO Redis adapter before scaling horizontally (presence and relays assume one process). The cleanup worker is safe to run on several instances.
- Add a TURN server for reliable direct transfers.

## Security notes

bcrypt (cost 12) hashes; JWTs invalidated on logout (token version) and per-device on revocation; Zod validation on all inputs; Helmet; strict CORS allow-list; rate limits (global, auth, pairing, upload); extension + MIME allow-list and size limits (client and server); upload spooled to disk and streamed to storage, temp file always removed; private bucket, signed URLs ≤ 60 s; every query scoped to the authenticated user; pairing tokens are random, stored only as SHA-256 hashes, single-use, 2 min TTL, require approval, and the resulting session is bound to one device and can't pair/revoke other devices; Socket.IO signalling is restricted to the user's own devices.

## Known limitations

- Direct receives are assembled in browser memory (fine for the 100 MB default; raise the limit with care on phones).
- Without TURN, some networks can't connect directly and will use the cloud fallback.
- Cloud fallback uploads go through the API server (no presigned browser uploads), so very large limits cost server bandwidth.
- Socket.IO presence/relay is single-instance (see Deployment).
- Direct transfer history is session-only by design; refreshing the page clears it.
- In-app QR scanning needs the `BarcodeDetector` API (Chromium, recent Safari); otherwise scan with the camera app or paste the link.
- Password reset/email verification are not implemented.
