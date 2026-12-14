import { FastifyReply, FastifyRequest } from 'fastify';
import { getAuthContext, getRequestMetadata } from '../../utils/requestContext';
import {
  approveSmsAuditSchema,
  ingestSmsBatchSchema,
  ingestSmsSchema,
  rejectSmsAuditSchema,
  smsAuditParamsSchema,
  smsAuditQuerySchema,
  updateSmsAuditSchema,
} from './smsAudit.schema';
import * as smsAuditService from './smsAudit.service';

export const ingest = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const data = ingestSmsSchema.parse(request.body);
  const result = await smsAuditService.ingestSms(userId, data, getRequestMetadata(request));
  return reply.code(result.status === 'QUEUED' ? 201 : 200).send(result);
};

export const ingestBatch = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { items } = ingestSmsBatchSchema.parse(request.body);
  const result = await smsAuditService.ingestSmsBatch(userId, items, getRequestMetadata(request));
  return reply.send(result);
};

export const list = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const query = smsAuditQuerySchema.parse(request.query);
  const result = await smsAuditService.listSmsAuditItems(userId, query);
  return reply.send(result);
};

export const getOne = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = smsAuditParamsSchema.parse(request.params);
  const result = await smsAuditService.getSmsAuditItem(userId, id);
  return reply.send(result);
};

export const update = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = smsAuditParamsSchema.parse(request.params);
  const data = updateSmsAuditSchema.parse(request.body);
  const result = await smsAuditService.updateSmsAuditItem(
    userId,
    id,
    data,
    getRequestMetadata(request),
  );
  return reply.send(result);
};

export const approve = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = smsAuditParamsSchema.parse(request.params);
  const data = approveSmsAuditSchema.parse(request.body ?? {});
  const result = await smsAuditService.approveSmsAuditItem(
    userId,
    id,
    data,
    getRequestMetadata(request),
  );
  return reply.send(result);
};

export const reject = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = smsAuditParamsSchema.parse(request.params);
  const data = rejectSmsAuditSchema.parse(request.body ?? {});
  const result = await smsAuditService.rejectSmsAuditItem(
    userId,
    id,
    data,
    getRequestMetadata(request),
  );
  return reply.send(result);
};

export const remove = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = smsAuditParamsSchema.parse(request.params);
  await smsAuditService.deleteSmsAuditItem(userId, id, getRequestMetadata(request));
  return reply.send({ message: 'SMS audit item deleted' });
};
