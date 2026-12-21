import 'dotenv/config';

const int = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : d;
};
const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

// Hard ceiling: cloud copies can never live longer than 5 minutes, whatever the env says.
export const MAX_FILE_TTL_SECONDS = 300;

const e = process.env;

export const env = {
  nodeEnv: e.NODE_ENV || 'development',
  port: int(e.PORT, 5000),
  mongoUri: e.MONGODB_URI || 'mongodb://127.0.0.1:27017/syncdrop',
  jwtSecret: e.JWT_SECRET || '',
  jwtExpiresIn: e.JWT_EXPIRES_IN || '30d',
  clientOrigins: list(e.CLIENT_URL || 'http://localhost:5173'),
  trustProxy: e.TRUST_PROXY === 'true',
  maxFileSizeBytes: int(e.MAX_FILE_SIZE_MB, 100) * 1024 * 1024,
  clipboardRetentionDays: int(e.CLIPBOARD_RETENTION_DAYS, 7),
  fileTtlSeconds: Math.min(int(e.FILE_TTL_SECONDS, MAX_FILE_TTL_SECONDS), MAX_FILE_TTL_SECONDS),
  cleanupIntervalMs: int(e.CLEANUP_INTERVAL_SECONDS, 15) * 1000,
  pairingTtlSeconds: int(e.PAIRING_TTL_SECONDS, 120),
  storage: {
    endpoint: e.STORAGE_ENDPOINT || undefined,
    region: e.STORAGE_REGION || 'auto',
    bucket: e.STORAGE_BUCKET || '',
    accessKeyId: e.STORAGE_ACCESS_KEY_ID || '',
    secretAccessKey: e.STORAGE_SECRET_ACCESS_KEY || '',
    forcePathStyle: e.STORAGE_FORCE_PATH_STYLE === 'true',
    applyLifecycle: e.STORAGE_APPLY_LIFECYCLE === 'true',
  },
  rtc: {
    stunUrls: list(e.STUN_URLS || 'stun:stun.l.google.com:19302'),
    turnUrls: list(e.TURN_URLS),
    turnUsername: e.TURN_USERNAME || '',
    turnCredential: e.TURN_CREDENTIAL || '',
  },
};

export const storageConfigured = () =>
  Boolean(env.storage.bucket && env.storage.accessKeyId && env.storage.secretAccessKey);

export function assertEnv() {
  if (!env.jwtSecret || env.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set to a random string of at least 32 characters.');
  }
}
