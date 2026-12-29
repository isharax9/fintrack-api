import Fastify from 'fastify';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authenticate } from '../../middleware/authenticate';
import { errorHandler } from '../../utils/errors';
import syncRoutes from './sync.routes';

const mocks = vi.hoisted(() => ({
  verifyAccessToken: vi.fn(),
  getBootstrapSync: vi.fn(),
}));

vi.mock('../../utils/jwt', () => ({
  verifyAccessToken: mocks.verifyAccessToken,
}));

vi.mock('./sync.service', () => ({
  getBootstrapSync: mocks.getBootstrapSync,
}));

const buildTestApp = async () => {
  const app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  app.decorate('authenticate', authenticate);
  app.register(syncRoutes, { prefix: '/api/sync' });
  await app.ready();
  return app;
};

describe('sync routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyAccessToken.mockReturnValue({ userId: 'user_1', sessionId: 'session_1', purpose: 'access' });
  });

  it('returns 200 with serialized bootstrap payload on GET /api/sync/bootstrap', async () => {
    const app = await buildTestApp();
    const now = new Date('2026-12-29T10:00:00.000Z');
    const cat = {
      id: 'cat_1',
      userId: 'user_1',
      name: 'Food',
      color: '#10b981',
      icon: 'utensils',
      isDefault: true,
    };

    mocks.getBootstrapSync.mockResolvedValue({
      user: {
        id: 'user_1',
        name: 'Ishara',
        email: 'ishara@example.com',
        currency: 'LKR',
        paydayDay: 25,
        paydayAmount: new Prisma.Decimal(250000),
        householdEnabled: false,
        householdName: null,
        createdAt: now,
        updatedAt: now,
      },
      categories: [cat],
      tags: [{ id: 'tag_1', userId: 'user_1', name: 'Groceries' }],
      accounts: [
        {
          id: 'acc_1',
          userId: 'user_1',
          name: 'ComBank',
          type: 'BANK',
          balance: new Prisma.Decimal(125000),
          brandKey: 'combank',
          createdAt: now,
          updatedAt: now,
        },
      ],
      transactions: [
        {
          id: 'tx_1',
          userId: 'user_1',
          categoryId: 'cat_1',
          accountId: 'acc_1',
          title: 'Keells',
          amount: new Prisma.Decimal(4500),
          type: 'EXPENSE',
          date: now,
          notes: null,
          brandKey: 'keells',
          createdAt: now,
          updatedAt: now,
          account: null,
          category: cat,
          tags: [],
        },
      ],
      budgetGoals: [
        {
          id: 'bg_1',
          userId: 'user_1',
          categoryId: 'cat_1',
          limitAmount: new Prisma.Decimal(30000),
          spent: 4500,
          month: 12,
          year: 2026,
          createdAt: now,
          category: cat,
        },
      ],
      loans: {
        data: [],
        summary: {
          totalBorrowedOutstanding: 0,
          totalLentOutstanding: 0,
          activeCount: 0,
          nextDuePayment: null,
        },
      },
      fixedDeposits: {
        data: [],
        summary: {
          totalPrincipalActive: 0,
          totalExpectedMaturityActive: 0,
          totalAccruedValue: 0,
          activeCount: 0,
          maturingSoonCount: 0,
        },
      },
      smsAuditCounts: {
        pending: 2,
        approved: 5,
        edited: 1,
        rejected: 0,
        total: 8,
      },
      serverTime: now.toISOString(),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/sync/bootstrap?month=12&year=2026&transactionLimit=75',
      headers: { authorization: 'Bearer valid-token' },
    });

    expect(res.statusCode).toBe(200);
    expect(mocks.getBootstrapSync).toHaveBeenCalledWith('user_1', {
      month: 12,
      year: 2026,
      transactionLimit: 75,
    });
    expect(res.json()).toMatchObject({
      user: { id: 'user_1', paydayAmount: 250000 },
      accounts: [{ id: 'acc_1', balance: 125000, brandKey: 'combank' }],
      transactions: [{ id: 'tx_1', amount: 4500, brandKey: 'keells' }],
      budgetGoals: [{ id: 'bg_1', limitAmount: 30000, spent: 4500 }],
      smsAuditCounts: { pending: 2, total: 8 },
      serverTime: now.toISOString(),
    });

    await app.close();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const app = await buildTestApp();
    const res = await app.inject({
      method: 'GET',
      url: '/api/sync/bootstrap',
    });

    expect(res.statusCode).toBe(401);
    expect(mocks.getBootstrapSync).not.toHaveBeenCalled();
    await app.close();
  });
});
