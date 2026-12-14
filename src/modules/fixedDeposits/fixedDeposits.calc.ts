import { FdCompoundingFrequency } from '@prisma/client';
import { addMonthsUtc } from '../../utils/date';

export const round2 = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

const PERIODS_PER_YEAR: Record<Exclude<FdCompoundingFrequency, 'MATURITY'>, number> = {
  MONTHLY: 12,
  QUARTERLY: 4,
  HALF_YEARLY: 2,
  YEARLY: 1,
};

export function calculateMaturityDate(startDate: Date, tenureMonths: number): Date {
  return addMonthsUtc(startDate, tenureMonths);
}

export function calculateExpectedMaturityAmount(params: {
  principalAmount: number;
  interestRateAnnual: number;
  compoundingFrequency: FdCompoundingFrequency;
  tenureMonths: number;
}): number {
  const { principalAmount, interestRateAnnual, compoundingFrequency, tenureMonths } = params;
  const r = interestRateAnnual / 100;
  const years = tenureMonths / 12;

  if (r <= 0) {
    return round2(principalAmount);
  }

  if (compoundingFrequency === FdCompoundingFrequency.MATURITY) {
    return round2(principalAmount * (1 + r * years));
  }

  const n = PERIODS_PER_YEAR[compoundingFrequency];
  return round2(principalAmount * Math.pow(1 + r / n, n * years));
}

export function calculateEarlyWithdrawalPayout(params: {
  principalAmount: number;
  interestRateAnnual: number;
  penaltyRate?: number | null;
  startDate: Date;
  withdrawalDate: Date;
}): {
  elapsedDays: number;
  effectiveRate: number;
  accruedInterest: number;
  payout: number;
} {
  const { principalAmount, interestRateAnnual, penaltyRate, startDate, withdrawalDate } = params;
  const msPerDay = 1000 * 60 * 60 * 24;
  const elapsedDays = Math.max(0, Math.floor((withdrawalDate.getTime() - startDate.getTime()) / msPerDay));
  const penalty = penaltyRate ?? 1.0;
  const effectiveRate = Math.max(0, interestRateAnnual - penalty);
  const accruedInterest = round2(principalAmount * (effectiveRate / 100) * (elapsedDays / 365));
  const payout = round2(principalAmount + accruedInterest);

  return {
    elapsedDays,
    effectiveRate,
    accruedInterest,
    payout,
  };
}

export function calculateAccruedValueAsOf(params: {
  principalAmount: number;
  interestRateAnnual: number;
  compoundingFrequency: FdCompoundingFrequency;
  startDate: Date;
  maturityDate: Date;
  expectedMaturityAmount: number;
  asOfDate?: Date;
}): {
  daysRemaining: number;
  elapsedDays: number;
  accruedValueToday: number;
  accruedInterestToday: number;
} {
  const {
    principalAmount,
    interestRateAnnual,
    compoundingFrequency,
    startDate,
    maturityDate,
    expectedMaturityAmount,
  } = params;
  const asOfDate = params.asOfDate ?? new Date();
  const msPerDay = 1000 * 60 * 60 * 24;

  const elapsedDays = Math.max(0, Math.floor((asOfDate.getTime() - startDate.getTime()) / msPerDay));
  const daysRemaining = Math.max(0, Math.ceil((maturityDate.getTime() - asOfDate.getTime()) / msPerDay));

  if (asOfDate.getTime() >= maturityDate.getTime()) {
    const accruedValueToday = round2(expectedMaturityAmount);
    return {
      daysRemaining: 0,
      elapsedDays,
      accruedValueToday,
      accruedInterestToday: round2(Math.max(0, accruedValueToday - principalAmount)),
    };
  }

  if (asOfDate.getTime() <= startDate.getTime()) {
    return {
      daysRemaining,
      elapsedDays: 0,
      accruedValueToday: round2(principalAmount),
      accruedInterestToday: 0,
    };
  }

  const r = interestRateAnnual / 100;
  const elapsedYears = elapsedDays / 365;
  let rawValue: number;

  if (compoundingFrequency === FdCompoundingFrequency.MATURITY) {
    rawValue = principalAmount * (1 + r * elapsedYears);
  } else {
    const n = PERIODS_PER_YEAR[compoundingFrequency];
    rawValue = principalAmount * Math.pow(1 + r / n, n * elapsedYears);
  }

  const accruedValueToday = round2(Math.min(expectedMaturityAmount, rawValue));
  const accruedInterestToday = round2(Math.max(0, accruedValueToday - principalAmount));

  return {
    daysRemaining,
    elapsedDays,
    accruedValueToday,
    accruedInterestToday,
  };
}
