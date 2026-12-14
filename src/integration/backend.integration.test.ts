import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

const runIntegration = process.env.RUN_DB_INTEGRATION === '1';
const describeIf = runIntegration ? describe : describe.skip;

const prisma = new PrismaClient();

const resetDatabase = async () => {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "_TransactionToTag",
      "SmsAuditItem",
      "LoanPayment",
      "Loan",
      "FixedDeposit",
      "Notification",
      "AuditLog",
      "RefreshSession",
      "RecurringExecution",
      "RecurringTransaction",
      "EnvelopeTransfer",
      "Transfer",
      "Transaction",
      "BudgetGoal",
      "SavingsGoal",
      "SavingsBucket",
      "Tag",
      "Category",
      "Account",
      "User"
    RESTART IDENTITY CASCADE
  `);
};

describeIf('backend database integrations', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    if (runIntegration) {
      await resetDatabase();
    }
    await prisma.$disconnect();
  });

  it('creates a transaction, updates the account balance, and persists an audit log', async () => {
    const transactionsService = await import('../modules/transactions/transactions.service');
    const user = await prisma.user.create({
      data: {
        name: 'Integration User',
        email: 'integration-transactions@fintrack.dev',
        password: 'hashed-password',
      },
    });
    const category = await prisma.category.create({
      data: {
        userId: user.id,
        name: 'Income',
        color: '#00AA88',
        icon: 'wallet',
      },
    });
    const account = await prisma.account.create({
      data: {
        userId: user.id,
        name: 'Main Account',
        type: 'BANK',
        balance: 1000,
      },
    });

    const created = await transactionsService.createTransaction(
      user.id,
      {
        title: 'Salary',
        amount: 250,
        type: 'INCOME',
        categoryId: category.id,
        accountId: account.id,
        date: '2026-06-05T00:00:00.000Z',
      },
      { requestId: 'req_txn_integration' },
    );

    const updatedAccount = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    const auditLog = await prisma.auditLog.findFirstOrThrow({
      where: {
        userId: user.id,
        action: 'TRANSACTION_CREATED',
        entityId: created.id,
      },
    });

    expect(Number(updatedAccount.balance)).toBe(1250);
    expect(auditLog.requestId).toBe('req_txn_integration');
    expect(auditLog.metadata).toMatchObject({
      accountId: account.id,
      categoryId: category.id,
      type: 'INCOME',
      amount: '250',
    });
  });

  it('creates a transfer, updates both account balances, and persists an audit log', async () => {
    const transfersService = await import('../modules/transfers/transfers.service');
    const user = await prisma.user.create({
      data: {
        name: 'Transfer User',
        email: 'integration-transfers@fintrack.dev',
        password: 'hashed-password',
      },
    });
    const fromAccount = await prisma.account.create({
      data: {
        userId: user.id,
        name: 'Checking',
        type: 'BANK',
        balance: 800,
      },
    });
    const toAccount = await prisma.account.create({
      data: {
        userId: user.id,
        name: 'Savings',
        type: 'BANK',
        balance: 200,
      },
    });

    const transfer = await transfersService.createTransfer(
      user.id,
      {
        fromAccountId: fromAccount.id,
        toAccountId: toAccount.id,
        amount: 150,
        date: '2026-06-05T00:00:00.000Z',
      },
      { requestId: 'req_transfer_integration' },
    );

    const refreshedFrom = await prisma.account.findUniqueOrThrow({ where: { id: fromAccount.id } });
    const refreshedTo = await prisma.account.findUniqueOrThrow({ where: { id: toAccount.id } });
    const auditLog = await prisma.auditLog.findFirstOrThrow({
      where: {
        userId: user.id,
        action: 'TRANSFER_CREATED',
        entityId: transfer.id,
      },
    });

    expect(Number(refreshedFrom.balance)).toBe(650);
    expect(Number(refreshedTo.balance)).toBe(350);
    expect(auditLog.requestId).toBe('req_transfer_integration');
    expect(auditLog.metadata).toMatchObject({
      fromAccountId: fromAccount.id,
      toAccountId: toAccount.id,
      amount: '150',
    });
  });

  it('allocates savings bucket funds, updates the goal, and persists an audit log', async () => {
    const savingsService = await import('../modules/savings/savings.service');
    const user = await prisma.user.create({
      data: {
        name: 'Savings User',
        email: 'integration-savings@fintrack.dev',
        password: 'hashed-password',
      },
    });
    await prisma.savingsBucket.create({
      data: {
        userId: user.id,
        balance: 500,
      },
    });
    const goal = await prisma.savingsGoal.create({
      data: {
        userId: user.id,
        name: 'Emergency Fund',
        currentAmount: 100,
      },
    });

    await savingsService.allocateGoalFunds(
      user.id,
      goal.id,
      { amount: 125 },
      { requestId: 'req_savings_integration' },
    );

    const bucket = await prisma.savingsBucket.findUniqueOrThrow({ where: { userId: user.id } });
    const refreshedGoal = await prisma.savingsGoal.findUniqueOrThrow({ where: { id: goal.id } });
    const auditLog = await prisma.auditLog.findFirstOrThrow({
      where: {
        userId: user.id,
        action: 'SAVINGS_GOAL_ALLOCATED',
        entityId: goal.id,
      },
    });

    expect(Number(bucket.balance)).toBe(375);
    expect(Number(refreshedGoal.currentAmount)).toBe(225);
    expect(auditLog.requestId).toBe('req_savings_integration');
  });

  it('rejects duplicate budget goals at both the service and database constraint layers', async () => {
    const budgetGoalsService = await import('../modules/budgetGoals/budgetGoals.service');
    const user = await prisma.user.create({
      data: {
        name: 'Budget User',
        email: 'integration-budget@fintrack.dev',
        password: 'hashed-password',
      },
    });
    const category = await prisma.category.create({
      data: {
        userId: user.id,
        name: 'Groceries',
        color: '#22AA55',
        icon: 'cart',
      },
    });

    await budgetGoalsService.createBudgetGoal(
      user.id,
      {
        categoryId: category.id,
        limitAmount: 400,
        month: 6,
        year: 2026,
      },
      { requestId: 'req_budget_integration' },
    );

    await expect(
      budgetGoalsService.createBudgetGoal(
        user.id,
        {
          categoryId: category.id,
          limitAmount: 450,
          month: 6,
          year: 2026,
        },
        { requestId: 'req_budget_duplicate' },
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'CONFLICT',
    });

    await expect(
      prisma.budgetGoal.create({
        data: {
          userId: user.id,
          categoryId: category.id,
          limitAmount: 500,
          month: 6,
          year: 2026,
        },
      }),
    ).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  it('creates a loan with disbursement, records payment atomically, and preserves historical ledger transactions on delete', async () => {
    const loansService = await import('../modules/loans/loans.service');
    const user = await prisma.user.create({
      data: {
        name: 'Loan User',
        email: 'integration-loans@fintrack.dev',
        password: 'hashed-password',
        currency: 'LKR',
      },
    });
    const account = await prisma.account.create({
      data: { userId: user.id, name: 'HNB Savings', type: 'BANK', balance: 10000 },
    });
    const category = await prisma.category.create({
      data: { userId: user.id, name: 'Loans', color: '#6366f1', icon: 'landmark' },
    });

    const loan = await loansService.createLoan(
      user.id,
      {
        name: 'Personal Loan',
        counterparty: 'HNB',
        type: 'BORROWED',
        principalAmount: 10000,
        interestRateAnnual: 12,
        interestType: 'REDUCING',
        tenureMonths: 12,
        startDate: '2026-06-01T00:00:00.000Z',
        accountId: account.id,
        categoryId: category.id,
        recordDisbursement: true,
      },
      { requestId: 'req_loan_create' },
    );

    let refreshedAcc = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(Number(refreshedAcc.balance)).toBe(20000);

    const paymentRes = await loansService.recordLoanPayment(
      user.id,
      loan.id,
      {
        amount: 2100,
        postTransaction: true,
        accountId: account.id,
        categoryId: category.id,
      },
      { requestId: 'req_loan_pay' },
    );

    expect(Number(paymentRes.payment.interestPortion)).toBe(100);
    expect(Number(paymentRes.payment.principalPortion)).toBe(2000);
    expect(Number(paymentRes.loan.outstandingBalance)).toBe(8000);

    refreshedAcc = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(Number(refreshedAcc.balance)).toBe(17900);

    await loansService.deleteLoan(user.id, loan.id, { requestId: 'req_loan_del' });

    const preservedTxCount = await prisma.transaction.count({ where: { userId: user.id } });
    expect(preservedTxCount).toBe(2);
  });

  it('creates a fixed deposit, handles early withdrawal payout, and preserves historical transactions on delete', async () => {
    const fdService = await import('../modules/fixedDeposits/fixedDeposits.service');
    const user = await prisma.user.create({
      data: {
        name: 'FD User',
        email: 'integration-fd@fintrack.dev',
        password: 'hashed-password',
        currency: 'LKR',
      },
    });
    const account = await prisma.account.create({
      data: { userId: user.id, name: 'ComBank', type: 'BANK', balance: 200000 },
    });
    const category = await prisma.category.create({
      data: { userId: user.id, name: 'Investments', color: '#10b981', icon: 'piggy-bank' },
    });

    const fd = await fdService.createFixedDeposit(
      user.id,
      {
        institution: 'Commercial Bank',
        principalAmount: 100000,
        interestRateAnnual: 12,
        compoundingFrequency: 'QUARTERLY',
        tenureMonths: 12,
        startDate: '2026-01-01T00:00:00.000Z',
        accountId: account.id,
        categoryId: category.id,
        deductFromAccount: true,
        penaltyRate: 2,
        autoRenew: false,
      },
      { requestId: 'req_fd_create' },
    );

    let acc = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(Number(acc.balance)).toBe(100000);

    const withdrawn = await fdService.withdrawFixedDeposit(
      user.id,
      fd.id,
      {
        withdrawalDate: '2026-07-02T00:00:00.000Z',
        creditAccount: true,
        accountId: account.id,
        categoryId: category.id,
      },
      { requestId: 'req_fd_withdraw' },
    );

    expect(withdrawn.fixedDeposit.status).toBe('WITHDRAWN_EARLY');
    acc = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(Number(acc.balance)).toBeCloseTo(204986.3, 2);

    await fdService.deleteFixedDeposit(user.id, fd.id, { requestId: 'req_fd_del' });
    const preservedTxCount = await prisma.transaction.count({ where: { userId: user.id } });
    expect(preservedTxCount).toBe(2);
  });

  it('ingests, deduplicates, edits/approves SMS audit items atomically, and enforces 409 on double-approve', async () => {
    const smsAuditService = await import('../modules/smsAudit/smsAudit.service');
    const transactionsService = await import('../modules/transactions/transactions.service');
    const user = await prisma.user.create({
      data: {
        name: 'SMS User',
        email: 'integration-sms@fintrack.dev',
        password: 'hashed-password',
        currency: 'LKR',
      },
    });
    const account = await prisma.account.create({
      data: { userId: user.id, name: 'Commercial Bank', type: 'BANK', balance: 50000 },
    });
    const foodCat = await prisma.category.create({
      data: { userId: user.id, name: 'Food', color: '#f59e0b', icon: 'utensils' },
    });

    const receivedAt = '2026-10-12T10:01:00.000Z';
    const rawMessage =
      'COMBANK: Purchase of LKR 4,850.00 at KEELLS SUPER on 12/10/2026 using Card ****1234. Avl Bal: LKR 45,150.00. Ref: 981234';

    const first = await smsAuditService.ingestSms(
      user.id,
      { sender: 'COMBANK', rawMessage, receivedAt, deviceMessageId: 'android_1' },
      { requestId: 'req_sms_1' },
    );
    expect(first.status).toBe('QUEUED');
    expect(first.item?.categoryId).toBe(foodCat.id);
    expect(first.item?.accountId).toBe(account.id);

    const duplicate = await smsAuditService.ingestSms(
      user.id,
      { sender: 'COMBANK', rawMessage, receivedAt: '2026-10-12T10:03:00.000Z' },
      { requestId: 'req_sms_dup' },
    );
    expect(duplicate.status).toBe('DUPLICATE');

    const approved = await smsAuditService.approveSmsAuditItem(
      user.id,
      first.item!.id,
      { amount: 4900, title: 'Keells Groceries' },
      { requestId: 'req_sms_app' },
    );
    expect(approved.item.status).toBe('EDITED');
    expect(Number(approved.transaction.amount)).toBe(4900);

    const updatedAcc = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(Number(updatedAcc.balance)).toBe(45100);

    await expect(
      smsAuditService.approveSmsAuditItem(
        user.id,
        first.item!.id,
        {},
        { requestId: 'req_sms_app_again' },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });

    const receipt = await transactionsService.parseBillReceipt(user.id, {
      rawText: 'KEELLS SUPER\n2026-10-12\nMilk 1L 450.00\nBread 320.00\nTOTAL 770.00',
    });
    expect(receipt.amount).toBe(770);
    expect(receipt.categoryId).toBe(foodCat.id);
    expect(receipt.items).toHaveLength(2);
  });
});
