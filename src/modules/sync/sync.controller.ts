import { FastifyReply, FastifyRequest } from 'fastify';
import { getAuthContext } from '../../utils/requestContext';
import { bootstrapSyncQuerySchema } from './sync.schema';
import * as syncService from './sync.service';

export const bootstrap = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const query = bootstrapSyncQuerySchema.parse(request.query);
  const payload = await syncService.getBootstrapSync(userId, query);
  return reply.send(payload);
};
