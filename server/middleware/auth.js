import User from '../models/User.js';
import Device from '../models/Device.js';
import { AppError, asyncHandler, verifyToken } from '../utils/helpers.js';

/** Validates a JWT and returns { user, deviceId } or throws. Used by REST and Socket.IO. */
export async function authenticateToken(token) {
  if (!token) throw new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    throw new AppError(401, 'Invalid or expired session', 'UNAUTHENTICATED');
  }
  const user = await User.findById(payload.sub);
  if (!user || (user.tokenVersion || 0) !== payload.tv) {
    throw new AppError(401, 'Session is no longer valid', 'UNAUTHENTICATED');
  }
  let deviceId = null;
  if (payload.did) {
    // Device-scoped tokens die the moment the device is revoked.
    const device = await Device.findOne({ _id: payload.did, userId: user._id }).select('_id');
    if (!device) throw new AppError(401, 'This device has been revoked', 'DEVICE_REVOKED');
    deviceId = String(device._id);
  }
  return { user, deviceId };
}

export const requireAuth = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const { user, deviceId } = await authenticateToken(token);
  req.user = user;
  req.sessionDeviceId = deviceId; // non-null for QR-paired (device-scoped) sessions
  next();
});

/** Blocks device-scoped sessions from sensitive actions such as pairing or revoking other devices. */
export const requireFullSession = (req, _res, next) => {
  if (req.sessionDeviceId) {
    return next(new AppError(403, 'Sign in with your account to do this', 'FULL_SESSION_REQUIRED'));
  }
  next();
};
