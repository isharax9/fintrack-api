import { LoanStatus, LoanType, Prisma, TransactionType } from '@prisma/client';
import { addMonthsUtc } from '../../utils/date';
import { prisma } from '../../config/db';
import { badRequest, conflict, notFound } from '../../utils/errors';
import { normalizeBrandKey, resolveExplicitOrInferredBrandKey } from '../../utils/brandMatcher';
import { RequestMetadata } from '../../utils/requestContext';
import { createAuditLog } from '../audit/audit.service';
import {
  calculateLoanEmi,
  calculatePaymentSplit,
  generateAmortizationSchedule,
  round2,
} from './loans.calc';
import {
  CreateLoanInput,
  LoanQuery,
  RecordLoanPaymentInput,
  UpdateLoanInput,
} from './loans.schema';

export const listLoans = async (userId: string, query: LoanQuery) => {
  const where: Prisma.LoanWhereInput = { userId };
  if (query.status) where.status = query.status;
  if (query.type) where.type = query.type;

  const skip = (query.page - 1) * query.limit;

  const [data, total, activeLoans] = await Promise.all([
    prisma.loan.findMany({
      where,
      include: {
        account: true,
        _count: { select: { payments: true } },
      },
      orderBy: [{ status: 'asc' }, { nextDueDate: 'asc' }, { createdAt: 'desc' }],
      skip,
      take: query.limit,
    }),
    prisma.loan.count({ where }),
    prisma.loan.findMany({
      where: {
        userId,
        status: { in: [LoanStatus.ACTIVE, LoanStatus.OVERDUE] },
      },
      select: {
        id: true,
        name: true,
        counterparty: true,
        type: true,
        outstandingBalance: true,
        emiAmount: true,
        nextDueDate: true,
      },
      orderBy: { nextDueDate: 'asc' },
    }),
  ]);

  let totalBorrowedOutstanding = 0;
  let totalLentOutstanding = 0;
  for (const loan of activeLoans) {
    const bal = Number(loan.outstandingBalance);
    if (loan.type === LoanType.BORROWED) {
      totalBorrowedOutstanding += bal;
    } else {
      totalLentOutstanding += bal;
    }
  }

  const nextDue = activeLoans.find((l) => l.nextDueDate !== null);

  return {
    data,
    meta: {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
    },
    summary: {
      totalBorrowedOutstanding: round2(totalBorrowedOutstanding),
      totalLentOutstanding: round2(totalLentOutstanding),
      activeCount: activeLoans.length,
      nextDuePayment: nextDue
        ? {
            loanId: nextDue.id,
            name: nextDue.name,
            counterparty: nextDue.counterparty,
            type: nextDue.type,
            emiAmount: Number(nextDue.emiAmount),
            nextDueDate: nextDue.nextDueDate!.toISOString(),
          }
        : null,
    },
  };
};

export const createLoan = async (
  userId: string,
  data: CreateLoanInput,
  metadata: RequestMetadata,
) => {
  if (data.recordDisbursement && (!data.accountId || !data.categoryId)) {
    throw badRequest('accountId and categoryId are required when recordDisbursement is true');
  }

  const [account, category] = await Promise.all([
    data.accountId ? prisma.account.findUnique({ where: { id: data.accountId } }) : Promise.resolve(null),
    data.categoryId ? prisma.category.findUnique({ where: { id: data.categoryId } }) : Promise.resolve(null),
  ]);

  if (data.accountId && (!account || account.userId !== userId)) {
    throw badRequest('Invalid account');
  }

  if (data.categoryId && (!category || category.userId !== userId)) {
    throw badRequest('Invalid category');
  }

  const emiAmount = calculateLoanEmi({
    principalAmount: data.principalAmount,
    interestRateAnnual: data.interestRateAnnual,
    tenureMonths: data.tenureMonths,
    interestType: data.interestType,
  });

  const startDate = new Date(data.startDate);
  const nextDueDate = data.nextDueDate ? new Date(data.nextDueDate) : addMonthsUtc(startDate, 1);

  const resolvedBrandKey = resolveExplicitOrInferredBrandKey(
    data.brandKey,
    [data.counterparty, data.name].filter(Boolean).join(' '),
    ['LK_BANK', 'WALLET_CARD'],
  );

  return prisma.$transaction(async (tx) => {
    const loan = await tx.loan.create({
      data: {
        userId,
        accountId: data.accountId,
        name: data.name,
        counterparty: data.counterparty,
        type: data.type,
        principalAmount: data.principalAmount,
        outstandingBalance: data.principalAmount,
        interestRateAnnual: data.interestRateAnnual,
        interestType: data.interestType,
        tenureMonths: data.tenureMonths,
        emiAmount,
        startDate,
        nextDueDate,
        status: LoanStatus.ACTIVE,
        notes: data.notes,
        ...(resolvedBrandKey !== null ? { brandKey: resolvedBrandKey } : data.brandKey === null ? { brandKey: null } : {}),
      },
      include: {
        account: true,
        payments: true,
      },
    });

    if (data.recordDisbursement && data.accountId && data.categoryId) {
      const txType =
        data.type === LoanType.BORROWED ? TransactionType.INCOME : TransactionType.EXPENSE;
      const balanceDelta =
        txType === TransactionType.INCOME ? data.principalAmount : -data.principalAmount;

      await tx.transaction.create({
        data: {
          userId,
          accountId: data.accountId,
          categoryId: data.categoryId,
          title: `Loan Disbursement: ${data.name}`,
          amount: data.principalAmount,
          type: txType,
          date: startDate,
          notes: data.notes || `Counterparty: ${data.counterparty}`,
        },
      });

      await tx.account.update({
        where: { id: data.accountId },
        data: { balance: { increment: balanceDelta } },
      });
    }

    await createAuditLog(
      {
        userId,
        action: 'LOAN_CREATED',
        entityType: 'Loan',
        entityId: loan.id,
        ...metadata,
        metadata: {
          type: loan.type,
          principalAmount: loan.principalAmount.toString(),
          emiAmount: loan.emiAmount.toString(),
          recordDisbursement: data.recordDisbursement,
          accountId: data.accountId ?? null,
        },
      },
      tx,
    );

    return loan;
  });
};

export const getLoan = async (userId: string, id: string) => {
  const loan = await prisma.loan.findUnique({
    where: { id },
    include: {
      account: true,
      payments: {
        orderBy: { paymentDate: 'desc' },
      },
    },
  });

  if (!loan || loan.userId !== userId) {
    throw notFound('Loan not found');
  }

  return loan;
};

export const getLoanSchedule = async (userId: string, id: string) => {
  const loan = await getLoan(userId, id);

  const schedule = generateAmortizationSchedule({
    principalAmount: Number(loan.principalAmount),
    outstandingBalance: Number(loan.outstandingBalance),
    interestRateAnnual: Number(loan.interestRateAnnual),
    interestType: loan.interestType,
    tenureMonths: loan.tenureMonths,
    emiAmount: Number(loan.emiAmount),
    startDate: loan.startDate,
  });

  return {
    loanId: loan.id,
    emiAmount: Number(loan.emiAmount),
    interestType: loan.interestType,
    schedule,
  };
};

export const updateLoan = async (
  userId: string,
  id: string,
  data: UpdateLoanInput,
  metadata: RequestMetadata,
) => {
  await getLoan(userId, id);

  if (data.accountId) {
    const account = await prisma.account.findUnique({ where: { id: data.accountId } });
    if (!account || account.userId !== userId) {
      throw badRequest('Invalid account');
    }
  }

  return prisma.$transaction(async (tx) => {
    const updateData: Prisma.LoanUpdateInput = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.counterparty !== undefined) updateData.counterparty = data.counterparty;
    if (data.notes !== undefined) updateData.notes = data.notes;
    if (data.status !== undefined) updateData.status = data.status;
    if (data.brandKey !== undefined) updateData.brandKey = normalizeBrandKey(data.brandKey);
    if (data.nextDueDate !== undefined) {
      updateData.nextDueDate = data.nextDueDate ? new Date(data.nextDueDate) : null;
    }
    if (data.accountId !== undefined) {
      updateData.account =
        data.accountId === null ? { disconnect: true } : { connect: { id: data.accountId } };
    }

    const updated = await tx.loan.update({
      where: { id },
      data: updateData,
      include: {
        account: true,
        payments: { orderBy: { paymentDate: 'desc' } },
      },
    });

    await createAuditLog(
      {
        userId,
        action: 'LOAN_UPDATED',
        entityType: 'Loan',
        entityId: updated.id,
        ...metadata,
        metadata: {
          status: updated.status,
          accountId: updated.accountId,
        },
      },
      tx,
    );

    return updated;
  });
};

export const recordLoanPayment = async (
  userId: string,
  id: string,
  data: RecordLoanPaymentInput,
  metadata: RequestMetadata,
) => {
  const paymentDate = data.paymentDate ? new Date(data.paymentDate) : new Date();

  return prisma.$transaction(async (tx) => {
    if (typeof (tx as unknown as { $executeRaw?: unknown }).$executeRaw === 'function') {
      await tx.$executeRaw`SELECT 1 FROM "Loan" WHERE id = ${id} AND "userId" = ${userId} FOR UPDATE`;
    }

    const freshLoan = await tx.loan.findUnique({ where: { id } });
    if (!freshLoan || freshLoan.userId !== userId) {
      throw notFound('Loan not found');
    }
    if (freshLoan.status === LoanStatus.PAID_OFF || freshLoan.status === LoanStatus.CANCELLED) {
      throw conflict(`Cannot record payment for a loan with status ${freshLoan.status}`);
    }

    const effectiveAccountId = data.accountId ?? freshLoan.accountId ?? undefined;
    if (data.postTransaction) {
      if (!effectiveAccountId || !data.categoryId) {
        throw badRequest('accountId and categoryId are required when postTransaction is true');
      }
      const [account, category] = await Promise.all([
        tx.account.findUnique({ where: { id: effectiveAccountId } }),
        tx.category.findUnique({ where: { id: data.categoryId } }),
      ]);
      if (!account || account.userId !== userId) throw badRequest('Invalid account');
      if (!category || category.userId !== userId) throw badRequest('Invalid category');
    }

    const split = calculatePaymentSplit({
      principalAmount: Number(freshLoan.principalAmount),
      outstandingBalance: Number(freshLoan.outstandingBalance),
      interestRateAnnual: Number(freshLoan.interestRateAnnual),
      interestType: freshLoan.interestType,
      amount: data.amount,
    });

    if (split.isOverpayment) {
      throw badRequest(
        `Payment amount exceeds maximum payoff (${split.maxPayoff.toFixed(2)})`,
      );
    }

    const nextDueDate = split.isPaidOff
      ? null
      : addMonthsUtc(freshLoan.nextDueDate ?? paymentDate, 1);

    const claim = await tx.loan.updateMany({
      where: {
        id: freshLoan.id,
        userId,
        status: { notIn: [LoanStatus.PAID_OFF, LoanStatus.CANCELLED] },
        outstandingBalance: freshLoan.outstandingBalance,
      },
      data: {
        outstandingBalance: split.newOutstanding,
        status: split.isPaidOff ? LoanStatus.PAID_OFF : LoanStatus.ACTIVE,
        nextDueDate,
      },
    });

    if (claim.count === 0) {
      throw conflict('Loan was updated concurrently; please retry payment');
    }

    let postedTransaction: Awaited<ReturnType<typeof tx.transaction.create>> | null = null;
    if (data.postTransaction && effectiveAccountId && data.categoryId) {
      const txType =
        freshLoan.type === LoanType.BORROWED ? TransactionType.EXPENSE : TransactionType.INCOME;
      const balanceDelta = txType === TransactionType.INCOME ? data.amount : -data.amount;

      postedTransaction = await tx.transaction.create({
        data: {
          userId,
          accountId: effectiveAccountId,
          categoryId: data.categoryId,
          title: `Loan Payment: ${freshLoan.name}`,
          amount: data.amount,
          type: txType,
          date: paymentDate,
          notes:
            data.notes ||
            `Principal: ${split.principalPortion.toFixed(2)}, Interest: ${split.interestPortion.toFixed(2)}`,
        },
      });

      await tx.account.update({
        where: { id: effectiveAccountId },
        data: { balance: { increment: balanceDelta } },
      });
    }

    const payment = await tx.loanPayment.create({
      data: {
        userId,
        loanId: freshLoan.id,
        transactionId: postedTransaction?.id,
        amount: data.amount,
        principalPortion: split.principalPortion,
        interestPortion: split.interestPortion,
        paymentDate,
        notes: data.notes,
      },
    });

    const updatedLoan = await tx.loan.findUnique({
      where: { id: freshLoan.id },
      include: {
        account: true,
        payments: { orderBy: { paymentDate: 'desc' } },
      },
    });

    await createAuditLog(
      {
        userId,
        action: 'LOAN_PAYMENT_RECORDED',
        entityType: 'LoanPayment',
        entityId: payment.id,
        ...metadata,
        metadata: {
          loanId: freshLoan.id,
          amount: data.amount.toString(),
          principalPortion: split.principalPortion.toString(),
          interestPortion: split.interestPortion.toString(),
          newOutstanding: split.newOutstanding.toString(),
          transactionId: postedTransaction?.id ?? null,
        },
      },
      tx,
    );

    return {
      loan: updatedLoan!,
      payment,
      transaction: postedTransaction,
    };
  });
};

export const deleteLoan = async (userId: string, id: string, metadata: RequestMetadata) => {
  const existing = await getLoan(userId, id);

  await prisma.$transaction(async (tx) => {
    await tx.loan.delete({ where: { id } });

    await createAuditLog(
      {
        userId,
        action: 'LOAN_DELETED',
        entityType: 'Loan',
        entityId: existing.id,
        ...metadata,
        metadata: {
          name: existing.name,
          type: existing.type,
          principalAmount: existing.principalAmount.toString(),
          outstandingBalance: existing.outstandingBalance.toString(),
        },
      },
      tx,
    );
  });
};
