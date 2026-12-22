import crypto from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { authenticateToken } from '../middleware/auth.js';
import { validateFileMeta } from '../utils/fileRules.js';

const SHARE_TTL_MS = 10 * 60_000; // 10 minutes
const MAX_FILES_PER_SHARE = 20;
const MAX_ACTIVE_SHARES_PER_SOCKET = 3;
const MAX_FAILED_JOINS_PER_MIN = 10;

const fileMetaSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
  mime: z.string().max(150).optional().default('application/octet-stream'),
});

const createShareSchema = z.union([
  z.object({
    files: z.array(fileMetaSchema).min(1).max(MAX_FILES_PER_SHARE),
  }),
  z.object({
    text: z.string().trim().min(1).max(100_000),
  }),
]);

function detectTextType(content) {
  const t = content.trim();
  if (/^https?:\/\/\S+$/i.test(t)) return 'url';
  if (/[{};]|=>|\bfunction\b|\bconst\b|\bimport\b|<\/?[a-z]+>/.test(t) && t.includes('\n')) return 'code';
  return 'text';
}

const joinShareSchema = z.object({
  code: z.string().transform((s) => s.replace(/\D/g, '')).refine((s) => s.length === 6, 'Enter a 6-digit code'),
});

const signalSchema = z
  .object({
    code: z.string().transform((s) => s.replace(/\D/g, '')).refine((s) => s.length === 6),
    transferId: z.string().min(1).max(64),
    toSocketId: z.string().min(1).max(128).optional(),
    data: z.any().optional(),
  })
  .refine((v) => JSON.stringify(v.data ?? null).length <= 16_000, 'payload too large');

const fileActionSchema = z.object({
  code: z.string().transform((s) => s.replace(/\D/g, '')).refine((s) => s.length === 6),
  fileId: z.string().min(1).max(64),
  transferId: z.string().min(1).max(64),
});

const cancelSchema = z.object({
  code: z.string().transform((s) => s.replace(/\D/g, '')).refine((s) => s.length === 6),
  transferId: z.string().min(1).max(64),
  toSocketId: z.string().min(1).max(128).optional(),
});

function buildIceServers() {
  const { stunUrls, turnUrls, turnUsername, turnCredential } = env.rtc;
  const iceServers = [];
  if (stunUrls.length) iceServers.push({ urls: stunUrls });
  if (turnUrls.length) iceServers.push({ urls: turnUrls, username: turnUsername, credential: turnCredential });
  return iceServers;
}

function generateCode(shares) {
  for (let i = 0; i < 50; i += 1) {
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    if (!shares.has(code)) return code;
  }
  throw new Error('Could not allocate share code');
}

/**
 * Separate Socket.IO namespace (/share) for pairless file sharing by 6-digit code or QR.
 * File bytes NEVER touch the server — only metadata and WebRTC signalling messages.
 * Senders must be authenticated; receivers can be anyone (logged in or not, no pairing needed).
 */
export function initShareNamespace(io) {
  const nsp = io.of('/share');
  const shares = new Map(); // code -> { code, senderSocketId, senderUserId, senderName, files, expiresAt, receivers: Set<socketId> }
  const joinAttempts = new Map(); // socketId/ip -> { count, resetAt }

  const closeShare = (code, reason = 'closed') => {
    const share = shares.get(code);
    if (!share) return;
    shares.delete(code);
    for (const rid of share.receivers) {
      nsp.to(rid).emit('share:closed', { code, reason });
    }
  };

  // Sweep expired codes regularly.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [code, share] of shares.entries()) {
      if (share.expiresAt <= now) closeShare(code, 'expired');
    }
    for (const [key, entry] of joinAttempts.entries()) {
      if (entry.resetAt <= now) joinAttempts.delete(key);
    }
  }, 15_000);
  sweep.unref?.();

  const canAttemptJoin = (key) => {
    const now = Date.now();
    const cur = joinAttempts.get(key);
    if (!cur || cur.resetAt <= now) {
      joinAttempts.set(key, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (cur.count >= MAX_FAILED_JOINS_PER_MIN) return false;
    cur.count += 1;
    return true;
  };

  nsp.on('connection', (socket) => {
    const ownedCodes = new Set();
    const joinedCodes = new Set();
    const ip = socket.handshake.address || socket.id;
    let burst = 0;
    const burstTimer = setInterval(() => (burst = 0), 1000);

    // Sender creates a 6-digit share session (requires a signed-in SyncDrop account).
    socket.on('share:create', async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (++burst > 60) return reply({ ok: false, error: 'Too many requests' });
        const token = socket.handshake.auth?.token;
        const { user } = await authenticateToken(token);
        if (ownedCodes.size >= MAX_ACTIVE_SHARES_PER_SOCKET) {
          return reply({ ok: false, error: 'Stop an existing share before creating another.' });
        }
        const parsed = createShareSchema.parse(payload);
        const code = generateCode(shares);
        const expiresAt = Date.now() + SHARE_TTL_MS;

        if ('text' in parsed) {
          const contentType = detectTextType(parsed.text);
          shares.set(code, {
            kind: 'text',
            code,
            senderSocketId: socket.id,
            senderUserId: String(user._id),
            senderName: user.name.split(' ')[0] || 'Someone',
            text: parsed.text,
            contentType,
            files: [],
            expiresAt,
            receivers: new Set(),
          });
          ownedCodes.add(code);
          return reply({ ok: true, kind: 'text', code, expiresAt, contentType });
        }

        const { files } = parsed;
        for (const f of files) {
          const problem = validateFileMeta({ name: f.name, mime: f.mime, size: f.size }, env.maxFileSizeBytes);
          if (problem) return reply({ ok: false, error: `${f.name}: ${problem}` });
        }
        shares.set(code, {
          kind: 'files',
          code,
          senderSocketId: socket.id,
          senderUserId: String(user._id),
          senderName: user.name.split(' ')[0] || 'Someone',
          files,
          expiresAt,
          receivers: new Set(),
        });
        ownedCodes.add(code);
        reply({ ok: true, kind: 'files', code, expiresAt, iceServers: buildIceServers() });
      } catch (err) {
        if (err?.code === 'UNAUTHENTICATED' || err?.code === 'DEVICE_REVOKED') {
          return reply({ ok: false, error: 'Sign in to share files.' });
        }
        reply({ ok: false, error: 'Could not start sharing. Check the selected files and try again.' });
      }
    });

    // Sender manually stops a share.
    socket.on('share:close', (payload) => {
      const code = String(payload?.code || '').replace(/\D/g, '');
      const share = shares.get(code);
      if (share && share.senderSocketId === socket.id) {
        ownedCodes.delete(code);
        closeShare(code, 'closed');
      }
    });

    // Receiver joins by 6-digit code (public — NO login or pairing required).
    socket.on('share:join', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (++burst > 60) return reply({ ok: false, error: 'Too many requests' });
        if (!canAttemptJoin(ip)) {
          return reply({ ok: false, error: 'Too many code attempts. Wait a minute and try again.' });
        }
        const { code } = joinShareSchema.parse(payload);
        const share = shares.get(code);
        if (!share || share.expiresAt <= Date.now()) {
          if (share) closeShare(code, 'expired');
          return reply({ ok: false, error: 'Invalid or expired code.' });
        }
        share.receivers.add(socket.id);
        joinedCodes.add(code);
        nsp.to(share.senderSocketId).emit('share:receiver-joined', {
          code,
          receiverSocketId: socket.id,
        });
        reply({
          ok: true,
          kind: share.kind || 'files',
          code,
          senderName: share.senderName,
          files: share.files || [],
          text: share.text || '',
          contentType: share.contentType || 'text',
          expiresAt: share.expiresAt,
          iceServers: share.kind === 'text' ? [] : buildIceServers(),
        });
      } catch {
        reply({ ok: false, error: 'Enter a valid 6-digit code.' });
      }
    });

    // Receiver asks sender to start streaming a specific file over WebRTC.
    socket.on('share:request-file', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (++burst > 60) return reply({ ok: false, error: 'RATE_LIMITED' });
        const msg = fileActionSchema.parse(payload);
        const share = shares.get(msg.code);
        if (!share || share.expiresAt <= Date.now()) return reply({ ok: false, error: 'EXPIRED' });
        if (!share.receivers.has(socket.id)) return reply({ ok: false, error: 'NOT_JOINED' });
        const file = share.files.find((f) => f.id === msg.fileId);
        if (!file) return reply({ ok: false, error: 'FILE_NOT_FOUND' });
        nsp.to(share.senderSocketId).emit('share:request-file', {
          code: msg.code,
          fileId: msg.fileId,
          transferId: msg.transferId,
          receiverSocketId: socket.id,
        });
        reply({ ok: true });
      } catch {
        reply({ ok: false, error: 'BAD_REQUEST' });
      }
    });

    // Receiver asks sender to stream via Socket.IO relay when direct WebRTC fails.
    socket.on('share:relay-start', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (++burst > 60) return reply({ ok: false, error: 'RATE_LIMITED' });
        const msg = fileActionSchema.parse(payload);
        const share = shares.get(msg.code);
        if (!share || share.expiresAt <= Date.now()) return reply({ ok: false, error: 'EXPIRED' });
        if (!share.receivers.has(socket.id)) return reply({ ok: false, error: 'NOT_JOINED' });
        const file = share.files.find((f) => f.id === msg.fileId);
        if (!file) return reply({ ok: false, error: 'FILE_NOT_FOUND' });
        nsp.to(share.senderSocketId).emit('share:relay-start', {
          code: msg.code,
          fileId: msg.fileId,
          transferId: msg.transferId,
          receiverSocketId: socket.id,
        });
        reply({ ok: true });
      } catch {
        reply({ ok: false, error: 'BAD_REQUEST' });
      }
    });

    // Streams 16 KB chunks in-memory from sender to receiver (nothing stored on server).
    socket.on('share:relay-chunk', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const code = String(payload?.code || '').replace(/\D/g, '');
        const share = shares.get(code);
        if (!share || share.senderSocketId !== socket.id) return reply({ ok: false, error: 'FORBIDDEN' });
        if (!payload?.toSocketId || !share.receivers.has(payload.toSocketId)) return reply({ ok: false, error: 'FORBIDDEN' });
        nsp.to(payload.toSocketId).emit('share:relay-chunk', {
          code,
          transferId: payload.transferId,
          chunk: payload.chunk,
          eof: Boolean(payload.eof),
        });
        reply({ ok: true });
      } catch {
        reply({ ok: false, error: 'BAD_REQUEST' });
      }
    });

    // WebRTC SDP / ICE signalling between sender and a joined receiver.
    socket.on('share:signal', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (++burst > 120) return reply({ ok: false, error: 'RATE_LIMITED' });
        const msg = signalSchema.parse(payload);
        const share = shares.get(msg.code);
        if (!share || share.expiresAt <= Date.now()) return reply({ ok: false, error: 'EXPIRED' });
        let targetId = null;
        if (socket.id === share.senderSocketId) {
          if (msg.toSocketId && share.receivers.has(msg.toSocketId)) targetId = msg.toSocketId;
        } else if (share.receivers.has(socket.id)) {
          targetId = share.senderSocketId;
        }
        if (!targetId) return reply({ ok: false, error: 'FORBIDDEN' });
        nsp.to(targetId).emit('share:signal', {
          code: msg.code,
          transferId: msg.transferId,
          fromSocketId: socket.id,
          data: msg.data,
        });
        reply({ ok: true });
      } catch {
        reply({ ok: false, error: 'BAD_REQUEST' });
      }
    });

    // Receiver confirms file downloaded / cancelled.
    socket.on('share:complete', (payload) => {
      try {
        const msg = cancelSchema.parse(payload);
        const share = shares.get(msg.code);
        if (!share || !share.receivers.has(socket.id)) return;
        nsp.to(share.senderSocketId).emit('share:complete', {
          code: msg.code,
          transferId: msg.transferId,
          fromSocketId: socket.id,
        });
      } catch {}
    });

    socket.on('share:cancel', (payload) => {
      try {
        const msg = cancelSchema.parse(payload);
        const share = shares.get(msg.code);
        if (!share) return;
        const targetId =
          socket.id === share.senderSocketId && msg.toSocketId && share.receivers.has(msg.toSocketId)
            ? msg.toSocketId
            : share.receivers.has(socket.id)
              ? share.senderSocketId
              : null;
        if (targetId) {
          nsp.to(targetId).emit('share:cancel', {
            code: msg.code,
            transferId: msg.transferId,
            fromSocketId: socket.id,
          });
        }
      } catch {}
    });

    socket.on('disconnect', () => {
      clearInterval(burstTimer);
      for (const code of ownedCodes) closeShare(code, 'sender_left');
      for (const code of joinedCodes) {
        const share = shares.get(code);
        if (share) {
          share.receivers.delete(socket.id);
          nsp.to(share.senderSocketId).emit('share:receiver-left', { code, receiverSocketId: socket.id });
        }
      }
    });
  });

  return nsp;
}
