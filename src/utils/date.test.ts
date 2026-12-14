import { describe, expect, it } from 'vitest';
import { addMonthsUtc, getMonthDateRangeUTC } from './date';

describe('date utils', () => {
  it('computes exact UTC month boundaries for June 2026', () => {
    const { startDate, endDate } = getMonthDateRangeUTC(2026, 6);
    expect(startDate.toISOString()).toBe('2026-06-01T00:00:00.000Z');
    expect(endDate.toISOString()).toBe('2026-06-30T23:59:59.999Z');
  });

  it('computes leap year February boundaries correctly', () => {
    const { startDate, endDate } = getMonthDateRangeUTC(2024, 2);
    expect(startDate.toISOString()).toBe('2024-02-01T00:00:00.000Z');
    expect(endDate.toISOString()).toBe('2024-02-29T23:59:59.999Z');
  });

  describe('addMonthsUtc', () => {
    it('clamps end-of-month dates to target month length in UTC', () => {
      expect(addMonthsUtc(new Date('2026-01-31T00:00:00.000Z'), 1).toISOString()).toBe(
        '2026-02-28T00:00:00.000Z',
      );
      expect(addMonthsUtc(new Date('2024-01-31T00:00:00.000Z'), 1).toISOString()).toBe(
        '2024-02-29T00:00:00.000Z',
      );
      expect(addMonthsUtc(new Date('2024-02-29T00:00:00.000Z'), 12).toISOString()).toBe(
        '2025-02-28T00:00:00.000Z',
      );
      expect(addMonthsUtc(new Date('2026-01-31T00:00:00.000Z'), 2).toISOString()).toBe(
        '2026-03-31T00:00:00.000Z',
      );
    });

    it('preserves UTC time-of-day and handles year rollovers and negative months', () => {
      expect(addMonthsUtc(new Date('2026-11-15T14:35:22.123Z'), 3).toISOString()).toBe(
        '2027-02-15T14:35:22.123Z',
      );
      expect(addMonthsUtc(new Date('2026-03-31T23:59:59.999Z'), -1).toISOString()).toBe(
        '2026-02-28T23:59:59.999Z',
      );
    });
  });
});
