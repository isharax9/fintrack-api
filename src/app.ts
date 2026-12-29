import Fastify, { FastifyInstance } from 'fastify';
import { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import etag from '@fastify/etag';
import multipart from '@fastify/multipart';
import { authenticate } from './middleware/authenticate';

// Plugins
import corsPlugin from './plugins/cors';
import helmetPlugin from './plugins/helmet';
import rateLimitPlugin from './plugins/rateLimit';
import swaggerPlugin from './plugins/swagger';

// Routes
import authRoutes from './modules/auth/auth.routes';
import userRoutes from './modules/user/user.routes';
import categoriesRoutes from './modules/categories/categories.routes';
import transactionsRoutes from './modules/transactions/transactions.routes';
import budgetGoalsRoutes from './modules/budgetGoals/budgetGoals.routes';
import reportsRoutes from './modules/reports/reports.routes';

import accountsRoutes from './modules/accounts/accounts.routes';
import transfersRoutes from './modules/transfers/transfers.routes';
import tagsRoutes from './modules/tags/tags.routes';
import savingsRoutes from './modules/savings/savings.routes';
import exportsRoutes from './modules/exports/exports.routes';
import recurringRoutes from './modules/recurring/recurring.routes';
import auditRoutes from './modules/audit/audit.routes';
import importsRoutes from './modules/imports/imports.routes';
import notificationsRoutes from './modules/notifications/notifications.routes';
import loansRoutes from './modules/loans/loans.routes';
import fixedDepositsRoutes from './modules/fixedDeposits/fixedDeposits.routes';
import smsAuditRoutes from './modules/smsAudit/smsAudit.routes';
import syncRoutes from './modules/sync/sync.routes';
import { errorHandler, notFound } from './utils/errors';
import { healthResponse, readinessResponse } from './utils/openapi';
import { prisma } from './config/db';
import { redis } from './config/redis';
import { env } from './config/env';

import { initCronJobs } from './modules/cron/scheduler';

declare module 'fastify' {
  export interface FastifyInstance {
    authenticate: typeof authenticate;
  }
}

async function healthRoutes(fastify: FastifyInstance) {
  // Liveness: process is up and able to serve requests.
  fastify.get('/health', {
    schema: {
      tags: ['Health'],
      summary: 'Liveness check',
      response: {
        200: healthResponse,
      },
    },
  }, async (request) => {
    return {
      status: 'ok',
      timestamp: new Date(),
      uptime: process.uptime(),
      requestId: String(request.id),
    };
  });

  // Readiness: dependencies are reachable enough to receive production traffic.
  fastify.get('/ready', {
    schema: {
      tags: ['Health'],
      summary: 'Readiness check',
      response: {
        200: readinessResponse,
        503: readinessResponse,
      },
    },
  }, async (request, reply) => {
    const check = async (probe: () => Promise<unknown>) => {
      const startedAt = Date.now();
      try {
        await probe();
        return { status: 'ok', latencyMs: Date.now() - startedAt };
      } catch (error) {
        request.log.warn({ err: error }, 'Readiness probe failed');
        const isProd = env.NODE_ENV === 'production' || process.env.NODE_ENV === 'production';
        return {
          status: 'error',
          latencyMs: Date.now() - startedAt,
          message: isProd
            ? 'Dependency check failed'
            : (error instanceof Error ? error.message : 'Dependency check failed'),
        };
      }
    };

    const redisClient = redis;
    const [database, redisCheck] = await Promise.all([
      check(() => prisma.$queryRaw`SELECT 1`),
      redisClient ? check(() => redisClient.ping()) : Promise.resolve({ status: 'skipped', message: 'Redis is not configured' }),
    ]);

    const ready = database.status === 'ok' && redisCheck.status !== 'error';
    const body = {
      status: ready ? 'ready' : 'not_ready',
      timestamp: new Date(),
      uptime: process.uptime(),
      requestId: String(request.id),
      checks: {
        database,
        redis: redisCheck,
      },
    };

    return reply.code(ready ? 200 : 503).send(body);
  });
}

export function buildApp() {
  const app = Fastify({
    rewriteUrl: (req) => (req.url ? req.url.replace(/^\/+/, '/') : '/'),
    logger: {
      level: env.LOG_LEVEL,
      redact: ['req.headers.authorization', 'req.headers.cookie', 'password', '*.password', 'refreshToken', '*.refreshToken'],
    },
    requestIdHeader: 'x-request-id',
    requestIdLogLabel: 'requestId',
    trustProxy: env.TRUST_PROXY,
  }).withTypeProvider<TypeBoxTypeProvider>();

  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler((request) => {
    throw notFound(`Route ${request.method} ${request.url} not found`);
  });

  // Register Custom Decorators
  app.decorate('authenticate', authenticate);

  // Register Global Plugins
  app.register(corsPlugin);
  app.register(helmetPlugin);
  app.register(rateLimitPlugin);
  // Register ETag before compress (and both before any route-registering plugins like swagger)
  // so weak ETags are computed on uncompressed payloads and matching If-None-Match requests
  // return 304 without wasting CPU on compression.
  app.register(etag, {
    algorithm: 'fnv1a',
    weak: true,
  });
  app.register(compress, {
    global: true,
    threshold: 1024,
    encodings: ['br', 'gzip', 'deflate'],
  });
  app.register(swaggerPlugin);
  app.register(cookie);
  app.register(multipart, {
    limits: {
      files: 1,
      fileSize: 10 * 1024 * 1024,
    },
  });

  // Enable private conditional caching (ETag / 304 Not Modified) for authenticated API GETs
  // without permitting shared/proxy caching of user financial data.
  app.addHook('onSend', async (request, reply, payload) => {
    if (
      request.method === 'GET' &&
      request.url.startsWith('/api/') &&
      Boolean(request.headers.authorization) &&
      reply.statusCode === 200 &&
      !reply.hasHeader('cache-control')
    ) {
      reply.header('Cache-Control', 'private, no-cache');
    }
    return payload;
  });

  app.register(healthRoutes);

  // Register API Routes
  app.register(authRoutes, { prefix: '/api/auth' });
  app.register(userRoutes, { prefix: '/api/user' });
  app.register(categoriesRoutes, { prefix: '/api/categories' });
  app.register(transactionsRoutes, { prefix: '/api/transactions' });
  app.register(budgetGoalsRoutes, { prefix: '/api/budget-goals' });
  app.register(reportsRoutes, { prefix: '/api/reports' });
  
  app.register(accountsRoutes, { prefix: '/api/accounts' });
  app.register(transfersRoutes, { prefix: '/api/transfers' });
  app.register(tagsRoutes, { prefix: '/api/tags' });
  app.register(savingsRoutes, { prefix: '/api/savings' });
  app.register(exportsRoutes, { prefix: '/api/exports' });
  app.register(recurringRoutes, { prefix: '/api/recurring' });
  app.register(auditRoutes, { prefix: '/api/audit' });
  app.register(importsRoutes, { prefix: '/api/imports' });
  app.register(notificationsRoutes, { prefix: '/api/notifications' });
  app.register(loansRoutes, { prefix: '/api/loans' });
  app.register(fixedDepositsRoutes, { prefix: '/api/fixed-deposits' });
  app.register(smsAuditRoutes, { prefix: '/api/sms-audit' });
  app.register(syncRoutes, { prefix: '/api/sync' });

  const cronTasks = env.ENABLE_CRON ? initCronJobs() : [];
  if (env.ENABLE_CRON) {
    app.log.info({ count: cronTasks.length }, 'Cron jobs initialized');
  }

  app.addHook('onClose', async () => {
    await Promise.allSettled(cronTasks.map((task) => task.stop()));
    await prisma.$disconnect();
    if (redis) {
      await redis.quit();
    }
  });

  return app;
}
