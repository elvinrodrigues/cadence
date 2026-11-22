import { describe, it, expect } from 'vitest';
import {
  getMorningSteps,
  getEveningSteps,
  isSundayInKolkata,
  shouldShowMorningCard,
  formatAccountedPct,
} from './routines';

describe('routines helpers', () => {
  describe('getMorningSteps', () => {
    it('includes sleep when not logged', () => {
      const steps = getMorningSteps({ isSleepLogged: false });
      expect(steps).toEqual(['sleep', 'plan', 'top3', 'habits', 'final']);
    });

    it('skips sleep when already logged', () => {
      const steps = getMorningSteps({ isSleepLogged: true });
      expect(steps).toEqual(['plan', 'top3', 'habits', 'final']);
    });
  });

  describe('getEveningSteps', () => {
    it('does not include lookback on weekdays', () => {
      const steps = getEveningSteps({ isSunday: false });
      expect(steps).toEqual([
        'leftovers',
        'untracked',
        'habits',
        'reflect',
        'tomorrow_top3',
        'final',
      ]);
    });

    it('inserts lookback as the first step on Sundays', () => {
      const steps = getEveningSteps({ isSunday: true });
      expect(steps).toEqual([
        'lookback',
        'leftovers',
        'untracked',
        'habits',
        'reflect',
        'tomorrow_top3',
        'final',
      ]);
    });
  });

  describe('isSundayInKolkata', () => {
    it('correctly identifies Sunday dates', () => {
      // 2026-11-22 is Sunday
      expect(isSundayInKolkata('2026-11-22')).toBe(true);
      // 2026-11-20 is Friday
      expect(isSundayInKolkata('2026-11-20')).toBe(false);
      // 2026-11-21 is Saturday
      expect(isSundayInKolkata('2026-11-21')).toBe(false);
      // 2026-11-29 is Sunday
      expect(isSundayInKolkata('2026-11-29')).toBe(true);
    });
  });

  describe('shouldShowMorningCard', () => {
    const base = {
      viewDate: '2026-11-22',
      currentDate: '2026-11-22',
      currentHourIST: 8,
      hasSleepLog: false,
      top3Count: 0,
      isDismissed: false,
    };

    it('shows before 12:00 when sleep is not logged', () => {
      expect(
        shouldShowMorningCard({
          ...base,
          hasSleepLog: false,
          top3Count: 2,
        })
      ).toBe(true);
    });

    it('shows before 12:00 when top 3 is empty even if sleep is logged', () => {
      expect(
        shouldShowMorningCard({
          ...base,
          hasSleepLog: true,
          top3Count: 0,
        })
      ).toBe(true);
    });

    it('hides when both sleep is logged and top 3 is not empty', () => {
      expect(
        shouldShowMorningCard({
          ...base,
          hasSleepLog: true,
          top3Count: 2,
        })
      ).toBe(false);
    });

    it('hides at or after 12:00 IST', () => {
      expect(
        shouldShowMorningCard({
          ...base,
          currentHourIST: 12,
        })
      ).toBe(false);
      expect(
        shouldShowMorningCard({
          ...base,
          currentHourIST: 15,
        })
      ).toBe(false);
    });

    it('hides on past or future dates', () => {
      expect(
        shouldShowMorningCard({
          ...base,
          viewDate: '2026-11-21',
        })
      ).toBe(false);
      expect(
        shouldShowMorningCard({
          ...base,
          viewDate: '2026-11-23',
        })
      ).toBe(false);
    });

    it('hides when dismissed in localStorage', () => {
      expect(
        shouldShowMorningCard({
          ...base,
          isDismissed: true,
        })
      ).toBe(false);
    });
  });

  describe('formatAccountedPct', () => {
    it('computes rounded percentage clamped to 0..100', () => {
      expect(formatAccountedPct(300, 600)).toBe(50);
      expect(formatAccountedPct(0, 600)).toBe(0);
      expect(formatAccountedPct(700, 600)).toBe(100);
      expect(formatAccountedPct(510, 600)).toBe(85);
      expect(formatAccountedPct(10, 0)).toBe(0);
    });
  });
});
