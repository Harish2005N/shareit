import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export class AppError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export function signToken(user, deviceId = null) {
  const payload = { tv: user.tokenVersion || 0 };
  if (deviceId) payload.did = String(deviceId);
  return jwt.sign(payload, env.jwtSecret, {
    subject: String(user._id),
    expiresIn: deviceId ? '90d' : env.jwtExpiresIn,
  });
}

export const verifyToken = (token) => jwt.verify(token, env.jwtSecret);

export const publicUser = (u) => ({ id: u._id, name: u.name, email: u.email, createdAt: u.createdAt });

export const publicDevice = (d) => ({
  id: d._id,
  deviceName: d.deviceName,
  deviceType: d.deviceType,
  deviceIdentifier: d.deviceIdentifier,
  connectionStatus: d.connectionStatus,
  lastActive: d.lastActive,
  pairedAt: d.pairedAt,
});

export const publicClip = (c) => ({
  id: c._id,
  deviceId: c.deviceId,
  content: c.content,
  contentType: c.contentType,
  createdAt: c.createdAt,
  expiresAt: c.expiresAt,
});

// Never includes storageKey or any URL.
export const publicFile = (f) => ({
  id: f._id,
  senderId: f.senderId,
  receiverId: f.receiverId,
  senderDeviceId: f.senderDeviceId,
  receiverDeviceId: f.receiverDeviceId,
  fileName: f.fileName,
  fileType: f.fileType,
  fileSize: f.fileSize,
  transferStatus: f.transferStatus,
  uploadedAt: f.uploadedAt,
  expiresAt: f.expiresAt,
  deletionStatus: f.deletionStatus,
});

export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
