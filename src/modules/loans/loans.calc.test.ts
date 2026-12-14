import { LoanInterestType } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  calculateLoanEmi,
  calculatePaymentSplit,
  generateAmortizationSchedule,
} from './loans.calc';

describe('loans.calc', () => {
  it('calculates reducing-balance EMI accurately', () => {
    const emi = calculateLoanEmi({
      principalAmount: 120000,
      interestRateAnnual: 12,
      tenureMonths: 12,
      interestType: LoanInterestType.REDUCING,
    });

    // Standard 1% monthly for 12 months on 120,000 = 10,661.85
    expect(emi).toBeCloseTo(10661.85, 2);
  });

  it('calculates zero-interest EMI accurately', () => {
    const emi = calculateLoanEmi({
      principalAmount: 120000,
      interestRateAnnual: 0,
      tenureMonths: 12,
      interestType: LoanInterestType.REDUCING,
    });
    expect(emi).toBe(10000);
  });

  it('calculates flat-rate EMI accurately', () => {
    const emi = calculateLoanEmi({
      principalAmount: 100000,
      interestRateAnnual: 12,
      tenureMonths: 12,
      interestType: LoanInterestType.FLAT,
    });
    // 100,000 + 12,000 = 112,000 / 12 = 9,333.33
    expect(emi).toBe(9333.33);
  });

  it('splits payment into interest and principal portions and detects overpayment', () => {
    const split = calculatePaymentSplit({
      principalAmount: 100000,
      outstandingBalance: 100000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.REDUCING,
      amount: 10000,
    });

    expect(split.dueInterest).toBe(1000);
    expect(split.interestPortion).toBe(1000);
    expect(split.principalPortion).toBe(9000);
    expect(split.newOutstanding).toBe(91000);
    expect(split.isPaidOff).toBe(false);
    expect(split.isOverpayment).toBe(false);

    const over = calculatePaymentSplit({
      principalAmount: 100000,
      outstandingBalance: 10000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.REDUCING,
      amount: 10200,
    });
    expect(over.isOverpayment).toBe(true);
    expect(over.maxPayoff).toBe(10100);
  });

  it('marks loan paid off when principal drops to 0', () => {
    const split = calculatePaymentSplit({
      principalAmount: 100000,
      outstandingBalance: 5000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.REDUCING,
      amount: 5050,
    });

    expect(split.dueInterest).toBe(50);
    expect(split.principalPortion).toBe(5000);
    expect(split.newOutstanding).toBe(0);
    expect(split.isPaidOff).toBe(true);
  });

  it('generates full amortization schedule ending at zero remaining balance', () => {
    const emiAmount = calculateLoanEmi({
      principalAmount: 60000,
      interestRateAnnual: 12,
      tenureMonths: 6,
      interestType: LoanInterestType.REDUCING,
    });

    const schedule = generateAmortizationSchedule({
      principalAmount: 60000,
      outstandingBalance: 60000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.REDUCING,
      tenureMonths: 6,
      emiAmount,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
    });

    expect(schedule).toHaveLength(6);
    expect(schedule[0].installmentNumber).toBe(1);
    expect(schedule[0].isPaid).toBe(false);
    expect(schedule[5].remainingBalance).toBe(0);
  });

  it('handles 0% annual interest for both REDUCING and FLAT and 1-month tenure accurately', () => {
    expect(
      calculateLoanEmi({
        principalAmount: 120000,
        interestRateAnnual: 0,
        tenureMonths: 12,
        interestType: LoanInterestType.FLAT,
      }),
    ).toBe(10000);

    const reducing1m = calculateLoanEmi({
      principalAmount: 100000,
      interestRateAnnual: 12,
      tenureMonths: 1,
      interestType: LoanInterestType.REDUCING,
    });
    expect(reducing1m).toBe(101000);

    const flat1m = calculateLoanEmi({
      principalAmount: 100000,
      interestRateAnnual: 12,
      tenureMonths: 1,
      interestType: LoanInterestType.FLAT,
    });
    expect(flat1m).toBe(101000);

    const schedule1m = generateAmortizationSchedule({
      principalAmount: 100000,
      outstandingBalance: 100000,
      interestRateAnnual: 0,
      interestType: LoanInterestType.REDUCING,
      tenureMonths: 1,
      emiAmount: 100000,
      startDate: new Date('2026-06-01T00:00:00.000Z'),
    });
    expect(schedule1m).toHaveLength(1);
    expect(schedule1m[0].principalComponent).toBe(100000);
    expect(schedule1m[0].interestComponent).toBe(0);
    expect(schedule1m[0].remainingBalance).toBe(0);
  });

  it('distinguishes FLAT vs REDUCING interest split when outstandingBalance < principalAmount', () => {
    const flatSplit = calculatePaymentSplit({
      principalAmount: 100000,
      outstandingBalance: 50000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.FLAT,
      amount: 10000,
    });
    expect(flatSplit.dueInterest).toBe(1000);
    expect(flatSplit.interestPortion).toBe(1000);
    expect(flatSplit.principalPortion).toBe(9000);
    expect(flatSplit.newOutstanding).toBe(41000);

    const reducingSplit = calculatePaymentSplit({
      principalAmount: 100000,
      outstandingBalance: 50000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.REDUCING,
      amount: 10000,
    });
    expect(reducingSplit.dueInterest).toBe(500);
    expect(reducingSplit.interestPortion).toBe(500);
    expect(reducingSplit.principalPortion).toBe(9500);
    expect(reducingSplit.newOutstanding).toBe(40500);
  });

  it('accepts exact payoff and rejects overpayment beyond 0.01 tolerance', () => {
    const exact = calculatePaymentSplit({
      principalAmount: 100000,
      outstandingBalance: 5000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.REDUCING,
      amount: 5050,
    });
    expect(exact.isOverpayment).toBe(false);
    expect(exact.isPaidOff).toBe(true);
    expect(exact.newOutstanding).toBe(0);

    const overBy2Cents = calculatePaymentSplit({
      principalAmount: 100000,
      outstandingBalance: 5000,
      interestRateAnnual: 12,
      interestType: LoanInterestType.REDUCING,
      amount: 5050.02,
    });
    expect(overBy2Cents.isOverpayment).toBe(true);
  });
});
