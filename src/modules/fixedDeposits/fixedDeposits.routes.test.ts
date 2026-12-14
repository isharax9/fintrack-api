import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticate } from '../../middleware/authenticate';
import { conflict, errorHandler } from '../../utils/errors';
import fixedDepositsRoutes from './fixedDeposits.routes';

const mocks = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
  listFixedDeposits: vi.fn(),
  createFixedDeposit: vi.fn(),
  getFixedDeposit: vi.fn(),
  updateFixedDeposit: vi.fn(),
  withdrawFixedDeposit: vi.fn(),
  deleteFixedDeposit: vi.fn(),
}));

vi.mock('../../utils/jwt', () => ({
  verifyAccessToken: mocks.verifyAccessToken,
}));

vi.mock('./fixedDeposits.service', () => ({
  listFixedDeposits: mocks.listFixedDeposits,
  createFixedDeposit: mocks.createFixedDeposit,
  getFixedDeposit: mocks.getFixedDeposit,
  updateFixedDeposit: mocks.updateFixedDeposit,
  withdrawFixedDeposit: mocks.withdrawFixedDeposit,
  deleteFixedDeposit: mocks.deleteFixedDeposit,
}));

const validCuid = 'c123456789012345678901234';

const buildTestApp = async () => {
  const app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  app.decorate('authenticate', authenticate);
  app.register(fixedDepositsRoutes, { prefix: '/api/fixed-deposits' });
  await app.ready();
  return app;
};

describe('fixedDeposits routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyAccessToken.mockReturnValue({ userId: 'user_1', sessionId: 'session_1' });
  });

  it('rejects immutable principalAmount or accountId mutation on PUT with 400', async () => {
    const app = await buildTestApp();

    const res = await app.inject({
      method: 'PUT',
      url: `/api/fixed-deposits/${validCuid}`,
      headers: { authorization: 'Bearer token' },
      payload: {
        principalAmount: 999999,
      },
    });

    expect(res.statusCode).toBe(400);
    expect(mocks.updateFixedDeposit).not.toHaveBeenCalled();
    await app.close();
  });

  it('creates an FD and returns 201', async () => {
    const app = await buildTestApp();
    const now = new Date().toISOString();
    mocks.createFixedDeposit.mockResolvedValue({
      id: validCuid,
      userId: 'user_1',
      accountId: null,
      institution: 'HNB',
      certificateNumber: 'FD-001',
      principalAmount: 250000,
      interestRateAnnual: 10.5,
      compoundingFrequency: 'QUARTERLY',
      tenureMonths: 12,
      startDate: now,
      maturityDate: now,
      expectedMaturityAmount: 277308.45,
      actualPayoutAmount: null,
      penaltyRate: null,
      autoRenew: false,
      status: 'ACTIVE',
      closedAt: null,
      notes: null,
      createdAt: now,
      updatedAt: now,
      account: null,
      daysRemaining: 365,
      elapsedDays: 0,
      accruedValueToday: 250000,
      accruedInterestToday: 0,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/fixed-deposits',
      headers: { authorization: 'Bearer token' },
      payload: {
        institution: 'HNB',
        principalAmount: 250000,
        interestRateAnnual: 10.5,
        tenureMonths: 12,
        startDate: '2026-06-01',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ id: validCuid, institution: 'HNB' });
    await app.close();
  });

  it('returns 409 on withdraw of closed FD', async () => {
    const app = await buildTestApp();
    mocks.withdrawFixedDeposit.mockRejectedValue(conflict('Already closed'));

    const res = await app.inject({
      method: 'POST',
      url: `/api/fixed-deposits/${validCuid}/withdraw`,
      headers: { authorization: 'Bearer token' },
      payload: {},
    });

    expect(res.statusCode).toBe(409);
    await app.close();
  });
});
