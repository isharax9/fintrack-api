import fp from 'fastify-plugin';
import cors from '@fastify/cors';
import { env } from '../config/env';
import { forbidden } from '../utils/errors';

const PRODUCTION_FRONTEND_ORIGIN = 'https://fintrack.helasoft.tech';

export default fp(async (fastify) => {
  const isProd = env.NODE_ENV === 'production';
  const allowedOrigins = new Set([
    env.FRONTEND_URL,
    PRODUCTION_FRONTEND_ORIGIN,
    ...(isProd
      ? []
      : [
          'http://localhost:3000',
          'http://localhost:3001',
          'http://localhost:3002',
          'http://127.0.0.1:3000',
          'http://127.0.0.1:3001',
          'http://127.0.0.1:3002',
          'http://[::1]:3000',
        ]),
  ]);

  const isLocalOrigin = (origin: string) =>
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);

  fastify.register(cors, {
    origin: (origin, cb) => {
      // Allow server-to-server calls. In production, only allow configured non-local frontend origins.
      if (
        !origin ||
        (isProd
          ? allowedOrigins.has(origin) && !isLocalOrigin(origin)
          : allowedOrigins.has(origin) || isLocalOrigin(origin))
      ) {
        cb(null, true);
        return;
      }
      fastify.log.warn(`CORS blocked for origin: ${origin}`);
      cb(forbidden('Origin not allowed by CORS'), false);
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
});
