import { Redis } from 'ioredis';
import { env } from './env';

const createRedisClient = () => {
  if (!env.REDIS_URL || env.NODE_ENV === 'test') {
    return null;
  }

  const url = new URL(env.REDIS_URL);
  const tls =
    url.protocol === 'rediss:'
      ? {
          rejectUnauthorized: process.env.REDIS_TLS_REJECT_UNAUTHORIZED !== 'false',
        }
      : undefined;

  const client = new Redis(env.REDIS_URL, {
    connectTimeout: 5000,
    maxRetriesPerRequest: 1,
    tls,
  });

  client.on('error', (error) => {
    console.error('Redis connection error:', error.message);
  });

  return client;
};

export const redis = createRedisClient();

if (!redis) {
  console.warn("REDIS_URL is not provided, redis connection skipped.");
}
