import { FastifyInstance } from 'fastify';
import {
  bearerAuth,
  errorResponse,
  syncBootstrapQuery,
  syncBootstrapResponse,
} from '../../utils/openapi';
import * as syncController from './sync.controller';

export default async function syncRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.get('/bootstrap', {
    schema: {
      tags: ['Sync'],
      summary: '1-RTT bootstrap sync returning user profile, metadata, transactions, budgets, loans, FDs, and SMS audit counts',
      security: bearerAuth,
      querystring: syncBootstrapQuery,
      response: {
        200: syncBootstrapResponse,
        400: errorResponse,
        401: errorResponse,
        404: errorResponse,
      },
    },
    handler: syncController.bootstrap,
  });
}
