import FileTransfer from '../models/FileTransfer.js';
import { env } from '../config/env.js';
import { storage } from '../services/storage.js';
import { runCleanup } from '../services/cleanupService.js';
import { emitToUser } from '../sockets/emitter.js';

let timer = null;
let running = false;
export const cleanupState = { lastRunAt: null, lastDeleted: 0, lastFailed: 0 };

async function tick() {
  if (running) return;
  running = true;
  try {
    const r = await runCleanup({
      FileTransfer,
      storage,
      onDeleted: (doc) => {
        const payload = { id: String(doc._id) };
        emitToUser(doc.senderId, 'file:expired', payload);
        if (String(doc.receiverId) !== String(doc.senderId)) emitToUser(doc.receiverId, 'file:expired', payload);
      },
    });
    cleanupState.lastRunAt = new Date();
    cleanupState.lastDeleted = r.deleted;
    cleanupState.lastFailed = r.failed;
  } catch (err) {
    console.error('[cleanup] run error:', err.message);
  } finally {
    running = false;
  }
}

export function startCleanupJob() {
  if (timer) return;
  tick(); // sweep anything that expired while the server was down
  timer = setInterval(tick, env.cleanupIntervalMs);
  console.log(`[cleanup] running every ${env.cleanupIntervalMs / 1000}s (file TTL ${env.fileTtlSeconds}s)`);
}

export const stopCleanupJob = () => {
  clearInterval(timer);
  timer = null;
};
