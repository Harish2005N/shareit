import { z } from 'zod';
import Device, { DEVICE_TYPES } from '../models/Device.js';
import { AppError, publicDevice } from '../utils/helpers.js';
import { disconnectDevice, emitToUser } from '../sockets/emitter.js';

export const deviceSchema = z.object({
  deviceName: z.string().trim().min(1).max(80),
  deviceType: z.enum(DEVICE_TYPES).default('other'),
  deviceIdentifier: z.string().trim().min(8).max(100),
});

export async function listDevices(req, res) {
  const devices = await Device.find({ userId: req.user._id }).sort({ lastActive: -1 });
  res.json({ devices: devices.map(publicDevice) });
}

/** Registers (or updates) the calling browser as a device. Idempotent per deviceIdentifier. */
export async function registerDevice(req, res) {
  const { deviceName, deviceType, deviceIdentifier } = req.body;
  const filter = { userId: req.user._id, deviceIdentifier };

  if (req.sessionDeviceId) {
    // Device-scoped sessions may only touch their own record.
    const existing = await Device.findOne(filter);
    if (!existing || req.sessionDeviceId !== String(existing._id)) {
      throw new AppError(403, 'Not allowed', 'FORBIDDEN');
    }
    existing.deviceName = deviceName;
    existing.deviceType = deviceType;
    await existing.save();
    return res.json({ device: publicDevice(existing) });
  }

  let device;
  let created = false;
  try {
    const result = await Device.findOneAndUpdate(
      filter,
      { $set: { deviceName, deviceType } },
      { new: true, upsert: true, setDefaultsOnInsert: true, includeResultMetadata: true },
    );
    device = result.value;
    created = Boolean(result.lastErrorObject && !result.lastErrorObject.updatedExisting);
  } catch (err) {
    // Concurrent first-time registrations (e.g. React StrictMode double-mount) can race on the unique index.
    if (err.code !== 11000) throw err;
    device = await Device.findOneAndUpdate(filter, { $set: { deviceName, deviceType } }, { new: true });
    if (!device) throw err;
  }

  if (created) {
    emitToUser(req.user._id, 'device:added', publicDevice(device));
    return res.status(201).json({ device: publicDevice(device) });
  }
  res.json({ device: publicDevice(device) });
}

export async function revokeDevice(req, res) {
  const device = await Device.findOne({ _id: req.params.id, userId: req.user._id });
  if (!device) throw new AppError(404, 'Device not found', 'NOT_FOUND');
  // Paired (device-scoped) sessions may only remove themselves.
  if (req.sessionDeviceId && req.sessionDeviceId !== String(device._id)) {
    throw new AppError(403, 'Sign in with your account to remove other devices', 'FULL_SESSION_REQUIRED');
  }
  await Device.deleteOne({ _id: device._id });
  await disconnectDevice(device._id);
  emitToUser(req.user._id, 'device:removed', { deviceId: String(device._id) });
  res.json({ ok: true });
}
