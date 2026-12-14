import { LoanInterestType } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('UTC date arithmetic regression across negative-offset server timezones', () => {
  it('calculateMaturityDate, generateAmortizationSchedule, and loans.service date steps keep UTC calendar day under TZ=America/New_York', () => {
    const script = `
      const { addMonthsUtc } = require('./src/utils/date.ts');
      const { calculateMaturityDate } = require('./src/modules/fixedDeposits/fixedDeposits.calc.ts');
      const { generateAmortizationSchedule } = require('./src/modules/loans/loans.calc.ts');
      const fdJan31 = calculateMaturityDate(new Date('2026-01-31T00:00:00.000Z'), 1).toISOString();
      const fdMay01 = calculateMaturityDate(new Date('2026-05-01T00:00:00.000Z'), 1).toISOString();
      const fdLeap = calculateMaturityDate(new Date('2024-02-29T00:00:00.000Z'), 12).toISOString();
      const loanDueJan31 = addMonthsUtc(new Date('2026-01-31T00:00:00.000Z'), 1).toISOString();
      const loanDueMay01 = addMonthsUtc(new Date('2026-05-01T00:00:00.000Z'), 1).toISOString();
      const schedule = generateAmortizationSchedule({
        principalAmount: 12000,
        outstandingBalance: 12000,
        interestRateAnnual: 0,
        interestType: '${LoanInterestType.REDUCING}',
        tenureMonths: 2,
        emiAmount: 6000,
        startDate: new Date('2026-01-31T00:00:00.000Z'),
      });
      console.log(JSON.stringify({
        fdJan31,
        fdMay01,
        fdLeap,
        loanDueJan31,
        loanDueMay01,
        due1: schedule[0].dueDate,
        due2: schedule[1].dueDate,
      }));
    `;

    const stdout = execFileSync('npx', ['tsx', '-e', script], {
      cwd: path.resolve(__dirname, '../../..'),
      env: { ...process.env, TZ: 'America/New_York' },
      encoding: 'utf8',
    });

    const parsed = JSON.parse(stdout.trim());
    expect(parsed.fdJan31.slice(0, 10)).toBe('2026-02-28');
    expect(parsed.fdMay01.slice(0, 10)).toBe('2026-06-01');
    expect(parsed.fdLeap.slice(0, 10)).toBe('2025-02-28');
    expect(parsed.loanDueJan31.slice(0, 10)).toBe('2026-02-28');
    expect(parsed.loanDueMay01.slice(0, 10)).toBe('2026-06-01');
    expect(parsed.due1.slice(0, 10)).toBe('2026-02-28');
    expect(parsed.due2.slice(0, 10)).toBe('2026-03-31');
  });
});
