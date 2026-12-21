import rateLimit from 'express-rate-limit';
import { ZodError } from 'zod';
import { AppError } from '../utils/helpers.js';

export const validate = (schema, source = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[source]);
  if (!result.success) {
    const msg = result.error.issues.map((i) => `${i.path.join('.') || source}: ${i.message}`).join('; ');
    return next(new AppError(400, msg, 'VALIDATION_ERROR'));
  }
  req[source] = result.data;
  next();
};

const limiter = (windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: message, code: 'RATE_LIMITED' },
  });

export const globalLimiter = limiter(60_000, 300, 'Too many requests, slow down.');
export const authLimiter = limiter(15 * 60_000, 30, 'Too many attempts, try again later.');
export const pairingLimiter = limiter(60_000, 20, 'Too many pairing attempts.');
export const uploadLimiter = limiter(60_000, 20, 'Too many uploads, slow down.');

export const notFound = (_req, _res, next) => next(new AppError(404, 'Not found', 'NOT_FOUND'));

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: 'Invalid input', code: 'VALIDATION_ERROR' });
  }
  if (err.name === 'MulterError') {
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    return res
      .status(tooBig ? 413 : 400)
      .json({ error: tooBig ? 'File is too large' : 'Upload rejected', code: tooBig ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR' });
  }
  if (err.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid identifier', code: 'VALIDATION_ERROR' });
  }
  if (err.code === 11000) {
    return res.status(409).json({ error: 'Already exists', code: 'CONFLICT' });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  console.error('[error]', err);
  res.status(500).json({ error: 'Something went wrong', code: 'INTERNAL' });
}
