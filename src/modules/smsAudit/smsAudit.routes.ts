import { FastifyInstance } from 'fastify';
import {
  approveSmsAuditBody,
  bearerAuth,
  errorResponse,
  idParam,
  ingestSmsBatchBody,
  ingestSmsBatchResponse,
  ingestSmsBody,
  ingestSmsResponse,
  messageResponse,
  rejectSmsAuditBody,
  smsAuditApproveResponse,
  smsAuditCountsResponse,
  smsAuditItemResponse,
  smsAuditListResponse,
  smsAuditQuery,
  smsAuditRejectResponse,
  updateSmsAuditBody,
} from '../../utils/openapi';
import * as smsAuditController from './smsAudit.controller';

export default async function smsAuditRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.post('/ingest', {
    schema: {
      tags: ['SMS Audit'],
      summary: 'Ingest and parse a bank/transaction SMS into the audit queue',
      security: bearerAuth,
      body: ingestSmsBody,
      response: { 200: ingestSmsResponse, 201: ingestSmsResponse, 400: errorResponse, 401: errorResponse },
    },
    handler: smsAuditController.ingest,
  });

  fastify.post('/ingest-batch', {
    schema: {
      tags: ['SMS Audit'],
      summary: 'Ingest a batch of up to 25 SMS messages into the audit queue',
      security: bearerAuth,
      body: ingestSmsBatchBody,
      response: { 200: ingestSmsBatchResponse, 400: errorResponse, 401: errorResponse },
    },
    handler: smsAuditController.ingestBatch,
  });

  fastify.get('/', {
    schema: {
      tags: ['SMS Audit'],
      summary: 'List SMS audit queue items and status counts',
      security: bearerAuth,
      querystring: smsAuditQuery,
      response: { 200: smsAuditListResponse, 400: errorResponse, 401: errorResponse },
    },
    handler: smsAuditController.list,
  });

  fastify.get('/counts', {
    schema: {
      tags: ['SMS Audit'],
      summary: 'Get lightweight SMS audit status counts without fetching items',
      security: bearerAuth,
      response: { 200: smsAuditCountsResponse, 401: errorResponse },
    },
    handler: smsAuditController.counts,
  });

  fastify.get('/:id', {
    schema: {
      tags: ['SMS Audit'],
      summary: 'Get a single SMS audit queue item',
      security: bearerAuth,
      params: idParam,
      response: { 200: smsAuditItemResponse, 401: errorResponse, 404: errorResponse },
    },
    handler: smsAuditController.getOne,
  });

  fastify.put('/:id', {
    schema: {
      tags: ['SMS Audit'],
      summary: 'Edit a pending SMS audit item before approval',
      security: bearerAuth,
      params: idParam,
      body: updateSmsAuditBody,
      response: {
        200: smsAuditItemResponse,
        400: errorResponse,
        401: errorResponse,
        404: errorResponse,
        409: errorResponse,
      },
    },
    handler: smsAuditController.update,
  });

  fastify.post('/:id/approve', {
    schema: {
      tags: ['SMS Audit'],
      summary: 'Approve (and optionally edit) a pending SMS audit item to post a Transaction',
      security: bearerAuth,
      params: idParam,
      body: approveSmsAuditBody,
      response: {
        200: smsAuditApproveResponse,
        400: errorResponse,
        401: errorResponse,
        404: errorResponse,
        409: errorResponse,
      },
    },
    handler: smsAuditController.approve,
  });

  fastify.post('/:id/reject', {
    schema: {
      tags: ['SMS Audit'],
      summary: 'Reject a pending SMS audit item',
      security: bearerAuth,
      params: idParam,
      body: rejectSmsAuditBody,
      response: {
        200: smsAuditRejectResponse,
        400: errorResponse,
        401: errorResponse,
        404: errorResponse,
        409: errorResponse,
      },
    },
    handler: smsAuditController.reject,
  });

  fastify.delete('/:id', {
    schema: {
      tags: ['SMS Audit'],
      summary: 'Delete an SMS audit item without deleting any posted ledger transaction',
      security: bearerAuth,
      params: idParam,
      response: { 200: messageResponse, 401: errorResponse, 404: errorResponse },
    },
    handler: smsAuditController.remove,
  });
}
