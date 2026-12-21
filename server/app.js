import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { env } from './config/env.js';
import routes from './routes/index.js';
import { globalLimiter, notFound, errorHandler } from './middleware/common.js';

export function createApp() {
  const app = express();
  if (env.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        // Allow same-origin / non-browser requests (no Origin header) and the configured client origins only.
        if (!origin || env.clientOrigins.includes(origin)) return cb(null, true);
        cb(new Error('Origin not allowed'));
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '200kb' }));
  app.use('/api', globalLimiter, routes);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
