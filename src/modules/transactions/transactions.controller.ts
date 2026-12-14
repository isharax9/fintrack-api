import { FastifyReply, FastifyRequest } from 'fastify';
import { badRequest } from '../../utils/errors';
import { getAuthContext, getRequestMetadata } from '../../utils/requestContext';
import {
  createTransactionSchema,
  transactionParamsSchema,
  transactionQuerySchema,
  updateTransactionSchema,
  smartParseSchema,
  aiCommandSchema,
  scanBillJsonSchema,
} from './transactions.schema';
import * as transactionsService from './transactions.service';

export const smartParse = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { text } = smartParseSchema.parse(request.body);
  const result = await transactionsService.smartParseTransaction(userId, text);
  return reply.send(result);
};

export const aiCommand = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { command } = aiCommandSchema.parse(request.body);
  const result = await transactionsService.executeAiCommand(userId, command, getRequestMetadata(request));
  return reply.send(result);
};

export const scanBill = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);

  if (request.isMultipart()) {
    const file = await request.file({ limits: { fileSize: 10 * 1024 * 1024 } });
    if (!file) {
      throw badRequest('Receipt image file is required');
    }

    const buffer = await file.toBuffer();
    const fields = file.fields as Record<string, { value?: string } | undefined> | undefined;
    const rawText = typeof fields?.rawText?.value === 'string' ? fields.rawText.value : undefined;
    const accountId =
      typeof fields?.accountId?.value === 'string' && fields.accountId.value.trim() !== ''
        ? fields.accountId.value.trim()
        : undefined;

    const result = await transactionsService.parseBillReceipt(userId, {
      imageBuffer: buffer,
      mimeType: file.mimetype,
      rawText,
      accountId,
    });
    return reply.send(result);
  }

  const body = scanBillJsonSchema.parse(request.body);
  let imageBuffer: Buffer | undefined;
  if (body.imageBase64) {
    const stripped = body.imageBase64.replace(/^data:[^;]+;base64,/, '');
    imageBuffer = Buffer.from(stripped, 'base64');
  }

  const result = await transactionsService.parseBillReceipt(userId, {
    imageBuffer,
    mimeType: body.mimeType,
    rawText: body.rawText,
    accountId: body.accountId,
  });
  return reply.send(result);
};


export const list = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const query = transactionQuerySchema.parse(request.query);
  const result = await transactionsService.listTransactions(userId, query);
  return reply.send(result);
};

export const create = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const data = createTransactionSchema.parse(request.body);
  const result = await transactionsService.createTransaction(userId, data, getRequestMetadata(request));
  return reply.code(201).send(result);
};

export const getOne = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = transactionParamsSchema.parse(request.params);
  const result = await transactionsService.getTransaction(userId, id);
  return reply.send(result);
};

export const update = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = transactionParamsSchema.parse(request.params);
  const data = updateTransactionSchema.parse(request.body);
  const result = await transactionsService.updateTransaction(userId, id, data, getRequestMetadata(request));
  return reply.send(result);
};

export const remove = async (request: FastifyRequest, reply: FastifyReply) => {
  const { userId } = getAuthContext(request);
  const { id } = transactionParamsSchema.parse(request.params);
  await transactionsService.deleteTransaction(userId, id, getRequestMetadata(request));
  return reply.send({ message: 'Transaction deleted' });
};
