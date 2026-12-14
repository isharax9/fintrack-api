import { FastifyReply, FastifyRequest } from 'fastify';
import { getAuthContext, getRequestMetadata } from '../../utils/requestContext';
import {
  createFixedDepositSchema,
  fixedDepositParamsSchema,
  fixedDepositQuerySchema,
  updateFixedDepositSchema,
  withdrawFixedDepositSchema,
} from './fixedDeposits.schema';
import * as fixedDepositsService from './fixedDeposits.service';

export const list = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const query = fixedDepositQuerySchema.parse(request.query);
  const result = await fixedDepositsService.listFixedDeposits(userId, query);
  return reply.send(result);
};

export const create = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const data = createFixedDepositSchema.parse(request.body);
  const result = await fixedDepositsService.createFixedDeposit(
    userId,
    data,
    getRequestMetadata(request),
  );
  return reply.code(201).send(result);
};

export const getOne = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = fixedDepositParamsSchema.parse(request.params);
  const result = await fixedDepositsService.getFixedDeposit(userId, id);
  return reply.send(result);
};

export const update = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = fixedDepositParamsSchema.parse(request.params);
  const data = updateFixedDepositSchema.parse(request.body);
  const result = await fixedDepositsService.updateFixedDeposit(
    userId,
    id,
    data,
    getRequestMetadata(request),
  );
  return reply.send(result);
};

export const withdraw = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = fixedDepositParamsSchema.parse(request.params);
  const data = withdrawFixedDepositSchema.parse(request.body ?? {});
  const result = await fixedDepositsService.withdrawFixedDeposit(
    userId,
    id,
    data,
    getRequestMetadata(request),
  );
  return reply.send(result);
};

export const remove = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = fixedDepositParamsSchema.parse(request.params);
  await fixedDepositsService.deleteFixedDeposit(userId, id, getRequestMetadata(request));
  return reply.send({ message: 'Fixed deposit deleted' });
};
