import { LoanInterestType } from '@prisma/client';
import { addMonthsUtc } from '../../utils/date';

export const round2 = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

export interface LoanEmiInput {
  principalAmount: number;
  interestRateAnnual: number;
  tenureMonths: number;
  interestType: LoanInterestType;
}

export interface PaymentSplitInput {
  principalAmount: number;
  outstandingBalance: number;
  interestRateAnnual: number;
  interestType: LoanInterestType;
  amount: number;
}

export interface PaymentSplitResult {
  dueInterest: number;
  maxPayoff: number;
  isOverpayment: boolean;
  interestPortion: number;
  principalPortion: number;
  newOutstanding: number;
  isPaidOff: boolean;
}

export interface LoanScheduleItem {
  installmentNumber: number;
  dueDate: string;
  emiAmount: number;
  principalComponent: number;
  interestComponent: number;
  remainingBalance: number;
  isPaid: boolean;
}

export function calculateLoanEmi(input: LoanEmiInput): number {
  const { principalAmount, interestRateAnnual, tenureMonths, interestType } = input;
  if (tenureMonths <= 0) return round2(principalAmount);

  if (interestRateAnnual <= 0) {
    return round2(principalAmount / tenureMonths);
  }

  if (interestType === LoanInterestType.FLAT) {
    const totalInterest = principalAmount * (interestRateAnnual / 100) * (tenureMonths / 12);
    return round2((principalAmount + totalInterest) / tenureMonths);
  }

  const r = interestRateAnnual / 100 / 12;
  const factor = Math.pow(1 + r, tenureMonths);
  return round2((principalAmount * r * factor) / (factor - 1));
}

export function calculatePaymentSplit(input: PaymentSplitInput): PaymentSplitResult {
  const { principalAmount, outstandingBalance, interestRateAnnual, interestType, amount } = input;

  const monthlyRate = interestRateAnnual / 100 / 12;
  const dueInterest =
    interestType === LoanInterestType.FLAT
      ? round2(principalAmount * monthlyRate)
      : round2(outstandingBalance * monthlyRate);

  const maxPayoff = round2(outstandingBalance + dueInterest);
  const isOverpayment = amount > maxPayoff + 0.01;

  const interestPortion = round2(Math.min(amount, dueInterest));
  const principalPortion = round2(Math.min(outstandingBalance, Math.max(0, amount - interestPortion)));
  const rawNewOutstanding = round2(Math.max(0, outstandingBalance - principalPortion));
  const isPaidOff = rawNewOutstanding <= 0.01;
  const newOutstanding = isPaidOff ? 0 : rawNewOutstanding;

  return {
    dueInterest,
    maxPayoff,
    isOverpayment,
    interestPortion,
    principalPortion,
    newOutstanding,
    isPaidOff,
  };
}

export function generateAmortizationSchedule(params: {
  principalAmount: number;
  outstandingBalance: number;
  interestRateAnnual: number;
  interestType: LoanInterestType;
  tenureMonths: number;
  emiAmount: number;
  startDate: Date;
}): LoanScheduleItem[] {
  const {
    principalAmount,
    outstandingBalance,
    interestRateAnnual,
    interestType,
    tenureMonths,
    emiAmount,
    startDate,
  } = params;

  const schedule: LoanScheduleItem[] = [];
  const monthlyRate = interestRateAnnual / 100 / 12;
  let balance = round2(principalAmount);
  const fullyPaid = outstandingBalance <= 0.01;

  for (let i = 1; i <= tenureMonths; i++) {
    const isLast = i === tenureMonths;
    const dueDate = addMonthsUtc(startDate, i).toISOString();

    let interestComponent: number;
    let principalComponent: number;
    let installmentEmi: number;

    if (interestType === LoanInterestType.FLAT) {
      interestComponent = round2(principalAmount * monthlyRate);
      if (isLast) {
        principalComponent = round2(balance);
        installmentEmi = round2(principalComponent + interestComponent);
      } else {
        principalComponent = round2(Math.min(balance, Math.max(0, emiAmount - interestComponent)));
        installmentEmi = round2(emiAmount);
      }
    } else {
      interestComponent = round2(balance * monthlyRate);
      if (isLast) {
        principalComponent = round2(balance);
        installmentEmi = round2(principalComponent + interestComponent);
      } else {
        principalComponent = round2(Math.min(balance, Math.max(0, emiAmount - interestComponent)));
        installmentEmi = round2(emiAmount);
      }
    }

    balance = round2(Math.max(0, balance - principalComponent));
    if (isLast) {
      balance = 0;
    }

    const isPaid = fullyPaid ? true : balance >= outstandingBalance - 0.01 && outstandingBalance < principalAmount - 0.01;

    schedule.push({
      installmentNumber: i,
      dueDate,
      emiAmount: installmentEmi,
      principalComponent,
      interestComponent,
      remainingBalance: balance,
      isPaid,
    });
  }

  return schedule;
}
