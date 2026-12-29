import { FdCompoundingFrequency, FdStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    fixedDeposit: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    account: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    category: {
      findUnique: vi.fn(),
    },
    transaction: {
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  createAuditLog: vi.fn(),
}));

vi.mock('../../config/db', () => ({ prisma: mocks.prisma }));
vi.mock('../audit/audit.service', () => ({ createAuditLog: mocks.createAuditLog }));

describe('fixedDeposits service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockImplementation(async (cb) => cb(mocks.prisma));
    mocks.prisma.fixedDeposit.updateMany.mockResolvedValue({ count: 0 });
  });

  it('creates an FD with deductFromAccount atomically creating EXPENSE transaction and decrementing balance', async () => {
    const fdService = await import('./fixedDeposits.service');

    mocks.prisma.account.findUnique.mockResolvedValue({ id: 'acc_1', userId: 'user_1' });
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'cat_1', userId: 'user_1' });
    mocks.prisma.fixedDeposit.create.mockImplementation(async ({ data }) => ({
      id: 'fd_1',
      ...data,
      account: null,
    }));

    const created = await fdService.createFixedDeposit(
      'user_1',
      {
        institution: 'Commercial Bank',
        principalAmount: 500000,
        interestRateAnnual: 11.5,
        compoundingFrequency: FdCompoundingFrequency.QUARTERLY,
        tenureMonths: 12,
        startDate: '2026-06-01T00:00:00.000Z',
        accountId: 'acc_1',
        categoryId: 'cat_1',
        deductFromAccount: true,
        autoRenew: false,
      },
      { requestId: 'req_1' },
    );

    expect(created.id).toBe('fd_1');
    expect(Number(created.expectedMaturityAmount)).toBe(560027.56);
    expect(mocks.prisma.transaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'EXPENSE',
          amount: 500000,
          accountId: 'acc_1',
        }),
      }),
    );
    expect(mocks.prisma.account.update).toHaveBeenCalledWith({
      where: { id: 'acc_1' },
      data: { balance: { increment: -500000 } },
    });
  });

  it('auto-transitions ACTIVE FD past maturityDate to MATURED on read', async () => {
    const fdService = await import('./fixedDeposits.service');

    const pastStart = new Date('2024-01-01T00:00:00.000Z');
    const pastMaturity = new Date('2025-01-01T00:00:00.000Z');
    mocks.prisma.fixedDeposit.findUnique.mockResolvedValue({
      id: 'fd_matured',
      userId: 'user_1',
      institution: 'HNB',
      principalAmount: 100000,
      interestRateAnnual: 10,
      compoundingFrequency: FdCompoundingFrequency.MATURITY,
      tenureMonths: 12,
      startDate: pastStart,
      maturityDate: pastMaturity,
      expectedMaturityAmount: 110000,
      status: FdStatus.ACTIVE,
      account: null,
    });
    mocks.prisma.fixedDeposit.update.mockResolvedValue({
      id: 'fd_matured',
      userId: 'user_1',
      institution: 'HNB',
      principalAmount: 100000,
      interestRateAnnual: 10,
      compoundingFrequency: FdCompoundingFrequency.MATURITY,
      tenureMonths: 12,
      startDate: pastStart,
      maturityDate: pastMaturity,
      expectedMaturityAmount: 110000,
      status: FdStatus.MATURED,
      account: null,
    });

    const result = await fdService.getFixedDeposit('user_1', 'fd_matured');
    expect(result.status).toBe(FdStatus.MATURED);
    expect(mocks.prisma.fixedDeposit.update).toHaveBeenCalledWith({
      where: { id: 'fd_matured' },
      data: { status: FdStatus.MATURED },
      include: { account: true },
    });
  });

  it('withdraws ACTIVE FD early as WITHDRAWN_EARLY and credits account', async () => {
    const fdService = await import('./fixedDeposits.service');

    const fdRow = {
      id: 'fd_early',
      userId: 'user_1',
      accountId: 'acc_1',
      institution: 'Sampath',
      principalAmount: 100000,
      interestRateAnnual: 12,
      compoundingFrequency: FdCompoundingFrequency.QUARTERLY,
      tenureMonths: 12,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      maturityDate: new Date('2027-01-01T00:00:00.000Z'),
      expectedMaturityAmount: 112550.88,
      penaltyRate: 2,
      status: FdStatus.ACTIVE,
      notes: null,
      account: null,
    };

    mocks.prisma.fixedDeposit.findUnique
      .mockResolvedValueOnce(fdRow)
      .mockResolvedValueOnce({
        ...fdRow,
        status: FdStatus.WITHDRAWN_EARLY,
        actualPayoutAmount: 104986.3,
        closedAt: new Date('2026-07-02T00:00:00.000Z'),
      });
    mocks.prisma.account.findUnique.mockResolvedValue({ id: 'acc_1', userId: 'user_1' });
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'cat_1', userId: 'user_1' });
    mocks.prisma.fixedDeposit.updateMany.mockResolvedValueOnce({ count: 1 });
    mocks.prisma.transaction.create.mockResolvedValue({ id: 'tx_payout' });

    const res = await fdService.withdrawFixedDeposit(
      'user_1',
      'fd_early',
      {
        withdrawalDate: '2026-07-02T00:00:00.000Z',
        creditAccount: true,
        accountId: 'acc_1',
        categoryId: 'cat_1',
      },
      { requestId: 'req_w' },
    );

    expect(res.fixedDeposit.status).toBe(FdStatus.WITHDRAWN_EARLY);
    expect(Number(res.fixedDeposit.actualPayoutAmount)).toBe(104986.3);
    expect(mocks.prisma.account.update).toHaveBeenCalledWith({
      where: { id: 'acc_1' },
      data: { balance: { increment: 104986.3 } },
    });
  });

  it('rejects withdraw on already CLOSED or WITHDRAWN_EARLY FD with 409 CONFLICT', async () => {
    const fdService = await import('./fixedDeposits.service');

    mocks.prisma.fixedDeposit.findUnique.mockResolvedValue({
      id: 'fd_closed',
      userId: 'user_1',
      status: FdStatus.CLOSED,
      startDate: new Date('2025-01-01T00:00:00.000Z'),
      maturityDate: new Date('2026-01-01T00:00:00.000Z'),
    });

    await expect(
      fdService.withdrawFixedDeposit(
        'user_1',
        'fd_closed',
        { creditAccount: false },
        { requestId: 'req_w2' },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
  });

  it('withdraws MATURED FD as CLOSED with full expectedMaturityAmount and rejects withdrawal before startDate', async () => {
    const fdService = await import('./fixedDeposits.service');

    const maturedRow = {
      id: 'fd_mat',
      userId: 'user_1',
      accountId: 'acc_1',
      institution: 'ComBank',
      principalAmount: 100000,
      interestRateAnnual: 10,
      compoundingFrequency: FdCompoundingFrequency.MATURITY,
      tenureMonths: 12,
      startDate: new Date('2025-01-01T00:00:00.000Z'),
      maturityDate: new Date('2026-01-01T00:00:00.000Z'),
      expectedMaturityAmount: 110000,
      penaltyRate: 2,
      status: FdStatus.MATURED,
      notes: null,
      account: null,
    };

    mocks.prisma.fixedDeposit.findUnique
      .mockResolvedValueOnce(maturedRow)
      .mockResolvedValueOnce({
        ...maturedRow,
        status: FdStatus.CLOSED,
        actualPayoutAmount: 110000,
        closedAt: new Date('2026-01-05T00:00:00.000Z'),
      })
      .mockResolvedValueOnce(maturedRow);
    mocks.prisma.fixedDeposit.updateMany.mockResolvedValueOnce({ count: 1 });

    const res = await fdService.withdrawFixedDeposit(
      'user_1',
      'fd_mat',
      {
        withdrawalDate: '2026-01-05T00:00:00.000Z',
        creditAccount: false,
      },
      { requestId: 'req_mat' },
    );

    expect(res.fixedDeposit.status).toBe(FdStatus.CLOSED);
    expect(Number(res.fixedDeposit.actualPayoutAmount)).toBe(110000);

    await expect(
      fdService.withdrawFixedDeposit(
        'user_1',
        'fd_mat',
        {
          withdrawalDate: '2024-12-31T00:00:00.000Z',
          creditAccount: false,
        },
        { requestId: 'req_bad_date' },
      ),
    ).rejects.toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
  });

  it('throws 409 CONFLICT without creating payout transaction when concurrent withdraw loses updateMany claim', async () => {
    const fdService = await import('./fixedDeposits.service');

    const fdRow = {
      id: 'fd_race',
      userId: 'user_1',
      accountId: 'acc_1',
      institution: 'Sampath',
      principalAmount: 100000,
      interestRateAnnual: 12,
      compoundingFrequency: FdCompoundingFrequency.QUARTERLY,
      tenureMonths: 12,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      maturityDate: new Date('2027-01-01T00:00:00.000Z'),
      expectedMaturityAmount: 112550.88,
      penaltyRate: 2,
      status: FdStatus.ACTIVE,
      notes: null,
      account: null,
    };

    mocks.prisma.fixedDeposit.findUnique.mockResolvedValue(fdRow);
    mocks.prisma.account.findUnique.mockResolvedValue({ id: 'acc_1', userId: 'user_1' });
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'cat_1', userId: 'user_1' });
    mocks.prisma.fixedDeposit.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      fdService.withdrawFixedDeposit(
        'user_1',
        'fd_race',
        {
          withdrawalDate: '2026-07-02T00:00:00.000Z',
          creditAccount: true,
          accountId: 'acc_1',
          categoryId: 'cat_1',
        },
        { requestId: 'req_fd_race' },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });

    expect(mocks.prisma.transaction.create).not.toHaveBeenCalled();
    expect(mocks.prisma.account.update).not.toHaveBeenCalled();
  });

  it('skips write-on-read updateMany in listFixedDeposits when no open FD has matured', async () => {
    const fdService = await import('./fixedDeposits.service');
    const futureMaturity = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);
    const activeFd = {
      id: 'fd_future',
      userId: 'user_1',
      institution: 'HNB',
      principalAmount: 200000,
      interestRateAnnual: 10,
      compoundingFrequency: FdCompoundingFrequency.QUARTERLY,
      tenureMonths: 12,
      startDate: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
      maturityDate: futureMaturity,
      expectedMaturityAmount: 220762.58,
      status: FdStatus.ACTIVE,
      account: null,
    };

    mocks.prisma.fixedDeposit.findMany
      .mockResolvedValueOnce([activeFd])
      .mockResolvedValueOnce([activeFd]);
    mocks.prisma.fixedDeposit.count.mockResolvedValueOnce(1);

    const res = await fdService.listFixedDeposits('user_1', { page: 1, limit: 25 });

    expect(res.data).toHaveLength(1);
    expect(mocks.prisma.fixedDeposit.updateMany).not.toHaveBeenCalled();
  });
});
