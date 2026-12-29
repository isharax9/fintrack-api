import { FdStatus, Prisma, TransactionType } from '@prisma/client';
import { addDays } from 'date-fns';
import { prisma } from '../../config/db';
import { badRequest, conflict, notFound } from '../../utils/errors';
import { normalizeBrandKey, resolveExplicitOrInferredBrandKey } from '../../utils/brandMatcher';
import { RequestMetadata } from '../../utils/requestContext';
import { createAuditLog } from '../audit/audit.service';
import {
  calculateAccruedValueAsOf,
  calculateEarlyWithdrawalPayout,
  calculateExpectedMaturityAmount,
  calculateMaturityDate,
  round2,
} from './fixedDeposits.calc';
import {
  CreateFixedDepositInput,
  FixedDepositQuery,
  UpdateFixedDepositInput,
  WithdrawFixedDepositInput,
} from './fixedDeposits.schema';

export const enrichFixedDeposit = <
  T extends {
    principalAmount: Prisma.Decimal | number;
    interestRateAnnual: Prisma.Decimal | number;
    compoundingFrequency: any;
    startDate: Date;
    maturityDate: Date;
    expectedMaturityAmount: Prisma.Decimal | number;
  },
>(
  fd: T,
  asOfDate = new Date(),
) => {
  const metrics = calculateAccruedValueAsOf({
    principalAmount: Number(fd.principalAmount),
    interestRateAnnual: Number(fd.interestRateAnnual),
    compoundingFrequency: fd.compoundingFrequency,
    startDate: fd.startDate,
    maturityDate: fd.maturityDate,
    expectedMaturityAmount: Number(fd.expectedMaturityAmount),
    asOfDate,
  });

  return {
    ...fd,
    ...metrics,
  };
};

export const listFixedDeposits = async (userId: string, query: FixedDepositQuery) => {
  const now = new Date();

  const where: Prisma.FixedDepositWhereInput = { userId };
  if (query.status) where.status = query.status;

  const skip = (query.page - 1) * query.limit;

  // Avoid an unconditional write lock on every GET read.
  // Only transition ACTIVE -> MATURED when a status filter depends on it or when
  // the parallel read reveals an ACTIVE FD whose maturityDate has passed.
  if (query.status === FdStatus.ACTIVE || query.status === FdStatus.MATURED) {
    const hasMaturedActive = await prisma.fixedDeposit.findFirst({
      where: {
        userId,
        status: FdStatus.ACTIVE,
        maturityDate: { lte: now },
      },
      select: { id: true },
    });
    if (hasMaturedActive) {
      await prisma.fixedDeposit.updateMany({
        where: {
          userId,
          status: FdStatus.ACTIVE,
          maturityDate: { lte: now },
        },
        data: {
          status: FdStatus.MATURED,
        },
      });
    }
  }

  const [rows, total, openFds] = await Promise.all([
    prisma.fixedDeposit.findMany({
      where,
      include: { account: true },
      orderBy: [{ status: 'asc' }, { maturityDate: 'asc' }, { createdAt: 'desc' }],
      skip,
      take: query.limit,
    }),
    prisma.fixedDeposit.count({ where }),
    prisma.fixedDeposit.findMany({
      where: {
        userId,
        status: { in: [FdStatus.ACTIVE, FdStatus.MATURED] },
      },
    }),
  ]);

  // If unfiltered (or non-ACTIVE/MATURED filter), detect any newly matured ACTIVE FDs
  // from the already-fetched openFds and only issue a DB write when needed.
  const newlyMaturedIds = openFds
    .filter((fd) => fd.status === FdStatus.ACTIVE && fd.maturityDate <= now)
    .map((fd) => fd.id);

  if (newlyMaturedIds.length > 0) {
    await prisma.fixedDeposit.updateMany({
      where: {
        userId,
        id: { in: newlyMaturedIds },
        status: FdStatus.ACTIVE,
      },
      data: {
        status: FdStatus.MATURED,
      },
    });
    const maturedIdSet = new Set(newlyMaturedIds);
    for (const fd of openFds) {
      if (maturedIdSet.has(fd.id)) fd.status = FdStatus.MATURED;
    }
    for (const row of rows) {
      if (maturedIdSet.has(row.id)) row.status = FdStatus.MATURED;
    }
  }

  const soonCutoff = addDays(now, 30);
  let totalPrincipalActive = 0;
  let totalExpectedMaturityActive = 0;
  let totalAccruedValue = 0;
  let maturingSoonCount = 0;

  for (const fd of openFds) {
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
      fd.status === FdStatus.ACTIVE &&
      fd.maturityDate >= now &&
      fd.maturityDate <= soonCutoff
    ) {
      maturingSoonCount += 1;
    }
  }

  return {
    data: rows.map((row) => enrichFixedDeposit(row, now)),
    meta: {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
    },
    summary: {
      totalPrincipalActive: round2(totalPrincipalActive),
      totalExpectedMaturityActive: round2(totalExpectedMaturityActive),
      totalAccruedValue: round2(totalAccruedValue),
      activeCount: openFds.length,
      maturingSoonCount,
    },
  };
};

export const createFixedDeposit = async (
  userId: string,
  data: CreateFixedDepositInput,
  metadata: RequestMetadata,
) => {
  if (data.deductFromAccount && (!data.accountId || !data.categoryId)) {
    throw badRequest('accountId and categoryId are required when deductFromAccount is true');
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

  const startDate = new Date(data.startDate);
  const maturityDate = calculateMaturityDate(startDate, data.tenureMonths);
  const expectedMaturityAmount = calculateExpectedMaturityAmount({
    principalAmount: data.principalAmount,
    interestRateAnnual: data.interestRateAnnual,
    compoundingFrequency: data.compoundingFrequency,
    tenureMonths: data.tenureMonths,
  });

  const resolvedBrandKey = resolveExplicitOrInferredBrandKey(
    data.brandKey,
    data.institution,
    ['LK_BANK', 'WALLET_CARD'],
  );

  return prisma.$transaction(async (tx) => {
    const fd = await tx.fixedDeposit.create({
      data: {
        userId,
        accountId: data.accountId,
        institution: data.institution,
        certificateNumber: data.certificateNumber,
        principalAmount: data.principalAmount,
        interestRateAnnual: data.interestRateAnnual,
        compoundingFrequency: data.compoundingFrequency,
        tenureMonths: data.tenureMonths,
        startDate,
        maturityDate,
        expectedMaturityAmount,
        penaltyRate: data.penaltyRate,
        autoRenew: data.autoRenew,
        status: FdStatus.ACTIVE,
        notes: data.notes,
        ...(resolvedBrandKey !== null ? { brandKey: resolvedBrandKey } : data.brandKey === null ? { brandKey: null } : {}),
      },
      include: { account: true },
    });

    if (data.deductFromAccount && data.accountId && data.categoryId) {
      await tx.transaction.create({
        data: {
          userId,
          accountId: data.accountId,
          categoryId: data.categoryId,
          title: `FD Funding: ${data.institution}`,
          amount: data.principalAmount,
          type: TransactionType.EXPENSE,
          date: startDate,
          notes:
            data.notes ||
            `Certificate: ${data.certificateNumber || fd.id} (${data.tenureMonths} months)`,
        },
      });

      await tx.account.update({
        where: { id: data.accountId },
        data: { balance: { increment: -data.principalAmount } },
      });
    }

    await createAuditLog(
      {
        userId,
        action: 'FIXED_DEPOSIT_CREATED',
        entityType: 'FixedDeposit',
        entityId: fd.id,
        ...metadata,
        metadata: {
          institution: fd.institution,
          principalAmount: fd.principalAmount.toString(),
          expectedMaturityAmount: fd.expectedMaturityAmount.toString(),
          deductFromAccount: data.deductFromAccount,
          accountId: data.accountId ?? null,
        },
      },
      tx,
    );

    return enrichFixedDeposit(fd);
  });
};

export const getFixedDeposit = async (userId: string, id: string) => {
  const now = new Date();
  let fd = await prisma.fixedDeposit.findUnique({
    where: { id },
    include: { account: true },
  });

  if (!fd || fd.userId !== userId) {
    throw notFound('Fixed deposit not found');
  }

  if (fd.status === FdStatus.ACTIVE && fd.maturityDate <= now) {
    fd = await prisma.fixedDeposit.update({
      where: { id },
      data: { status: FdStatus.MATURED },
      include: { account: true },
    });
  }

  return enrichFixedDeposit(fd, now);
};

export const updateFixedDeposit = async (
  userId: string,
  id: string,
  data: UpdateFixedDepositInput,
  metadata: RequestMetadata,
) => {
  const existing = await prisma.fixedDeposit.findUnique({
    where: { id },
    include: { account: true },
  });

  if (!existing || existing.userId !== userId) {
    throw notFound('Fixed deposit not found');
  }

  const termChanged =
    data.interestRateAnnual !== undefined ||
    data.compoundingFrequency !== undefined ||
    data.tenureMonths !== undefined ||
    data.startDate !== undefined;

  if (termChanged && existing.status !== FdStatus.ACTIVE) {
    throw conflict(
      `Cannot modify rate, compounding, tenure, or startDate when status is ${existing.status}`,
    );
  }

  const nextStartDate = data.startDate ? new Date(data.startDate) : existing.startDate;
  const nextTenure = data.tenureMonths ?? existing.tenureMonths;
  const nextRate = data.interestRateAnnual ?? Number(existing.interestRateAnnual);
  const nextCompounding = data.compoundingFrequency ?? existing.compoundingFrequency;

  const updateData: Prisma.FixedDepositUpdateInput = {};
  if (data.institution !== undefined) updateData.institution = data.institution;
  if (data.certificateNumber !== undefined) updateData.certificateNumber = data.certificateNumber;
  if (data.penaltyRate !== undefined) updateData.penaltyRate = data.penaltyRate;
  if (data.autoRenew !== undefined) updateData.autoRenew = data.autoRenew;
  if (data.notes !== undefined) updateData.notes = data.notes;
  if (data.brandKey !== undefined) updateData.brandKey = normalizeBrandKey(data.brandKey);

  if (termChanged && existing.status === FdStatus.ACTIVE) {
    updateData.interestRateAnnual = nextRate;
    updateData.compoundingFrequency = nextCompounding;
    updateData.tenureMonths = nextTenure;
    updateData.startDate = nextStartDate;
    updateData.maturityDate = calculateMaturityDate(nextStartDate, nextTenure);
    updateData.expectedMaturityAmount = calculateExpectedMaturityAmount({
      principalAmount: Number(existing.principalAmount),
      interestRateAnnual: nextRate,
      compoundingFrequency: nextCompounding,
      tenureMonths: nextTenure,
    });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.fixedDeposit.update({
      where: { id },
      data: updateData,
      include: { account: true },
    });

    await createAuditLog(
      {
        userId,
        action: 'FIXED_DEPOSIT_UPDATED',
        entityType: 'FixedDeposit',
        entityId: updated.id,
        ...metadata,
        metadata: {
          status: updated.status,
          expectedMaturityAmount: updated.expectedMaturityAmount.toString(),
        },
      },
      tx,
    );

    return enrichFixedDeposit(updated);
  });
};

export const withdrawFixedDeposit = async (
  userId: string,
  id: string,
  data: WithdrawFixedDepositInput,
  metadata: RequestMetadata,
) => {
  const withdrawalDate = data.withdrawalDate ? new Date(data.withdrawalDate) : new Date();

  return prisma.$transaction(async (tx) => {
    const fresh = await tx.fixedDeposit.findUnique({
      where: { id },
      include: { account: true },
    });
    if (!fresh || fresh.userId !== userId) {
      throw notFound('Fixed deposit not found');
    }
    if (fresh.status === FdStatus.WITHDRAWN_EARLY || fresh.status === FdStatus.CLOSED) {
      throw conflict(`Fixed deposit is already ${fresh.status}`);
    }
    if (withdrawalDate < fresh.startDate) {
      throw badRequest('Withdrawal date cannot be before start date');
    }

    const effectiveAccountId = data.accountId ?? fresh.accountId ?? undefined;
    if (data.creditAccount) {
      if (!effectiveAccountId || !data.categoryId) {
        throw badRequest('accountId and categoryId are required when creditAccount is true');
      }
      const [account, category] = await Promise.all([
        tx.account.findUnique({ where: { id: effectiveAccountId } }),
        tx.category.findUnique({ where: { id: data.categoryId } }),
      ]);
      if (!account || account.userId !== userId) throw badRequest('Invalid account');
      if (!category || category.userId !== userId) throw badRequest('Invalid category');
    }

    const isMatured =
      fresh.status === FdStatus.MATURED ||
      withdrawalDate.getTime() >= fresh.maturityDate.getTime();
    const nextStatus = isMatured ? FdStatus.CLOSED : FdStatus.WITHDRAWN_EARLY;

    let payoutAmount: number;
    if (data.actualPayoutAmount !== undefined) {
      payoutAmount = round2(data.actualPayoutAmount);
    } else if (isMatured) {
      payoutAmount = round2(Number(fresh.expectedMaturityAmount));
    } else {
      payoutAmount = calculateEarlyWithdrawalPayout({
        principalAmount: Number(fresh.principalAmount),
        interestRateAnnual: Number(fresh.interestRateAnnual),
        penaltyRate: fresh.penaltyRate !== null ? Number(fresh.penaltyRate) : null,
        startDate: fresh.startDate,
        withdrawalDate,
      }).payout;
    }

    const claim = await tx.fixedDeposit.updateMany({
      where: {
        id: fresh.id,
        userId,
        status: { in: [FdStatus.ACTIVE, FdStatus.MATURED] },
      },
      data: {
        status: nextStatus,
        actualPayoutAmount: payoutAmount,
        closedAt: withdrawalDate,
        notes: data.notes !== undefined ? data.notes : fresh.notes,
      },
    });

    if (claim.count === 0) {
      throw conflict(`Fixed deposit is already ${fresh.status}`);
    }

    let payoutTransaction: Awaited<ReturnType<typeof tx.transaction.create>> | null = null;
    if (data.creditAccount && effectiveAccountId && data.categoryId) {
      payoutTransaction = await tx.transaction.create({
        data: {
          userId,
          accountId: effectiveAccountId,
          categoryId: data.categoryId,
          title: `FD ${isMatured ? 'Maturity' : 'Early Withdrawal'}: ${fresh.institution}`,
          amount: payoutAmount,
          type: TransactionType.INCOME,
          date: withdrawalDate,
          notes: data.notes || `FD payout (${nextStatus})`,
        },
      });

      await tx.account.update({
        where: { id: effectiveAccountId },
        data: { balance: { increment: payoutAmount } },
      });
    }

    const updated = await tx.fixedDeposit.findUnique({
      where: { id: fresh.id },
      include: { account: true },
    });

    await createAuditLog(
      {
        userId,
        action: 'FIXED_DEPOSIT_WITHDRAWN',
        entityType: 'FixedDeposit',
        entityId: fresh.id,
        ...metadata,
        metadata: {
          status: nextStatus,
          actualPayoutAmount: payoutAmount.toString(),
          creditAccount: data.creditAccount,
          transactionId: payoutTransaction?.id ?? null,
        },
      },
      tx,
    );

    return {
      fixedDeposit: enrichFixedDeposit(updated!, withdrawalDate),
      transaction: payoutTransaction,
    };
  });
};

export const deleteFixedDeposit = async (
  userId: string,
  id: string,
  metadata: RequestMetadata,
) => {
  const existing = await prisma.fixedDeposit.findUnique({ where: { id } });
  if (!existing || existing.userId !== userId) {
    throw notFound('Fixed deposit not found');
  }

  await prisma.$transaction(async (tx) => {
    await tx.fixedDeposit.delete({ where: { id } });

    await createAuditLog(
      {
        userId,
        action: 'FIXED_DEPOSIT_DELETED',
        entityType: 'FixedDeposit',
        entityId: existing.id,
        ...metadata,
        metadata: {
          institution: existing.institution,
          principalAmount: existing.principalAmount.toString(),
          status: existing.status,
        },
      },
      tx,
    );
  });
};
