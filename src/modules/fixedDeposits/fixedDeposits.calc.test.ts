import { FdCompoundingFrequency } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  calculateAccruedValueAsOf,
  calculateEarlyWithdrawalPayout,
  calculateExpectedMaturityAmount,
  calculateMaturityDate,
} from './fixedDeposits.calc';

describe('fixedDeposits.calc', () => {
  it('computes maturity amount across all compounding frequencies', () => {
    const base = { principalAmount: 100000, interestRateAnnual: 12, tenureMonths: 12 };

    expect(
      calculateExpectedMaturityAmount({ ...base, compoundingFrequency: FdCompoundingFrequency.MATURITY }),
    ).toBe(112000);

    expect(
      calculateExpectedMaturityAmount({ ...base, compoundingFrequency: FdCompoundingFrequency.YEARLY }),
    ).toBe(112000);

    expect(
      calculateExpectedMaturityAmount({ ...base, compoundingFrequency: FdCompoundingFrequency.HALF_YEARLY }),
    ).toBe(112360);

    expect(
      calculateExpectedMaturityAmount({ ...base, compoundingFrequency: FdCompoundingFrequency.QUARTERLY }),
    ).toBe(112550.88);

    expect(
      calculateExpectedMaturityAmount({ ...base, compoundingFrequency: FdCompoundingFrequency.MONTHLY }),
    ).toBe(112682.5);
  });

  it('computes maturity date accurately', () => {
    const maturity = calculateMaturityDate(new Date('2026-01-15T00:00:00.000Z'), 12);
    expect(maturity.toISOString().startsWith('2027-01-15')).toBe(true);
  });

  it('computes early withdrawal penalty payout accurately', () => {
    const result = calculateEarlyWithdrawalPayout({
      principalAmount: 100000,
      interestRateAnnual: 12,
      penaltyRate: 2,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      withdrawalDate: new Date('2026-07-02T00:00:00.000Z'), // 182 days
    });

    expect(result.elapsedDays).toBe(182);
    expect(result.effectiveRate).toBe(10);
    // 100000 * 0.10 * (182 / 365) = 4986.30
    expect(result.accruedInterest).toBe(4986.3);
    expect(result.payout).toBe(104986.3);
  });

  it('computes accrued value as of a given date', () => {
    const accrued = calculateAccruedValueAsOf({
      principalAmount: 100000,
      interestRateAnnual: 12,
      compoundingFrequency: FdCompoundingFrequency.MATURITY,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      maturityDate: new Date('2027-01-01T00:00:00.000Z'),
      expectedMaturityAmount: 112000,
      asOfDate: new Date('2027-02-01T00:00:00.000Z'),
    });

    expect(accrued.daysRemaining).toBe(0);
    expect(accrued.accruedValueToday).toBe(112000);
    expect(accrued.accruedInterestToday).toBe(12000);
  });

  it('clamps day-0 / same-day premature withdrawal to principal with zero interest', () => {
    const sameDay = calculateEarlyWithdrawalPayout({
      principalAmount: 100000,
      interestRateAnnual: 12,
      penaltyRate: 2,
      startDate: new Date('2026-12-13T00:00:00.000Z'),
      withdrawalDate: new Date('2026-12-13T18:30:00.000Z'),
    });

    expect(sameDay.elapsedDays).toBe(0);
    expect(sameDay.accruedInterest).toBe(0);
    expect(sameDay.payout).toBe(100000);
  });

  it('clamps effectiveRate >= 0 when penaltyRate exceeds interestRateAnnual so payout never falls below principal', () => {
    const result = calculateEarlyWithdrawalPayout({
      principalAmount: 250000,
      interestRateAnnual: 5,
      penaltyRate: 10,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      withdrawalDate: new Date('2026-07-02T00:00:00.000Z'),
    });

    expect(result.effectiveRate).toBe(0);
    expect(result.accruedInterest).toBe(0);
    expect(result.payout).toBe(250000);
  });
});
