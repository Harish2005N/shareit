import bcrypt from 'bcryptjs';
import { z } from 'zod';
import User from '../models/User.js';
import { AppError, publicUser, signToken } from '../utils/helpers.js';

export const registerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8).max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});

export async function register(req, res) {
  const { name, email, password } = req.body;
  if (await User.exists({ email })) throw new AppError(409, 'Email is already registered', 'EMAIL_TAKEN');
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({ name, email, passwordHash });
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
}

// Pre-computed hash so unknown emails take the same time as wrong passwords.
const DUMMY_HASH = bcrypt.hashSync('syncdrop-dummy-password', 12);

export async function login(req, res) {
  const { email, password } = req.body;
  const user = await User.findOne({ email }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user?.passwordHash || DUMMY_HASH);
  if (!user || !ok) throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  res.json({ token: signToken(user), user: publicUser(user) });
}

export async function logout(req, res) {
  // Bumping tokenVersion invalidates every token issued for this account.
  await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } });
  res.json({ ok: true });
}

export async function me(req, res) {
  res.json({ user: publicUser(req.user), deviceScoped: Boolean(req.sessionDeviceId), sessionDeviceId: req.sessionDeviceId });
}
