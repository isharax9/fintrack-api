import { FdCompoundingFrequency, FdStatus, LoanStatus, LoanType, SmsAuditStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn() },
    category: { findMany: vi.fn() },
    tag: { findMany: vi.fn() },
    account: { findMany: vi.fn() },
    transaction: { findMany: vi.fn(), groupBy: vi.fn() },
    budgetGoal: { findMany: vi.fn() },
    loan: { findMany: vi.fn() },
    fixedDeposit: { findMany: vi.fn() },
    smsAuditItem: { groupBy: vi.fn() },
  },
}));

vi.mock('../../config/db', () => ({ prisma: mocks.prisma }));

describe('sync service bootstrap', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches all dashboard bootstrap data in parallel and computes summaries cleanly', async () => {
    const { getBootstrapSync } = await import('./sync.service');
    const now = new Date('2026-12-29T10:00:00.000Z');

    mocks.prisma.user.findUnique.mockResolvedValue({
      id: 'user_1',
      name: 'Ishara',
      email: 'ishara@example.com',
      currency: 'LKR',
      paydayDay: 25,
      paydayAmount: 250000,
      householdEnabled: false,
      householdName: null,
      createdAt: now,
      updatedAt: now,
    });
    mocks.prisma.category.findMany.mockResolvedValue([
      { id: 'cat_food', userId: 'user_1', name: 'Food', color: '#10b981', icon: 'utensils', isDefault: true },
    ]);
    mocks.prisma.tag.findMany.mockResolvedValue([
      { id: 'tag_1', userId: 'user_1', name: 'Work' },
    ]);
    mocks.prisma.account.findMany.mockResolvedValue([
      { id: 'acc_1', userId: 'user_1', name: 'ComBank', type: 'BANK', balance: 150000, brandKey: 'combank', createdAt: now, updatedAt: now },
    ]);
    mocks.prisma.transaction.findMany.mockResolvedValue([
      {
        id: 'tx_1',
        userId: 'user_1',
        categoryId: 'cat_food',
        accountId: 'acc_1',
        title: 'Keells',
        amount: 4500,
        type: 'EXPENSE',
        date: now,
        notes: null,
        brandKey: 'keells',
        createdAt: now,
        updatedAt: now,
        account: { id: 'acc_1', userId: 'user_1', name: 'ComBank', type: 'BANK', balance: 150000, brandKey: 'combank', createdAt: now, updatedAt: now },
        category: { id: 'cat_food', userId: 'user_1', name: 'Food', color: '#10b981', icon: 'utensils', isDefault: true },
        tags: [],
      },
    ]);
    mocks.prisma.budgetGoal.findMany.mockResolvedValue([
      {
        id: 'bg_1',
        userId: 'user_1',
        categoryId: 'cat_food',
        limitAmount: 25000,
        month: 12,
        year: 2026,
        createdAt: now,
        category: { id: 'cat_food', userId: 'user_1', name: 'Food', color: '#10b981', icon: 'utensils', isDefault: true },
      },
    ]);
    mocks.prisma.transaction.groupBy.mockResolvedValue([
      { categoryId: 'cat_food', _sum: { amount: 4500 } },
    ]);
    mocks.prisma.loan.findMany.mockResolvedValue([
      {
        id: 'loan_1',
        userId: 'user_1',
        accountId: 'acc_1',
        name: 'Car Loan',
        counterparty: 'HNB',
        type: LoanType.BORROWED,
        principalAmount: 1000000,
        outstandingBalance: 600000,
        interestRateAnnual: 12,
        interestType: 'REDUCING',
        tenureMonths: 36,
        emiAmount: 33214.31,
        startDate: new Date('2025-01-01T00:00:00.000Z'),
        nextDueDate: new Date('2027-01-05T00:00:00.000Z'),
        status: LoanStatus.ACTIVE,
        notes: null,
        brandKey: 'hnb',
        createdAt: now,
        updatedAt: now,
        account: null,
        _count: { payments: 12 },
      },
    ]);
    mocks.prisma.fixedDeposit.findMany.mockResolvedValue([
      {
        id: 'fd_1',
        userId: 'user_1',
        accountId: 'acc_1',
        institution: 'Sampath Bank',
        certificateNumber: 'FD-100',
        principalAmount: 500000,
        interestRateAnnual: 10,
        compoundingFrequency: FdCompoundingFrequency.MATURITY,
        tenureMonths: 12,
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        maturityDate: new Date('2027-01-01T00:00:00.000Z'),
        expectedMaturityAmount: 550000,
        actualPayoutAmount: null,
        penaltyRate: null,
        autoRenew: false,
        status: FdStatus.ACTIVE,
        closedAt: null,
        notes: null,
        brandKey: 'sampath',
        createdAt: now,
        updatedAt: now,
        account: null,
      },
    ]);
    mocks.prisma.smsAuditItem.groupBy.mockResolvedValue([
      { status: SmsAuditStatus.PENDING, _count: { _all: 5 } },
      { status: SmsAuditStatus.APPROVED, _count: { _all: 8 } },
    ]);

    const result = await getBootstrapSync('user_1', {
      month: 12,
      year: 2026,
      transactionLimit: 50,
    });

    expect(result.user.id).toBe('user_1');
    expect(result.categories).toHaveLength(1);
    expect(result.tags).toHaveLength(1);
    expect(result.accounts).toHaveLength(1);
    expect(result.transactions).toHaveLength(1);
    expect(mocks.prisma.transaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 50 }),
    );
    expect(result.budgetGoals[0].spent).toBe(4500);
    expect(result.loans.summary).toMatchObject({
      totalBorrowedOutstanding: 600000,
      totalLentOutstanding: 0,
      activeCount: 1,
      nextDuePayment: expect.objectContaining({ loanId: 'loan_1' }),
    });
    expect(result.fixedDeposits.data[0]).toHaveProperty('accruedValueToday');
    expect(result.fixedDeposits.summary).toMatchObject({
      totalPrincipalActive: 500000,
      totalExpectedMaturityActive: 550000,
      activeCount: 1,
    });
    expect(result.smsAuditCounts).toEqual({
      pending: 5,
      approved: 8,
      edited: 0,
      rejected: 0,
      total: 13,
    });
    expect(typeof result.serverTime).toBe('string');
  });

  it('throws 404 when the user does not exist', async () => {
    const { getBootstrapSync } = await import('./sync.service');

    mocks.prisma.user.findUnique.mockResolvedValue(null);
    mocks.prisma.category.findMany.mockResolvedValue([]);
    mocks.prisma.tag.findMany.mockResolvedValue([]);
    mocks.prisma.account.findMany.mockResolvedValue([]);
    mocks.prisma.transaction.findMany.mockResolvedValue([]);
    mocks.prisma.budgetGoal.findMany.mockResolvedValue([]);
    mocks.prisma.transaction.groupBy.mockResolvedValue([]);
    mocks.prisma.loan.findMany.mockResolvedValue([]);
    mocks.prisma.fixedDeposit.findMany.mockResolvedValue([]);
    mocks.prisma.smsAuditItem.groupBy.mockResolvedValue([]);

    await expect(
      getBootstrapSync('missing_user', { transactionLimit: 100 }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });
  });
});
