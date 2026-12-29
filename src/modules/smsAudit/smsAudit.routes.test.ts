import Fastify from 'fastify';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticate } from '../../middleware/authenticate';
import { conflict, errorHandler } from '../../utils/errors';
import smsAuditRoutes from './smsAudit.routes';

const mocks = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
  ingestSms: vi.fn(),
  ingestSmsBatch: vi.fn(),
  listSmsAuditItems: vi.fn(),
  getSmsAuditCounts: vi.fn(),
  getSmsAuditItem: vi.fn(),
  updateSmsAuditItem: vi.fn(),
  approveSmsAuditItem: vi.fn(),
  rejectSmsAuditItem: vi.fn(),
  deleteSmsAuditItem: vi.fn(),
}));

vi.mock('../../utils/jwt', () => ({
  verifyAccessToken: mocks.verifyAccessToken,
}));

vi.mock('./smsAudit.service', () => ({
  ingestSms: mocks.ingestSms,
  ingestSmsBatch: mocks.ingestSmsBatch,
  listSmsAuditItems: mocks.listSmsAuditItems,
  getSmsAuditCounts: mocks.getSmsAuditCounts,
  getSmsAuditItem: mocks.getSmsAuditItem,
  updateSmsAuditItem: mocks.updateSmsAuditItem,
  approveSmsAuditItem: mocks.approveSmsAuditItem,
  rejectSmsAuditItem: mocks.rejectSmsAuditItem,
  deleteSmsAuditItem: mocks.deleteSmsAuditItem,
}));

const validCuid = 'c123456789012345678901234';

const buildTestApp = async () => {
  const app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  app.decorate('authenticate', authenticate);
  app.register(smsAuditRoutes, { prefix: '/api/sms-audit' });
  await app.ready();
  return app;
};

describe('smsAudit routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyAccessToken.mockReturnValue({ userId: 'user_1', sessionId: 'session_1' });
  });

  it('ingests a transactional SMS and returns 201', async () => {
    const app = await buildTestApp();
    const now = new Date().toISOString();
    mocks.ingestSms.mockResolvedValue({
      status: 'QUEUED',
      item: {
        id: validCuid,
        userId: 'user_1',
        sender: 'COMBANK',
        rawMessage: 'Spent LKR 1200 at Keells',
        receivedAt: now,
        dedupeHash: 'abc',
        deviceMessageId: null,
        status: 'PENDING',
        parseSource: 'ALGORITHM',
        confidence: 0.9,
        title: 'Keells',
        amount: 1200,
        type: 'EXPENSE',
        categoryId: validCuid,
        accountId: null,
        transactionDate: now,
        notes: null,
        merchant: 'Keells',
        bankReference: null,
        currency: 'LKR',
        postedTransactionId: null,
        reviewedAt: null,
        rejectionReason: null,
        createdAt: now,
        updatedAt: now,
      },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/sms-audit/ingest',
      headers: { authorization: 'Bearer token' },
      payload: {
        sender: 'COMBANK',
        rawMessage: 'Spent LKR 1200 at Keells',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: 'QUEUED', item: { id: validCuid } });
    await app.close();
  });

  it('returns 200 IGNORED for OTP SMS', async () => {
    const app = await buildTestApp();
    mocks.ingestSms.mockResolvedValue({
      status: 'IGNORED',
      reason: 'OTP or verification SMS',
      item: null,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/sms-audit/ingest',
      headers: { authorization: 'Bearer token' },
      payload: {
        sender: 'COMBANK',
        rawMessage: 'Your OTP is 123456',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'IGNORED', item: null });
    await app.close();
  });

  it('returns 409 on double-approve', async () => {
    const app = await buildTestApp();
    mocks.approveSmsAuditItem.mockRejectedValue(conflict('Already approved'));

    const res = await app.inject({
      method: 'POST',
      url: `/api/sms-audit/${validCuid}/approve`,
      headers: { authorization: 'Bearer token' },
      payload: {},
    });

    expect(res.statusCode).toBe(409);
    await app.close();
  });

  it('serializes 200 approve response with Prisma Decimal/Date and nullable account', async () => {
    const app = await buildTestApp();
    const now = new Date('2026-12-23T10:00:00.000Z');
    const cat = {
      id: validCuid,
      userId: 'user_1',
      name: 'Food',
      color: '#059669',
      icon: 'utensils',
      isDefault: true,
    };
    const txId = 'c223456789012345678901234';
    mocks.approveSmsAuditItem.mockResolvedValue({
      item: {
        id: validCuid,
        userId: 'user_1',
        sender: 'BOC',
        rawMessage: 'Spent LKR 2450 at Keells',
        receivedAt: now,
        dedupeHash: 'hash_1',
        deviceMessageId: null,
        status: 'APPROVED',
        parseSource: 'ALGORITHM',
        confidence: new Prisma.Decimal(0.95),
        title: 'Keells',
        amount: new Prisma.Decimal(2450),
        type: 'EXPENSE',
        categoryId: validCuid,
        accountId: null,
        transactionDate: now,
        notes: 'Ref: 123',
        merchant: 'Keells',
        bankReference: '123',
        currency: 'LKR',
        postedTransactionId: txId,
        reviewedAt: now,
        rejectionReason: null,
        createdAt: now,
        updatedAt: now,
        category: cat,
        account: null,
        postedTransaction: {
          id: txId,
          userId: 'user_1',
          categoryId: validCuid,
          accountId: null,
          title: 'Keells',
          amount: new Prisma.Decimal(2450),
          type: 'EXPENSE',
          date: now,
          notes: 'Ref: 123',
          createdAt: now,
          updatedAt: now,
        },
      },
      transaction: {
        id: txId,
        userId: 'user_1',
        categoryId: validCuid,
        accountId: null,
        title: 'Keells',
        amount: new Prisma.Decimal(2450),
        type: 'EXPENSE',
        date: now,
        notes: 'Ref: 123',
        createdAt: now,
        updatedAt: now,
        account: null,
        category: cat,
        tags: [],
      },
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/sms-audit/${validCuid}/approve`,
      headers: { authorization: 'Bearer token' },
      payload: { categoryId: validCuid, accountId: null },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      item: { id: validCuid, status: 'APPROVED', amount: 2450, confidence: 0.95, account: null },
      transaction: { id: txId, amount: 2450, account: null },
    });
    await app.close();
  });

  it('returns lightweight status counts on GET /api/sms-audit/counts', async () => {
    const app = await buildTestApp();
    mocks.getSmsAuditCounts.mockResolvedValue({
      pending: 3,
      approved: 10,
      edited: 2,
      rejected: 1,
      total: 16,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/sms-audit/counts',
      headers: { authorization: 'Bearer token' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      pending: 3,
      approved: 10,
      edited: 2,
      rejected: 1,
      total: 16,
    });
    expect(mocks.getSmsAuditItem).not.toHaveBeenCalled();
    await app.close();
  });
});
