import { describe, it, expect } from 'vitest';
import { Block } from './types';
import {
  isRunning,
  elapsedMs,
  formatClock,
  actualSummary,
  canStartBlock,
} from './actual';

function makeBlock(overrides: Partial<Block> = {}): Block {
  return {
    id: 1,
    title: 'Study math',
    category_id: 1,
    category_name: 'Focus',
    start_at: '2026-11-20T14:00:00+05:30',
    end_at: '2026-11-20T15:00:00+05:30',
    status: 'planned',
    kind: 'planned',
    note: '',
    move_count: 0,
    skip_reason: null,
    created_at: '2026-11-20T08:00:00+05:30',
    updated_at: '2026-11-20T08:00:00+05:30',
    ...overrides,
  };
}

describe('actual helpers', () => {
  describe('isRunning', () => {
    it('returns true when actual_start_at is present and actual_end_at is null', () => {
      const b = makeBlock({
        actual_start_at: '2026-11-20T14:05:00+05:30',
        actual_end_at: null,
      });
      expect(isRunning(b)).toBe(true);
    });

    it('returns false when block has stopped', () => {
      const b = makeBlock({
        actual_start_at: '2026-11-20T14:05:00+05:30',
        actual_end_at: '2026-11-20T14:55:00+05:30',
      });
      expect(isRunning(b)).toBe(false);
    });

    it('returns false when block has not started', () => {
      const b = makeBlock({ actual_start_at: null, actual_end_at: null });
      expect(isRunning(b)).toBe(false);
      expect(isRunning(null)).toBe(false);
      expect(isRunning(undefined)).toBe(false);
    });
  });

  describe('elapsedMs', () => {
    it('returns 0 when block has not started', () => {
      const b = makeBlock({ actual_start_at: null });
      expect(elapsedMs(b, Date.now())).toBe(0);
      expect(elapsedMs(null, Date.now())).toBe(0);
    });

    it('returns diff from now when running', () => {
      const startMs = Date.parse('2026-11-20T14:00:00+05:30');
      const nowMs = startMs + 25 * 60 * 1000 + 4000;
      const b = makeBlock({
        actual_start_at: '2026-11-20T14:00:00+05:30',
        actual_end_at: null,
      });
      expect(elapsedMs(b, nowMs)).toBe(25 * 60 * 1000 + 4000);
    });

    it('returns fixed diff when stopped', () => {
      const b = makeBlock({
        actual_start_at: '2026-11-20T14:00:00+05:30',
        actual_end_at: '2026-11-20T15:12:00+05:30',
      });
      expect(elapsedMs(b, Date.now())).toBe(72 * 60 * 1000);
    });

    it('clamps negative differences to 0', () => {
      const startMs = Date.parse('2026-11-20T14:00:00+05:30');
      const b = makeBlock({
        actual_start_at: '2026-11-20T14:00:00+05:30',
        actual_end_at: null,
      });
      expect(elapsedMs(b, startMs - 5000)).toBe(0);
    });
  });

  describe('formatClock', () => {
    it('formats 0 ms', () => {
      expect(formatClock(0)).toBe('00:00');
    });

    it('formats seconds only', () => {
      expect(formatClock(7000)).toBe('00:07');
      expect(formatClock(45000)).toBe('00:45');
    });

    it('formats minutes and seconds (e.g. 42:07)', () => {
      const ms = (42 * 60 + 7) * 1000;
      expect(formatClock(ms)).toBe('42:07');
    });

    it('formats hours, minutes, and seconds (e.g. 1:02:07)', () => {
      const ms = (1 * 3600 + 2 * 60 + 7) * 1000;
      expect(formatClock(ms)).toBe('1:02:07');
    });

    it('formats multi-digit hours correctly', () => {
      const ms = (12 * 3600 + 34 * 60 + 56) * 1000;
      expect(formatClock(ms)).toBe('12:34:56');
    });
  });

  describe('actualSummary', () => {
    it('returns null when actual times are not both present', () => {
      expect(actualSummary(makeBlock({ actual_start_at: null }))).toBeNull();
      expect(
        actualSummary(
          makeBlock({
            actual_start_at: '2026-11-20T14:00:00+05:30',
            actual_end_at: null,
          })
        )
      ).toBeNull();
    });

    it('formats actual time with late start >= 5m', () => {
      // Planned: 14:00 - 15:00
      // Actual: 14:12 - 15:05 (53m long, 12m late)
      const b = makeBlock({
        start_at: '2026-11-20T14:00:00+05:30',
        end_at: '2026-11-20T15:00:00+05:30',
        actual_start_at: '2026-11-20T14:12:00+05:30',
        actual_end_at: '2026-11-20T15:05:00+05:30',
      });
      expect(actualSummary(b)).toBe(
        'Actual 14:12–15:05 · 53m · started 12m late'
      );
    });

    it('formats actual time with early start <= -5m', () => {
      // Planned: 14:00 - 15:00
      // Actual: 13:50 - 14:50 (60m long, 10m early)
      const b = makeBlock({
        start_at: '2026-11-20T14:00:00+05:30',
        end_at: '2026-11-20T15:00:00+05:30',
        actual_start_at: '2026-11-20T13:50:00+05:30',
        actual_end_at: '2026-11-20T14:50:00+05:30',
      });
      expect(actualSummary(b)).toBe(
        'Actual 13:50–14:50 · 1h · started 10m early'
      );
    });

    it('omits late/early label within 5 minutes', () => {
      // Started 3m late (under 5 min)
      const bLate = makeBlock({
        start_at: '2026-11-20T14:00:00+05:30',
        end_at: '2026-11-20T15:00:00+05:30',
        actual_start_at: '2026-11-20T14:03:00+05:30',
        actual_end_at: '2026-11-20T15:03:00+05:30',
      });
      expect(actualSummary(bLate)).toBe('Actual 14:03–15:03 · 1h');

      // Started 4m early (under 5 min)
      const bEarly = makeBlock({
        start_at: '2026-11-20T14:00:00+05:30',
        end_at: '2026-11-20T15:00:00+05:30',
        actual_start_at: '2026-11-20T13:56:00+05:30',
        actual_end_at: '2026-11-20T14:56:00+05:30',
      });
      expect(actualSummary(bEarly)).toBe('Actual 13:56–14:56 · 1h');
    });

    it('includes label at boundary 5 minutes', () => {
      const b5Late = makeBlock({
        start_at: '2026-11-20T14:00:00+05:30',
        end_at: '2026-11-20T15:00:00+05:30',
        actual_start_at: '2026-11-20T14:05:00+05:30',
        actual_end_at: '2026-11-20T15:05:00+05:30',
      });
      expect(actualSummary(b5Late)).toBe(
        'Actual 14:05–15:05 · 1h · started 5m late'
      );

      const b5Early = makeBlock({
        start_at: '2026-11-20T14:00:00+05:30',
        end_at: '2026-11-20T15:00:00+05:30',
        actual_start_at: '2026-11-20T13:55:00+05:30',
        actual_end_at: '2026-11-20T14:55:00+05:30',
      });
      expect(actualSummary(b5Early)).toBe(
        'Actual 13:55–14:55 · 1h · started 5m early'
      );
    });
  });

  describe('canStartBlock', () => {
    const now = Date.parse('2026-11-20T14:00:00+05:30');

    it('returns false for logged or already completed blocks', () => {
      expect(
        canStartBlock(
          makeBlock({ kind: 'logged' }),
          now,
          '2026-11-20'
        )
      ).toBe(false);
      expect(
        canStartBlock(
          makeBlock({ status: 'done' }),
          now,
          '2026-11-20'
        )
      ).toBe(false);
    });

    it('returns false for running blocks', () => {
      const b = makeBlock({
        actual_start_at: '2026-11-20T13:50:00+05:30',
        actual_end_at: null,
      });
      expect(canStartBlock(b, now, '2026-11-20')).toBe(false);
    });

    it('returns true when current', () => {
      const b = makeBlock({
        start_at: '2026-11-20T13:30:00+05:30',
        end_at: '2026-11-20T14:30:00+05:30',
      });
      expect(canStartBlock(b, now, '2026-11-20')).toBe(true);
    });

    it('returns true when starting within 15 minutes', () => {
      const b = makeBlock({
        start_at: '2026-11-20T14:10:00+05:30',
        end_at: '2026-11-20T15:10:00+05:30',
      });
      expect(canStartBlock(b, now, '2026-11-20')).toBe(true);
    });

    it('returns false when starting in 30 minutes', () => {
      const b = makeBlock({
        start_at: '2026-11-20T14:30:00+05:30',
        end_at: '2026-11-20T15:30:00+05:30',
      });
      expect(canStartBlock(b, now, '2026-11-20')).toBe(false);
    });

    it('returns true when already started earlier today and stopped', () => {
      const b = makeBlock({
        start_at: '2026-11-20T16:00:00+05:30',
        end_at: '2026-11-20T17:00:00+05:30',
        actual_start_at: '2026-11-20T11:00:00+05:30',
        actual_end_at: '2026-11-20T11:30:00+05:30',
      });
      expect(canStartBlock(b, now, '2026-11-20')).toBe(true);
    });
  });
});
