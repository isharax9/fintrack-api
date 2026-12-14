import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticate } from '../../middleware/authenticate';
import { conflict, errorHandler } from '../../utils/errors';
import smsAuditRoutes from './smsAudit.routes';

const mocks = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
  ingestSms: vi.fn(),
  ingestSmsBatch: vi.fn(),
  listSmsAuditItems: vi.fn(),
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
});
