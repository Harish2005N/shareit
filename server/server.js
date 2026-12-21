import http from 'node:http';
import { env, assertEnv, storageConfigured } from './config/env.js';
import { connectDB } from './config/db.js';
import { createApp } from './app.js';
import { initSockets } from './sockets/index.js';
import { startCleanupJob, stopCleanupJob } from './jobs/cleanup.js';
import { storage } from './services/storage.js';

async function main() {
  assertEnv();
  await connectDB();

  const server = http.createServer(createApp());
  initSockets(server);

  if (storageConfigured()) {
    if (env.storage.applyLifecycle) {
      storage
        .applyLifecycle()
        .then(() => console.log('[storage] lifecycle backstop rule applied'))
        .catch((e) => console.error('[storage] could not apply lifecycle rule:', e.message));
    }
  } else {
    console.warn('[storage] not configured: cloud fallback disabled, only direct WebRTC transfers will work');
  }
  startCleanupJob();

  server.listen(env.port, () => console.log(`[server] listening on :${env.port}`));

  const shutdown = () => {
    stopCleanupJob();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[fatal]', err.message);
  process.exit(1);
});
