import { z } from 'zod';
import Pairing from '../models/Pairing.js';
import Device, { DEVICE_TYPES } from '../models/Device.js';
import User from '../models/User.js';
import { env } from '../config/env.js';
import { AppError, publicDevice, randomToken, sha256, signToken } from '../utils/helpers.js';
import { emitToUser } from '../sockets/emitter.js';

export const scanSchema = z.object({
  token: z.string().min(20).max(100),
  deviceName: z.string().trim().min(1).max(80),
  deviceType: z.enum(DEVICE_TYPES).default('other'),
  deviceIdentifier: z.string().trim().min(8).max(100),
});
export const approveSchema = z.object({
  pairingId: z.string().regex(/^[a-f\d]{24}$/i),
  approve: z.boolean().default(true),
});

const isExpired = (p) => p.expiresAt.getTime() <= Date.now();

export async function createPairing(req, res) {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + env.pairingTtlSeconds * 1000);
  const pairing = await Pairing.create({
    pairingTokenHash: sha256(token),
    initiatingUserId: req.user._id,
    expiresAt,
  });
  // The token is single-use, short-lived and only proves "someone scanned this QR".
  // It is NOT a credential: a device still needs explicit approval from the signed-in user.
  res.status(201).json({
    pairingId: pairing._id,
    token,
    pairingUrl: `${env.clientOrigins[0]}/pair?token=${token}`,
    expiresAt,
  });
}

export async function scanPairing(req, res) {
  const { token, deviceName, deviceType, deviceIdentifier } = req.body;
  const pairing = await Pairing.findOne({ pairingTokenHash: sha256(token) });
  if (!pairing || isExpired(pairing)) throw new AppError(410, 'This pairing code has expired', 'PAIRING_EXPIRED');
  if (pairing.pairingStatus !== 'pending') throw new AppError(409, 'This pairing code was already used', 'PAIRING_USED');

  const pollSecret = randomToken(24);
  pairing.pollSecretHash = sha256(pollSecret);
  pairing.deviceInformation = { deviceName, deviceType, deviceIdentifier };
  pairing.pairingStatus = 'scanned';
  await pairing.save();

  emitToUser(pairing.initiatingUserId, 'pairing:scanned', {
    pairingId: String(pairing._id),
    deviceInformation: pairing.deviceInformation,
    expiresAt: pairing.expiresAt,
  });
  res.json({ pairingId: pairing._id, pollSecret, expiresAt: pairing.expiresAt });
}

export async function approvePairing(req, res) {
  const { pairingId, approve } = req.body;
  const pairing = await Pairing.findOne({ _id: pairingId, initiatingUserId: req.user._id });
  if (!pairing) throw new AppError(404, 'Pairing not found', 'NOT_FOUND');
  if (isExpired(pairing)) throw new AppError(410, 'This pairing request has expired', 'PAIRING_EXPIRED');
  if (pairing.pairingStatus !== 'scanned') throw new AppError(409, 'Nothing to approve', 'PAIRING_STATE');

  if (!approve) {
    pairing.pairingStatus = 'rejected';
    await pairing.save();
    return res.json({ status: 'rejected' });
  }

  const info = pairing.deviceInformation;
  const device = await Device.findOneAndUpdate(
    { userId: req.user._id, deviceIdentifier: info.deviceIdentifier },
    { $set: { deviceName: info.deviceName, deviceType: info.deviceType, pairedAt: new Date() } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  pairing.pairingStatus = 'approved';
  pairing.deviceId = device._id;
  await pairing.save();

  emitToUser(req.user._id, 'device:added', publicDevice(device));
  res.json({ status: 'approved', device: publicDevice(device) });
}

/** Polled by the scanning device. Hands over a device-scoped session exactly once after approval. */
export async function pairingStatus(req, res) {
  const secret = String(req.query.secret || '');
  const pairing = await Pairing.findById(req.params.id);
  if (!pairing || !secret || !pairing.pollSecretHash || pairing.pollSecretHash !== sha256(secret)) {
    throw new AppError(404, 'Pairing not found', 'NOT_FOUND');
  }
  if (pairing.pairingStatus === 'approved') {
    // Atomic claim so the session token can only be issued once.
    const claimed = await Pairing.findOneAndUpdate(
      { _id: pairing._id, pairingStatus: 'approved' },
      { $set: { pairingStatus: 'claimed' } },
    );
    if (!claimed) return res.json({ status: 'claimed' });
    const [user, device] = await Promise.all([
      User.findById(pairing.initiatingUserId),
      Device.findById(pairing.deviceId),
    ]);
    if (!user || !device) throw new AppError(410, 'Pairing no longer valid', 'PAIRING_EXPIRED');
    return res.json({
      status: 'approved',
      token: signToken(user, device._id),
      device: publicDevice(device),
      user: { id: user._id, name: user.name, email: user.email },
    });
  }
  if (isExpired(pairing) && pairing.pairingStatus !== 'claimed') return res.json({ status: 'expired' });
  res.json({ status: pairing.pairingStatus });
}
