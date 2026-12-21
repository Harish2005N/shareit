import { z } from 'zod';
import Clipboard from '../models/Clipboard.js';
import Device from '../models/Device.js';
import { env } from '../config/env.js';
import { AppError, escapeRegex, publicClip } from '../utils/helpers.js';
import { emitToUser } from '../sockets/emitter.js';

export const clipSchema = z.object({
  deviceId: z.string().regex(/^[a-f\d]{24}$/i),
  content: z.string().min(1).max(100000),
  contentType: z.enum(['text', 'url', 'code']).optional(),
});
export const listSchema = z.object({
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

function detectType(content) {
  const t = content.trim();
  if (/^https?:\/\/\S+$/i.test(t)) return 'url';
  if (/[{};]|=>|\bfunction\b|\bconst\b|\bimport\b|<\/?[a-z]+>/.test(t) && t.includes('\n')) return 'code';
  return 'text';
}

export async function createClip(req, res) {
  const { deviceId, content } = req.body;
  if (!(await Device.exists({ _id: deviceId, userId: req.user._id }))) {
    throw new AppError(403, 'Unknown device', 'FORBIDDEN');
  }
  if (req.sessionDeviceId && req.sessionDeviceId !== deviceId) throw new AppError(403, 'Not allowed', 'FORBIDDEN');
  const clip = await Clipboard.create({
    userId: req.user._id,
    deviceId,
    content,
    contentType: req.body.contentType || detectType(content),
    expiresAt: new Date(Date.now() + env.clipboardRetentionDays * 86_400_000),
  });
  const payload = publicClip(clip);
  emitToUser(req.user._id, 'clipboard:new', payload);
  res.status(201).json({ clip: payload });
}

export async function listClips(req, res) {
  const { q, limit } = req.query;
  const filter = { userId: req.user._id };
  if (q) filter.content = { $regex: escapeRegex(q), $options: 'i' };
  const clips = await Clipboard.find(filter).sort({ createdAt: -1 }).limit(limit);
  res.json({ clips: clips.map(publicClip) });
}

export async function getClip(req, res) {
  const clip = await Clipboard.findOne({ _id: req.params.id, userId: req.user._id });
  if (!clip) throw new AppError(404, 'Entry not found', 'NOT_FOUND');
  res.json({ clip: publicClip(clip) });
}

export async function deleteClip(req, res) {
  const clip = await Clipboard.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
  if (!clip) throw new AppError(404, 'Entry not found', 'NOT_FOUND');
  emitToUser(req.user._id, 'clipboard:deleted', { id: String(clip._id) });
  res.json({ ok: true });
}
