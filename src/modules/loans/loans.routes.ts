import { FastifyInstance } from 'fastify';
import {
  bearerAuth,
  createLoanBody,
  errorResponse,
  idParam,
  loanListResponse,
  loanPaymentResultResponse,
  loanQuery,
  loanResponse,
  loanScheduleResponse,
  messageResponse,
  recordLoanPaymentBody,
  updateLoanBody,
} from '../../utils/openapi';
import * as loansController from './loans.controller';

export default async function loansRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.get('/', {
    schema: {
      tags: ['Loans'],
      summary: 'List loans and portfolio summary',
      security: bearerAuth,
      querystring: loanQuery,
      response: { 200: loanListResponse, 400: errorResponse, 401: errorResponse },
    },
    handler: loansController.list,
  });

  fastify.post('/', {
    schema: {
      tags: ['Loans'],
      summary: 'Create a loan',
      security: bearerAuth,
      body: createLoanBody,
      response: { 201: loanResponse, 400: errorResponse, 401: errorResponse },
    },
    handler: loansController.create,
  });

  fastify.get('/:id', {
    schema: {
      tags: ['Loans'],
      summary: 'Get loan details and payment history',
      security: bearerAuth,
      params: idParam,
      response: { 200: loanResponse, 401: errorResponse, 404: errorResponse },
    },
    handler: loansController.getOne,
  });

  fastify.get('/:id/schedule', {
    schema: {
      tags: ['Loans'],
      summary: 'Get loan amortization schedule',
      security: bearerAuth,
      params: idParam,
      response: { 200: loanScheduleResponse, 401: errorResponse, 404: errorResponse },
    },
    handler: loansController.getSchedule,
  });

  fastify.put('/:id', {
    schema: {
      tags: ['Loans'],
      summary: 'Update editable loan metadata',
      security: bearerAuth,
      params: idParam,
      body: updateLoanBody,
      response: { 200: loanResponse, 400: errorResponse, 401: errorResponse, 404: errorResponse },
    },
    handler: loansController.update,
  });

  fastify.post('/:id/payments', {
    schema: {
      tags: ['Loans'],
      summary: 'Record a loan payment',
      security: bearerAuth,
      params: idParam,
      body: recordLoanPaymentBody,
      response: {
        201: loanPaymentResultResponse,
        400: errorResponse,
        401: errorResponse,
        404: errorResponse,
        409: errorResponse,
      },
    },
    handler: loansController.recordPayment,
  });

  fastify.delete('/:id', {
    schema: {
      tags: ['Loans'],
      summary: 'Delete a loan',
      security: bearerAuth,
      params: idParam,
      response: { 200: messageResponse, 401: errorResponse, 404: errorResponse },
    },
    handler: loansController.remove,
  });
}
