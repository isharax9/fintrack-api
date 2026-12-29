import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    category: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    budgetGoal: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
    envelopeTransfer: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
    transaction: {
      groupBy: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  createAuditLog: vi.fn(),
}));

vi.mock('../../config/db', () => ({ prisma: mocks.prisma }));
vi.mock('../audit/audit.service', () => ({ createAuditLog: mocks.createAuditLog }));
vi.mock('../notifications/notifications.service', () => ({ createNotification: vi.fn() }));

describe('Goodbudget Envelopes system', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calculates envelope balances, remaining cash, and statuses', async () => {
    const { getEnvelopes } = await import('./budgetGoals.service');

    mocks.prisma.category.findMany.mockResolvedValue([
      { id: 'cat_groceries', name: 'Groceries', color: '#10b981', icon: 'shopping-cart' },
      { id: 'cat_dining', name: 'Dining Out', color: '#f59e0b', icon: 'utensils' },
    ]);
    mocks.prisma.budgetGoal.findMany.mockResolvedValue([
      { id: 'bg_1', categoryId: 'cat_groceries', limitAmount: 40000, month: 10, year: 2026 },
      { id: 'bg_2', categoryId: 'cat_dining', limitAmount: 15000, month: 10, year: 2026 },
    ]);
    mocks.prisma.transaction.groupBy.mockResolvedValue([
      { categoryId: 'cat_groceries', _sum: { amount: 25000 } }, // 15,000 left
      { categoryId: 'cat_dining', _sum: { amount: 18000 } },    // overspent by 3,000
    ]);
    mocks.prisma.envelopeTransfer.findMany.mockResolvedValue([]);

    const result = await getEnvelopes('user_1', { month: 10, year: 2026 });

    expect(result.totalBudgeted).toBe(55000);
    expect(result.totalSpent).toBe(43000);
    expect(result.envelopes).toHaveLength(2);

    const groceries = result.envelopes.find((e) => e.categoryId === 'cat_groceries')!;
    expect(groceries.limit).toBe(40000);
    expect(groceries.spent).toBe(25000);
    expect(groceries.remaining).toBe(15000);
    expect(groceries.status).toBe('healthy');

    const dining = result.envelopes.find((e) => e.categoryId === 'cat_dining')!;
    expect(dining.remaining).toBe(-3000);
    expect(dining.status).toBe('overspent');
  });

  it('executes an envelope transfer between two categories atomically', async () => {
    const { transferEnvelopeFunds } = await import('./budgetGoals.service');

    mocks.prisma.category.findFirst
      .mockResolvedValueOnce({ id: 'cat_groceries', name: 'Groceries' })
      .mockResolvedValueOnce({ id: 'cat_dining', name: 'Dining Out' });

    mocks.prisma.$transaction.mockImplementation(async (callback) => {
      const tx = {
        budgetGoal: {
          findFirst: vi.fn()
            .mockResolvedValueOnce({ id: 'bg_1', limitAmount: 40000 })
            .mockResolvedValueOnce({ id: 'bg_2', limitAmount: 15000 }),
          update: vi.fn()
            .mockResolvedValueOnce({ id: 'bg_1', limitAmount: 35000 })
            .mockResolvedValueOnce({ id: 'bg_2', limitAmount: 20000 }),
        },
        envelopeTransfer: {
          create: vi.fn().mockResolvedValue({ id: 'et_1', amount: 5000 }),
        },
      };
      return callback(tx);
    });

    const result = await transferEnvelopeFunds(
      'user_1',
      {
        fromCategoryId: 'cat_groceries',
        toCategoryId: 'cat_dining',
        amount: 5000,
        month: 10,
        year: 2026,
        note: 'Cover weekend dinner',
      },
      { ipAddress: '127.0.0.1', userAgent: 'test' },
    );

    expect(result.transfer.amount).toBe(5000);
    expect(result.fromEnvelope.limitAmount).toBe(35000);
    expect(result.toEnvelope.limitAmount).toBe(20000);
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ENVELOPE_TRANSFER_EXECUTED' }),
      expect.anything(),
    );
  });

  it('rejects fillEnvelopes when any categoryId does not belong to the authenticated user (IDOR protection)', async () => {
    const { fillEnvelopes } = await import('./budgetGoals.service');

    // Only 1 of 2 requested categories belongs to user_1
    mocks.prisma.category.findMany.mockResolvedValue([{ id: 'cat_own' }]);

    await expect(
      fillEnvelopes(
        'user_1',
        {
          month: 10,
          year: 2026,
          mode: 'set',
          fills: [
            { categoryId: 'cat_own', amount: 10000 },
            { categoryId: 'cat_victim_other_tenant', amount: 5000 },
          ],
        },
        { requestId: 'req_idor' },
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'BAD_REQUEST',
    });

    expect(mocks.prisma.category.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['cat_own', 'cat_victim_other_tenant'] }, userId: 'user_1' },
      select: { id: true },
    });
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('fills envelopes in bulk for owned categories using a single findMany instead of N+1 queries', async () => {
    const { fillEnvelopes } = await import('./budgetGoals.service');

    mocks.prisma.category.findMany.mockResolvedValue([
      { id: 'cat_groceries' },
      { id: 'cat_dining' },
    ]);

    const tx = {
      budgetGoal: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'bg_1', categoryId: 'cat_groceries', limitAmount: 20000 },
        ]),
        update: vi.fn().mockResolvedValue({
          id: 'bg_1',
          categoryId: 'cat_groceries',
          limitAmount: 30000,
          category: { id: 'cat_groceries', name: 'Groceries' },
        }),
        create: vi.fn().mockResolvedValue({
          id: 'bg_2',
          categoryId: 'cat_dining',
          limitAmount: 12000,
          category: { id: 'cat_dining', name: 'Dining' },
        }),
      },
    };
    mocks.prisma.$transaction.mockImplementation(async (cb) => cb(tx));

    const results = await fillEnvelopes(
      'user_1',
      {
        month: 10,
        year: 2026,
        mode: 'add',
        fills: [
          { categoryId: 'cat_groceries', amount: 10000 },
          { categoryId: 'cat_dining', amount: 12000 },
        ],
      },
      { requestId: 'req_fill' },
    );

    expect(tx.budgetGoal.findMany).toHaveBeenCalledTimes(1);
    expect(tx.budgetGoal.update).toHaveBeenCalledWith({
      where: { id: 'bg_1' },
      data: { limitAmount: 30000 },
      include: { category: true },
    });
    expect(tx.budgetGoal.create).toHaveBeenCalledWith({
      data: {
        userId: 'user_1',
        categoryId: 'cat_dining',
        month: 10,
        year: 2026,
        limitAmount: 12000,
      },
      include: { category: true },
    });
    expect(results).toHaveLength(2);
  });
});
