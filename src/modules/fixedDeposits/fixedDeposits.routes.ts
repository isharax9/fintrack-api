import { FastifyInstance } from 'fastify';
import {
  bearerAuth,
  createFixedDepositBody,
  errorResponse,
  fixedDepositListResponse,
  fixedDepositQuery,
  fixedDepositResponse,
  fixedDepositWithdrawResultResponse,
  idParam,
  messageResponse,
  updateFixedDepositBody,
  withdrawFixedDepositBody,
} from '../../utils/openapi';
import * as fixedDepositsController from './fixedDeposits.controller';

export default async function fixedDepositsRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.get('/', {
    schema: {
      tags: ['Fixed Deposits'],
      summary: 'List fixed deposits and portfolio summary',
      security: bearerAuth,
      querystring: fixedDepositQuery,
      response: { 200: fixedDepositListResponse, 400: errorResponse, 401: errorResponse },
    },
    handler: fixedDepositsController.list,
  });

  fastify.post('/', {
    schema: {
      tags: ['Fixed Deposits'],
      summary: 'Create a fixed deposit',
      security: bearerAuth,
      body: createFixedDepositBody,
      response: { 201: fixedDepositResponse, 400: errorResponse, 401: errorResponse },
    },
    handler: fixedDepositsController.create,
  });

  fastify.get('/:id', {
    schema: {
      tags: ['Fixed Deposits'],
      summary: 'Get fixed deposit details with accrued value metrics',
      security: bearerAuth,
      params: idParam,
      response: { 200: fixedDepositResponse, 401: errorResponse, 404: errorResponse },
    },
    handler: fixedDepositsController.getOne,
  });

  fastify.put('/:id', {
    schema: {
      tags: ['Fixed Deposits'],
      summary: 'Update fixed deposit metadata or active terms',
      security: bearerAuth,
      params: idParam,
      body: updateFixedDepositBody,
      response: {
        200: fixedDepositResponse,
        400: errorResponse,
        401: errorResponse,
        404: errorResponse,
        409: errorResponse,
      },
    },
    handler: fixedDepositsController.update,
  });

  fastify.post('/:id/withdraw', {
    schema: {
      tags: ['Fixed Deposits'],
      summary: 'Withdraw or close a fixed deposit',
      security: bearerAuth,
      params: idParam,
      body: withdrawFixedDepositBody,
      response: {
        200: fixedDepositWithdrawResultResponse,
        400: errorResponse,
        401: errorResponse,
        404: errorResponse,
        409: errorResponse,
      },
    },
    handler: fixedDepositsController.withdraw,
  });

  fastify.delete('/:id', {
    schema: {
      tags: ['Fixed Deposits'],
      summary: 'Delete a fixed deposit',
      security: bearerAuth,
      params: idParam,
      response: { 200: messageResponse, 401: errorResponse, 404: errorResponse },
    },
    handler: fixedDepositsController.remove,
  });
}
