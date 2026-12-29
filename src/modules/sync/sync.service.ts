import { FdStatus, LoanStatus, LoanType, SmsAuditStatus, TransactionType } from '@prisma/client';
import { addDays } from 'date-fns';
import { prisma } from '../../config/db';
import { getMonthDateRangeUTC } from '../../utils/date';
import { notFound } from '../../utils/errors';
import { round2 as roundLoan } from '../loans/loans.calc';
import { calculateAccruedValueAsOf, round2 as roundFd } from '../fixedDeposits/fixedDeposits.calc';
import { enrichFixedDeposit } from '../fixedDeposits/fixedDeposits.service';
import { BootstrapSyncQuery } from './sync.schema';

export const getBootstrapSync = async (userId: string, query: BootstrapSyncQuery) => {
  const now = new Date();
  const month = query.month ?? now.getUTCMonth() + 1;
  const year = query.year ?? now.getUTCFullYear();
  const transactionLimit = Math.min(200, Math.max(1, query.transactionLimit ?? 100));
  const { startDate, endDate } = getMonthDateRangeUTC(year, month);

  const [
    user,
    categories,
    tags,
    accounts,
    transactions,
    rawBudgetGoals,
    monthlyExpenses,
    loans,
    fixedDeposits,
    smsAuditGrouped,
  ] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        currency: true,
        paydayDay: true,
        paydayAmount: true,
        householdEnabled: true,
        householdName: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.category.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    }),
    prisma.tag.findMany({
      where: { userId },
      orderBy: { name: 'asc' },
    }),
    prisma.account.findMany({
      where: { userId },
      orderBy: { name: 'asc' },
    }),
    prisma.transaction.findMany({
      where: { userId },
      include: { account: true, category: true, tags: true },
      orderBy: { date: 'desc' },
      take: transactionLimit,
    }),
    prisma.budgetGoal.findMany({
      where: { userId, month, year },
      include: { category: true },
    }),
    prisma.transaction.groupBy({
      by: ['categoryId'],
      where: {
        userId,
        type: TransactionType.EXPENSE,
        date: { gte: startDate, lte: endDate },
      },
      _sum: { amount: true },
    }),
    prisma.loan.findMany({
      where: { userId },
      include: {
        account: true,
        _count: { select: { payments: true } },
      },
      orderBy: [{ status: 'asc' }, { nextDueDate: 'asc' }, { createdAt: 'desc' }],
      take: 100,
    }),
    prisma.fixedDeposit.findMany({
      where: { userId },
      include: { account: true },
      orderBy: [{ status: 'asc' }, { maturityDate: 'asc' }, { createdAt: 'desc' }],
      take: 100,
    }),
    prisma.smsAuditItem.groupBy({
      by: ['status'],
      where: { userId },
      _count: { _all: true },
    }),
  ]);

  if (!user) {
    throw notFound('User not found');
  }

  // Budget goals with spent amount for the requested month/year
  const spentByCategory = new Map<string, number>();
  for (const row of monthlyExpenses) {
    spentByCategory.set(row.categoryId, Number(row._sum.amount || 0));
  }
  const budgetGoals = rawBudgetGoals.map((goal) => ({
    ...goal,
    spent: spentByCategory.get(goal.categoryId) ?? 0,
  }));

  // Loans summary matching GET /api/loans
  const activeLoans = loans.filter(
    (loan) => loan.status === LoanStatus.ACTIVE || loan.status === LoanStatus.OVERDUE,
  );
  let totalBorrowedOutstanding = 0;
  let totalLentOutstanding = 0;
  for (const loan of activeLoans) {
    const bal = Number(loan.outstandingBalance);
    if (loan.type === LoanType.BORROWED) totalBorrowedOutstanding += bal;
    else totalLentOutstanding += bal;
  }
  const nextDue = [...activeLoans]
    .filter((l) => l.nextDueDate !== null)
    .sort((a, b) => a.nextDueDate!.getTime() - b.nextDueDate!.getTime())[0];

  const loansPayload = {
    data: loans,
    summary: {
      totalBorrowedOutstanding: roundLoan(totalBorrowedOutstanding),
      totalLentOutstanding: roundLoan(totalLentOutstanding),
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

  // Fixed deposits enrichment + summary matching GET /api/fixed-deposits (read-only)
  const soonCutoff = addDays(now, 30);
  let totalPrincipalActive = 0;
  let totalExpectedMaturityActive = 0;
  let totalAccruedValue = 0;
  let activeFdCount = 0;
  let maturingSoonCount = 0;

  const enrichedFds = fixedDeposits.map((fd) => {
    const effectiveStatus =
      fd.status === FdStatus.ACTIVE && fd.maturityDate <= now ? FdStatus.MATURED : fd.status;
    const normalizedFd = effectiveStatus === fd.status ? fd : { ...fd, status: effectiveStatus };
    const enriched = enrichFixedDeposit(normalizedFd, now);

    if (effectiveStatus === FdStatus.ACTIVE || effectiveStatus === FdStatus.MATURED) {
      activeFdCount += 1;
      totalPrincipalActive += Number(fd.principalAmount);
      totalExpectedMaturityActive += Number(fd.expectedMaturityAmount);
      const metrics = calculateAccruedValueAsOf({
        principalAmount: Number(fd.principalAmount),
        interestRateAnnual: Number(fd.interestRateAnnual),
        compoundingFrequency: fd.compoundingFrequency,
        startDate: fd.startDate,
        maturityDate: fd.maturityDate,
        expectedMaturityAmount: Number(fd.expectedMaturityAmount),
        asOfDate: now,
      });
      totalAccruedValue += metrics.accruedValueToday;
      if (
        effectiveStatus === FdStatus.ACTIVE &&
        fd.maturityDate >= now &&
        fd.maturityDate <= soonCutoff
      ) {
        maturingSoonCount += 1;
      }
    }

    return enriched;
  });

  const fixedDepositsPayload = {
    data: enrichedFds,
    summary: {
      totalPrincipalActive: roundFd(totalPrincipalActive),
      totalExpectedMaturityActive: roundFd(totalExpectedMaturityActive),
      totalAccruedValue: roundFd(totalAccruedValue),
      activeCount: activeFdCount,
      maturingSoonCount,
    },
  };

  // SMS audit counts
  const smsAuditCounts = {
    pending: 0,
    approved: 0,
    edited: 0,
    rejected: 0,
    total: 0,
  };
  for (const row of smsAuditGrouped) {
    const count = row._count._all;
    smsAuditCounts.total += count;
    if (row.status === SmsAuditStatus.PENDING) smsAuditCounts.pending = count;
    else if (row.status === SmsAuditStatus.APPROVED) smsAuditCounts.approved = count;
    else if (row.status === SmsAuditStatus.EDITED) smsAuditCounts.edited = count;
    else if (row.status === SmsAuditStatus.REJECTED) smsAuditCounts.rejected = count;
  }

  return {
    user,
    categories,
    tags,
    accounts,
    transactions,
    budgetGoals,
    loans: loansPayload,
    fixedDeposits: fixedDepositsPayload,
    smsAuditCounts,
    serverTime: now.toISOString(),
  };
};
