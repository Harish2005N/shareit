import { Router } from 'express';
import { requireAuth, requireFullSession } from '../middleware/auth.js';
import { validate, authLimiter, pairingLimiter, uploadLimiter } from '../middleware/common.js';
import { asyncHandler } from '../utils/helpers.js';
import { env, storageConfigured } from '../config/env.js';
import FileTransfer from '../models/FileTransfer.js';
import { cleanupState } from '../jobs/cleanup.js';
import { ALLOWED_TYPES } from '../utils/fileRules.js';
import * as auth from '../controllers/authController.js';
import * as devices from '../controllers/deviceController.js';
import * as pairing from '../controllers/pairingController.js';
import * as clip from '../controllers/clipboardController.js';
import * as files from '../controllers/fileController.js';

const r = Router();

r.get(
  '/health',
  asyncHandler(async (_req, res) => {
    res.json({
      ok: true,
      storageConfigured: storageConfigured(),
      failedDeletions: await FileTransfer.countDocuments({ deletionStatus: 'failed' }),
      cleanup: cleanupState,
    });
  }),
);

// Auth
r.post('/auth/register', authLimiter, validate(auth.registerSchema), asyncHandler(auth.register));
r.post('/auth/login', authLimiter, validate(auth.loginSchema), asyncHandler(auth.login));
r.post('/auth/logout', requireAuth, asyncHandler(auth.logout));
r.get('/auth/me', requireAuth, asyncHandler(auth.me));

// Runtime config for the signed-in client (includes TURN credentials, so it is authenticated)
r.get('/config', requireAuth, (_req, res) => {
  const { stunUrls, turnUrls, turnUsername, turnCredential } = env.rtc;
  const iceServers = [];
  if (stunUrls.length) iceServers.push({ urls: stunUrls });
  if (turnUrls.length) iceServers.push({ urls: turnUrls, username: turnUsername, credential: turnCredential });
  res.json({
    iceServers,
    maxFileSizeBytes: env.maxFileSizeBytes,
    fileTtlSeconds: env.fileTtlSeconds,
    clipboardRetentionDays: env.clipboardRetentionDays,
    storageAvailable: storageConfigured(),
    allowedExtensions: Object.keys(ALLOWED_TYPES),
  });
});

// Devices
r.get('/devices', requireAuth, asyncHandler(devices.listDevices));
r.post('/devices', requireAuth, validate(devices.deviceSchema), asyncHandler(devices.registerDevice));
r.delete('/devices/:id', requireAuth, asyncHandler(devices.revokeDevice));

// Pairing
r.post('/pairing/create', requireAuth, requireFullSession, asyncHandler(pairing.createPairing));
r.post('/pairing/scan', pairingLimiter, validate(pairing.scanSchema), asyncHandler(pairing.scanPairing));
r.post('/pairing/approve', requireAuth, requireFullSession, validate(pairing.approveSchema), asyncHandler(pairing.approvePairing));
r.get('/pairing/:id/status', pairingLimiter, asyncHandler(pairing.pairingStatus));

// Clipboard
r.post('/clipboard', requireAuth, validate(clip.clipSchema), asyncHandler(clip.createClip));
r.get('/clipboard', requireAuth, validate(clip.listSchema, 'query'), asyncHandler(clip.listClips));
r.get('/clipboard/:id', requireAuth, asyncHandler(clip.getClip));
r.delete('/clipboard/:id', requireAuth, asyncHandler(clip.deleteClip));

// Files (temporary cloud fallback)
r.post('/files/upload', requireAuth, uploadLimiter, files.requireStorage, files.uploadMiddleware, asyncHandler(files.uploadFile));
r.get('/files/active', requireAuth, asyncHandler(files.activeFiles));
r.get('/files/:id/download', requireAuth, asyncHandler(files.downloadFile));
r.delete('/files/:id', requireAuth, asyncHandler(files.deleteFile));

export default r;
