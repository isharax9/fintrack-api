import { FastifyReply, FastifyRequest } from 'fastify';
import { getAuthContext, getRequestMetadata } from '../../utils/requestContext';
import {
  createLoanSchema,
  loanParamsSchema,
  loanQuerySchema,
  recordLoanPaymentSchema,
  updateLoanSchema,
} from './loans.schema';
import * as loansService from './loans.service';

export const list = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const query = loanQuerySchema.parse(request.query);
  const result = await loansService.listLoans(userId, query);
  return reply.send(result);
};

export const create = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const data = createLoanSchema.parse(request.body);
  const result = await loansService.createLoan(userId, data, getRequestMetadata(request));
  return reply.code(201).send(result);
};

export const getOne = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = loanParamsSchema.parse(request.params);
  const result = await loansService.getLoan(userId, id);
  return reply.send(result);
};

export const getSchedule = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = loanParamsSchema.parse(request.params);
  const result = await loansService.getLoanSchedule(userId, id);
  return reply.send(result);
};

export const update = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = loanParamsSchema.parse(request.params);
  const data = updateLoanSchema.parse(request.body);
  const result = await loansService.updateLoan(userId, id, data, getRequestMetadata(request));
  return reply.send(result);
};

export const recordPayment = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = loanParamsSchema.parse(request.params);
  const data = recordLoanPaymentSchema.parse(request.body);
  const result = await loansService.recordLoanPayment(userId, id, data, getRequestMetadata(request));
  return reply.code(201).send(result);
};

export const remove = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = loanParamsSchema.parse(request.params);
  await loansService.deleteLoan(userId, id, getRequestMetadata(request));
  return reply.send({ message: 'Loan deleted' });
};
