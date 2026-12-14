import { LoanInterestType, LoanStatus, LoanType } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    loan: {
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    loanPayment: {
      create: vi.fn(),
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

describe('loans service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockImplementation(async (cb) => cb(mocks.prisma));
  });

  it('creates a BORROWED loan with disbursement INCOME transaction and account increment', async () => {
    const loansService = await import('./loans.service');

    mocks.prisma.account.findUnique.mockResolvedValue({ id: 'acc_1', userId: 'user_1' });
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'cat_1', userId: 'user_1' });
    mocks.prisma.loan.create.mockImplementation(async ({ data }) => ({
      id: 'loan_1',
      ...data,
      payments: [],
    }));
    mocks.prisma.transaction.create.mockResolvedValue({ id: 'tx_1' });

    const created = await loansService.createLoan(
      'user_1',
      {
        name: 'Car Loan',
        counterparty: 'HNB',
        type: LoanType.BORROWED,
        principalAmount: 100000,
        interestRateAnnual: 12,
        interestType: LoanInterestType.REDUCING,
        tenureMonths: 12,
        startDate: '2026-06-01T00:00:00.000Z',
        accountId: 'acc_1',
        categoryId: 'cat_1',
        recordDisbursement: true,
      },
      { requestId: 'req_1' },
    );

    expect(created.id).toBe('loan_1');
    expect(mocks.prisma.transaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'INCOME',
          amount: 100000,
          accountId: 'acc_1',
        }),
      }),
    );
    expect(mocks.prisma.account.update).toHaveBeenCalledWith({
      where: { id: 'acc_1' },
      data: { balance: { increment: 100000 } },
    });
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'LOAN_CREATED', entityId: 'loan_1' }),
      mocks.prisma,
    );
  });

  it('creates a LENT loan with disbursement EXPENSE transaction and account decrement', async () => {
    const loansService = await import('./loans.service');

    mocks.prisma.account.findUnique.mockResolvedValue({ id: 'acc_1', userId: 'user_1' });
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'cat_1', userId: 'user_1' });
    mocks.prisma.loan.create.mockImplementation(async ({ data }) => ({
      id: 'loan_2',
      ...data,
      payments: [],
    }));

    await loansService.createLoan(
      'user_1',
      {
        name: 'Friend Loan',
        counterparty: 'Kasun',
        type: LoanType.LENT,
        principalAmount: 50000,
        interestRateAnnual: 0,
        interestType: LoanInterestType.FLAT,
        tenureMonths: 5,
        startDate: '2026-06-01T00:00:00.000Z',
        accountId: 'acc_1',
        categoryId: 'cat_1',
        recordDisbursement: true,
      },
      { requestId: 'req_1' },
    );

    expect(mocks.prisma.transaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'EXPENSE',
          amount: 50000,
        }),
      }),
    );
    expect(mocks.prisma.account.update).toHaveBeenCalledWith({
      where: { id: 'acc_1' },
      data: { balance: { increment: -50000 } },
    });
  });

  it('rejects payment on PAID_OFF or CANCELLED loan with 409 CONFLICT', async () => {
    const loansService = await import('./loans.service');

    mocks.prisma.loan.findUnique.mockResolvedValue({
      id: 'loan_paid',
      userId: 'user_1',
      status: LoanStatus.PAID_OFF,
      principalAmount: 10000,
      outstandingBalance: 0,
      interestRateAnnual: 10,
      interestType: LoanInterestType.REDUCING,
    });

    await expect(
      loansService.recordLoanPayment(
        'user_1',
        'loan_paid',
        { amount: 1000, postTransaction: false },
        { requestId: 'req_1' },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
  });

  it('rejects overpayment with 400 BAD_REQUEST', async () => {
    const loansService = await import('./loans.service');

    mocks.prisma.loan.findUnique.mockResolvedValue({
      id: 'loan_active',
      userId: 'user_1',
      status: LoanStatus.ACTIVE,
      principalAmount: 10000,
      outstandingBalance: 10000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.REDUCING,
    });

    await expect(
      loansService.recordLoanPayment(
        'user_1',
        'loan_active',
        { amount: 12000, postTransaction: false },
        { requestId: 'req_1' },
      ),
    ).rejects.toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
  });

  it('records payment, splits principal/interest, posts linked transaction, and marks PAID_OFF on final payoff', async () => {
    const loansService = await import('./loans.service');

    const activeLoan = {
      id: 'loan_1',
      userId: 'user_1',
      name: 'Personal Loan',
      type: LoanType.BORROWED,
      status: LoanStatus.ACTIVE,
      accountId: 'acc_1',
      principalAmount: 20000,
      outstandingBalance: 5000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.REDUCING,
      nextDueDate: new Date('2026-07-01T00:00:00.000Z'),
    };

    mocks.prisma.loan.findUnique
      .mockResolvedValueOnce(activeLoan)
      .mockResolvedValueOnce({
        ...activeLoan,
        outstandingBalance: 0,
        status: LoanStatus.PAID_OFF,
        nextDueDate: null,
      });
    mocks.prisma.account.findUnique.mockResolvedValue({ id: 'acc_1', userId: 'user_1' });
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'cat_1', userId: 'user_1' });
    mocks.prisma.loan.updateMany.mockResolvedValue({ count: 1 });
    mocks.prisma.transaction.create.mockResolvedValue({ id: 'tx_pay_1' });
    mocks.prisma.loanPayment.create.mockResolvedValue({ id: 'pay_1', amount: 5050 });

    const result = await loansService.recordLoanPayment(
      'user_1',
      'loan_1',
      {
        amount: 5050,
        postTransaction: true,
        accountId: 'acc_1',
        categoryId: 'cat_1',
      },
      { requestId: 'req_pay' },
    );

    expect(result.loan.status).toBe(LoanStatus.PAID_OFF);
    expect(mocks.prisma.loanPayment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        principalPortion: 5000,
        interestPortion: 50,
        transactionId: 'tx_pay_1',
      }),
    });
    expect(mocks.prisma.account.update).toHaveBeenCalledWith({
      where: { id: 'acc_1' },
      data: { balance: { increment: -5050 } },
    });
  });

  it('throws 409 CONFLICT without creating payment or transaction when concurrent updateMany claim fails', async () => {
    const loansService = await import('./loans.service');

    const activeLoan = {
      id: 'loan_race',
      userId: 'user_1',
      name: 'Personal Loan',
      type: LoanType.BORROWED,
      status: LoanStatus.ACTIVE,
      accountId: 'acc_1',
      principalAmount: 20000,
      outstandingBalance: 5000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.REDUCING,
      nextDueDate: new Date('2026-07-01T00:00:00.000Z'),
    };

    mocks.prisma.loan.findUnique.mockResolvedValue(activeLoan);
    mocks.prisma.account.findUnique.mockResolvedValue({ id: 'acc_1', userId: 'user_1' });
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'cat_1', userId: 'user_1' });
    mocks.prisma.loan.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      loansService.recordLoanPayment(
        'user_1',
        'loan_race',
        {
          amount: 1000,
          postTransaction: true,
          accountId: 'acc_1',
          categoryId: 'cat_1',
        },
        { requestId: 'req_loan_race' },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });

    expect(mocks.prisma.transaction.create).not.toHaveBeenCalled();
    expect(mocks.prisma.account.update).not.toHaveBeenCalled();
    expect(mocks.prisma.loanPayment.create).not.toHaveBeenCalled();
  });
});
