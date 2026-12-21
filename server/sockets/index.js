import { Server } from 'socket.io';
import { z } from 'zod';
import { env } from '../config/env.js';
import Device from '../models/Device.js';
import { authenticateToken } from '../middleware/auth.js';
import { setIO, isDeviceOnline } from './emitter.js';
import { initShareNamespace } from './share.js';

// Socket.IO carries only signalling and small status messages, never file bytes.
const RELAYED_EVENTS = [
  'transfer:offer', // sender -> receiver: {transferId, name, size, mime}
  'transfer:accept',
  'transfer:reject',
  'transfer:cancel',
  'transfer:progress',
  'transfer:complete',
  'transfer:fallback', // sender tells receiver the direct transfer failed
  'rtc:signal', // SDP offers/answers and ICE candidates
];

const relaySchema = z
  .object({
    toDeviceId: z.string().regex(/^[a-f\d]{24}$/i),
    transferId: z.string().min(1).max(64),
    data: z.any().optional(),
  })
  .refine((v) => JSON.stringify(v.data ?? null).length <= 16_000, 'payload too large');

async function setStatus(deviceId, status, io) {
  const device = await Device.findByIdAndUpdate(
    deviceId,
    { connectionStatus: status, lastActive: new Date() },
    { new: true },
  );
  if (device) {
    io.to(`user:${device.userId}`).emit('device:status', {
      deviceId: String(device._id),
      connectionStatus: status,
      lastActive: device.lastActive,
    });
  }
}

export function initSockets(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: env.clientOrigins, credentials: true },
    maxHttpBufferSize: 64 * 1024, // keeps file data off the socket by construction
  });
  setIO(io);
  initShareNamespace(io);

  io.use(async (socket, next) => {
    try {
      const { token, deviceId } = socket.handshake.auth || {};
      const { user, deviceId: scopedDeviceId } = await authenticateToken(token);
      if (!deviceId || (scopedDeviceId && scopedDeviceId !== deviceId)) throw new Error('bad device');
      const device = await Device.findOne({ _id: deviceId, userId: user._id }).select('_id');
      if (!device) throw new Error('unknown device');
      socket.data.userId = String(user._id);
      socket.data.deviceId = String(device._id);
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', async (socket) => {
    const { userId, deviceId } = socket.data;
    socket.join([`user:${userId}`, `device:${deviceId}`]);
    await setStatus(deviceId, 'online', io).catch(() => {});

    // Small per-socket cache of "device belongs to my user" lookups.
    const ownCache = new Map();
    const owns = async (targetId) => {
      const hit = ownCache.get(targetId);
      if (hit && hit.until > Date.now()) return hit.ok;
      const ok = Boolean(await Device.exists({ _id: targetId, userId }));
      ownCache.set(targetId, { ok, until: Date.now() + 10_000 });
      return ok;
    };

    let burst = 0;
    const burstTimer = setInterval(() => (burst = 0), 1000);

    for (const event of RELAYED_EVENTS) {
      socket.on(event, async (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          if (++burst > 100) return reply({ ok: false, error: 'RATE_LIMITED' });
          const msg = relaySchema.parse(payload);
          if (!(await owns(msg.toDeviceId))) return reply({ ok: false, error: 'FORBIDDEN' });
          if (!(await isDeviceOnline(msg.toDeviceId))) return reply({ ok: false, error: 'DEVICE_OFFLINE' });
          io.to(`device:${msg.toDeviceId}`).emit(event, {
            fromDeviceId: deviceId,
            transferId: msg.transferId,
            data: msg.data,
          });
          reply({ ok: true });
        } catch {
          reply({ ok: false, error: 'BAD_REQUEST' });
        }
      });
    }

    socket.on('disconnect', async () => {
      clearInterval(burstTimer);
      // Only mark offline when the device has no other open connection (e.g. a second tab).
      const remaining = await io.in(`device:${deviceId}`).fetchSockets();
      if (remaining.length === 0) await setStatus(deviceId, 'offline', io).catch(() => {});
    });
  });

  return io;
}
