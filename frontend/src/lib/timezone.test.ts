import { describe, it, expect } from 'vitest';
import { istHour, shiftIsoByDays, tomorrowOf } from './timezone';

describe('timezone pure helpers', () => {
  describe('shiftIsoByDays', () => {
    it('shifts forward by 1 day using UTC ms + 86400000', () => {
      const original = '2026-11-20T10:00:00.000Z';
      const shifted = shiftIsoByDays(original, 1);
      expect(shifted).toBe('2026-11-21T10:00:00.000Z');
    });

    it('shifts backward by 1 day with negative days', () => {
      const original = '2026-11-20T10:00:00.000Z';
      const shifted = shiftIsoByDays(original, -1);
      expect(shifted).toBe('2026-11-19T10:00:00.000Z');
    });

    it('returns equivalent ISO string when days is 0', () => {
      const original = '2026-11-20T10:00:00.000Z';
      const shifted = shiftIsoByDays(original, 0);
      expect(shifted).toBe('2026-11-20T10:00:00.000Z');
    });

    it('handles month boundaries', () => {
      const endOfNov = '2026-11-30T14:30:00.000Z';
      const startOfDec = shiftIsoByDays(endOfNov, 1);
      expect(startOfDec).toBe('2026-12-01T14:30:00.000Z');
    });

    it('handles year boundaries', () => {
      const endOfYear = '2026-12-31T23:00:00.000Z';
      const startOfNextYear = shiftIsoByDays(endOfYear, 1);
      expect(startOfNextYear).toBe('2027-01-01T23:00:00.000Z');
    });

    it('handles leap years correctly', () => {
      const feb28LeapYear = '2024-02-28T09:00:00.000Z';
      const feb29 = shiftIsoByDays(feb28LeapYear, 1);
      expect(feb29).toBe('2024-02-29T09:00:00.000Z');

      const mar01 = shiftIsoByDays(feb29, 1);
      expect(mar01).toBe('2024-03-01T09:00:00.000Z');
    });

    it('preserves exact milliseconds calculation across timezones format', () => {
      const isoOffset = '2026-11-20T15:30:00+05:30';
      const expectedMs = Date.parse(isoOffset) + 86400000;
      const shifted = shiftIsoByDays(isoOffset, 1);
      expect(Date.parse(shifted)).toBe(expectedMs);
    });
  });

  describe('tomorrowOf', () => {
    it('returns the next calendar date', () => {
      expect(tomorrowOf('2026-11-20')).toBe('2026-11-21');
    });

    it('rolls over to next month', () => {
      expect(tomorrowOf('2026-11-30')).toBe('2026-12-01');
    });

    it('rolls over to next year', () => {
      expect(tomorrowOf('2026-12-31')).toBe('2027-01-01');
    });

    it('handles leap year 29 Feb', () => {
      expect(tomorrowOf('2024-02-28')).toBe('2024-02-29');
      expect(tomorrowOf('2024-02-29')).toBe('2024-03-01');
    });

    it('handles non-leap year 28 Feb', () => {
      expect(tomorrowOf('2025-02-28')).toBe('2025-03-01');
    });
  });
});

describe('istHour', () => {
  it('returns the 24-hour IST hour', () => {
    // 15:21 UTC is 20:51 IST
    expect(istHour(Date.parse('2026-11-22T15:21:00Z'))).toBe(20);
    // 18:40 UTC is 00:10 IST the next day
    expect(istHour(Date.parse('2026-11-22T18:40:00Z'))).toBe(0);
    expect(istHour(Date.parse('2026-11-22T05:30:00Z'))).toBe(11);
  });
});
