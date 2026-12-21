import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import FileTransfer from '../models/FileTransfer.js';
import Device from '../models/Device.js';
import { env } from '../config/env.js';
import { storage } from '../services/storage.js';
import { AppError, publicFile } from '../utils/helpers.js';
import { extensionOf, sanitizeFileName, validateFileMeta, ALLOWED_TYPES } from '../utils/fileRules.js';
import { emitToUser } from '../sockets/emitter.js';

const tmpDir = path.join(os.tmpdir(), 'syncdrop-uploads');
fs.mkdirSync(tmpDir, { recursive: true });

// Uploads are spooled to local disk (never memory, never permanent) then streamed to storage.
export const uploadMiddleware = multer({
  storage: multer.diskStorage({
    destination: tmpDir,
    filename: (_req, _file, cb) => cb(null, crypto.randomUUID()),
  }),
  limits: { fileSize: env.maxFileSizeBytes, files: 1, fields: 10 },
  fileFilter: (_req, file, cb) => {
    const err = validateFileMeta({ name: file.originalname, mime: file.mimetype }, env.maxFileSizeBytes);
    cb(err ? new AppError(415, err, 'UNSUPPORTED_FILE') : null, !err);
  },
}).single('file');

/** Fails fast, before any bytes are accepted, when the fallback cannot be used. */
export function requireStorage(_req, _res, next) {
  if (!storage.isConfigured()) {
    return next(
      new AppError(503, 'Temporary cloud fallback is not available on this server. Use a direct transfer instead.', 'STORAGE_UNAVAILABLE'),
    );
  }
  next();
}

export const uploadBodySchema = z.object({
  senderDeviceId: z.string().regex(/^[a-f\d]{24}$/i),
  receiverDeviceId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
});

export async function uploadFile(req, res) {
  const file = req.file;
  if (!file) throw new AppError(400, 'No file received', 'VALIDATION_ERROR');
  const cleanupTmp = () => fs.promises.unlink(file.path).catch(() => {});
  let storageKey = null;
  try {
    const body = uploadBodySchema.safeParse(req.body);
    if (!body.success) throw new AppError(400, 'senderDeviceId is required', 'VALIDATION_ERROR');
    const { senderDeviceId, receiverDeviceId } = body.data;

    const problem = validateFileMeta({ name: file.originalname, mime: file.mimetype, size: file.size }, env.maxFileSizeBytes);
    if (problem) throw new AppError(415, problem, 'UNSUPPORTED_FILE');

    const ids = [senderDeviceId, receiverDeviceId].filter(Boolean);
    const owned = await Device.countDocuments({ _id: { $in: ids }, userId: req.user._id });
    if (owned !== ids.length) throw new AppError(403, 'Unknown device', 'FORBIDDEN');
    if (req.sessionDeviceId && req.sessionDeviceId !== senderDeviceId) throw new AppError(403, 'Not allowed', 'FORBIDDEN');

    storageKey = `transfers/${req.user._id}/${crypto.randomUUID()}`;
    try {
      await storage.uploadStream(storageKey, fs.createReadStream(file.path));
    } catch (err) {
      console.error('[upload] storage error:', err.message);
      storageKey = null;
      throw new AppError(503, 'Temporary cloud storage is unavailable right now.', 'STORAGE_UNAVAILABLE');
    }

    // The 5-minute clock starts when the upload has succeeded, and nothing can cancel it.
    const uploadedAt = new Date();
    const expiresAt = new Date(uploadedAt.getTime() + env.fileTtlSeconds * 1000);
    let doc;
    try {
      doc = await FileTransfer.create({
        senderId: req.user._id,
        receiverId: req.user._id,
        senderDeviceId,
        receiverDeviceId: receiverDeviceId || null,
        fileName: sanitizeFileName(file.originalname),
        fileType: file.mimetype,
        fileSize: file.size,
        storageKey,
        uploadedAt,
        expiresAt,
        nextDeletionAt: expiresAt,
      });
    } catch (err) {
      // Metadata failed: remove the orphaned object now rather than leave it behind.
      await storage.deleteObject(storageKey).catch((e) => console.error('[upload] ORPHAN object, relying on lifecycle:', storageKey, e.message));
      throw err;
    }

    const payload = publicFile(doc);
    emitToUser(req.user._id, 'file:available', payload);
    res.status(201).json({ file: payload });
  } finally {
    await cleanupTmp();
  }
}

export async function activeFiles(req, res) {
  const files = await FileTransfer.find({
    $or: [{ senderId: req.user._id }, { receiverId: req.user._id }],
    expiresAt: { $gt: new Date() },
  }).sort({ uploadedAt: -1 });
  res.json({ files: files.map(publicFile) });
}

export async function downloadFile(req, res) {
  const doc = await FileTransfer.findOne({
    _id: req.params.id,
    $or: [{ senderId: req.user._id }, { receiverId: req.user._id }],
  }).select('+storageKey');
  const remaining = doc ? (doc.expiresAt.getTime() - Date.now()) / 1000 : 0;
  if (!doc || remaining <= 1 || doc.transferStatus === 'cancelled') {
    throw new AppError(410, 'This file has expired or is no longer available', 'FILE_EXPIRED');
  }
  // Signed URL never outlives the file: at most 60s, and never past the 5-minute expiry.
  const url = await storage.signedDownloadUrl(doc.storageKey, doc.fileName, Math.min(60, remaining));
  if (doc.transferStatus === 'available') {
    await FileTransfer.updateOne({ _id: doc._id }, { $set: { transferStatus: 'downloaded' } });
    emitToUser(req.user._id, 'file:downloaded', { id: String(doc._id) });
  }
  res.json({ url, fileName: doc.fileName, expiresInSeconds: Math.floor(Math.min(60, remaining)) });
}

export async function deleteFile(req, res) {
  const doc = await FileTransfer.findOne({
    _id: req.params.id,
    $or: [{ senderId: req.user._id }, { receiverId: req.user._id }],
  }).select('+storageKey');
  if (!doc) throw new AppError(404, 'File not found', 'NOT_FOUND');

  // Mark cancelled + due now so the worker retries even if the immediate delete below fails.
  await FileTransfer.updateOne(
    { _id: doc._id },
    { $set: { transferStatus: 'cancelled', expiresAt: new Date(), nextDeletionAt: new Date() } },
  );
  try {
    await storage.deleteObject(doc.storageKey);
    await FileTransfer.deleteOne({ _id: doc._id });
    emitToUser(req.user._id, 'file:expired', { id: String(doc._id) });
    return res.json({ ok: true, deleted: true });
  } catch (err) {
    console.error('[delete] storage delete failed, will retry:', err.message);
    await FileTransfer.updateOne(
      { _id: doc._id },
      { $set: { deletionStatus: 'failed', lastDeletionError: String(err.message).slice(0, 300), nextDeletionAt: new Date(Date.now() + 5000) } },
    );
    // Be honest: the cloud copy is NOT confirmed deleted yet; it is blocked from download and queued for retry.
    return res.status(202).json({ ok: true, deleted: false, message: 'Delete is queued and will be retried automatically.' });
  }
}

export const allowedExtensions = Object.keys(ALLOWED_TYPES);
export { extensionOf };
