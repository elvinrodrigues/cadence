import { describe, it, expect } from 'vitest';
import {
  minutesIntoDay,
  awakeWindow,
  blockState,
  focusSummary,
  freeGaps,
  assignLanes,
  slotInGap,
} from './today-layout';

describe('today-layout', () => {
  it('computes minutesIntoDay across midnight correctly', () => {
    const dateStr = '2026-11-20';
    // Exactly local midnight IST
    expect(minutesIntoDay(dateStr, '2026-11-20T00:00:00+05:30')).toBe(0);
    // 09:30 IST = 9 * 60 + 30 = 570
    expect(minutesIntoDay(dateStr, '2026-11-20T09:30:00+05:30')).toBe(570);
    // 23:59 IST = 23 * 60 + 59 = 1439
    expect(minutesIntoDay(dateStr, '2026-11-20T23:59:00+05:30')).toBe(1439);
    // Past midnight into next day: 01:30 next day = 1440 + 90 = 1530
    expect(minutesIntoDay(dateStr, '2026-11-21T01:30:00+05:30')).toBe(1530);
    // Previous day: 23:00 previous day = -60
    expect(minutesIntoDay(dateStr, '2026-11-19T23:00:00+05:30')).toBe(-60);
  });

  it('computes awakeWindow with bedtime after midnight', () => {
    // Normal case: wake 07:00, bed 23:00
    const normal = awakeWindow({ target_wake: '07:00', target_bedtime: '23:00' });
    expect(normal.wake).toBe(420);
    expect(normal.bed).toBe(1380);

    // Bedtime after midnight: wake 07:00, bed 01:00 (1:00 AM)
    const late = awakeWindow({ target_wake: '07:00', target_bedtime: '01:00' });
    expect(late.wake).toBe(420);
    expect(late.bed).toBe(1500); // 1*60 + 1440
  });

  it('determines blockState for each state', () => {
    const now = Date.parse('2026-11-20T12:00:00+05:30');

    // Explicit done / partial / skipped statuses
    expect(
      blockState({ status: 'done', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' }, now)
    ).toBe('done');

    expect(
      blockState({ status: 'partial', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' }, now)
    ).toBe('partial');

    expect(
      blockState({ status: 'skipped', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' }, now)
    ).toBe('skipped');

    // Planned block that ended in the past: debt
    expect(
      blockState({ status: 'planned', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' }, now)
    ).toBe('debt');

    // Planned block currently active: current
    expect(
      blockState({ status: 'planned', start_at: '2026-11-20T11:30:00+05:30', end_at: '2026-11-20T12:30:00+05:30' }, now)
    ).toBe('current');

    // Planned block in the future: planned
    expect(
      blockState({ status: 'planned', start_at: '2026-11-20T14:00:00+05:30', end_at: '2026-11-20T15:00:00+05:30' }, now)
    ).toBe('planned');
  });

  it('computes focusSummary counting partial as half and excluding skipped', () => {
    const blocks = [
      { status: 'done', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' }, // 60 min -> done 60, plan 60
      { status: 'partial', start_at: '2026-11-20T10:00:00+05:30', end_at: '2026-11-20T11:00:00+05:30' }, // 60 min -> done 30, plan 60
      { status: 'skipped', start_at: '2026-11-20T11:00:00+05:30', end_at: '2026-11-20T12:00:00+05:30' }, // 60 min -> skipped, excluded
      { status: 'planned', start_at: '2026-11-20T14:00:00+05:30', end_at: '2026-11-20T15:00:00+05:30' }, // 60 min -> done 0, plan 60
    ];

    const summary = focusSummary(blocks);
    expect(summary.plannedMin).toBe(180);
    expect(summary.doneMin).toBe(90);
  });

  it('computes freeGaps with skipped blocks ignored and minGap respected', () => {
    const dateStr = '2026-11-20';
    const blocks = [
      // 09:00 - 10:00 (540 - 600)
      { status: 'done', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' },
      // 10:30 - 11:30 (skipped -> ignored!)
      { status: 'skipped', start_at: '2026-11-20T10:30:00+05:30', end_at: '2026-11-20T11:30:00+05:30' },
      // 12:00 - 13:00 (720 - 780)
      { status: 'planned', start_at: '2026-11-20T12:00:00+05:30', end_at: '2026-11-20T13:00:00+05:30' },
      // 13:10 - 13:20 (790 - 800) -> gap 780 to 790 is 10 mins < minGap 30, should be omitted
      { status: 'planned', start_at: '2026-11-20T13:10:00+05:30', end_at: '2026-11-20T13:20:00+05:30' },
    ];

    const gaps = freeGaps(dateStr, blocks, 420, 900, 30);
    // Gap 1: from 420 (07:00) to 540 (09:00) -> 120 mins >= 30
    // Gap 2: from 600 (10:00) to 720 (12:00) -> 120 mins >= 30 (skipped block 10:30-11:30 was ignored)
    // Between 780 and 790 -> 10 mins < 30 -> ignored
    // Gap 3: from 800 (13:20) to 900 (15:00) -> 100 mins >= 30
    expect(gaps).toEqual([
      { start: 420, end: 540 },
      { start: 600, end: 720 },
      { start: 800, end: 900 },
    ]);
  });

  it('assigns lanes for 3 overlapping blocks', () => {
    const dateStr = '2026-11-20';
    const blocks = [
      { id: 1, start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T11:00:00+05:30' },
      { id: 2, start_at: '2026-11-20T10:00:00+05:30', end_at: '2026-11-20T12:00:00+05:30' },
      { id: 3, start_at: '2026-11-20T10:30:00+05:30', end_at: '2026-11-20T11:30:00+05:30' },
    ];

    const lanes = assignLanes(dateStr, blocks);
    expect(lanes.size).toBe(3);
    const b1 = lanes.get(1);
    const b2 = lanes.get(2);
    const b3 = lanes.get(3);

    expect(b1?.lanes).toBe(3);
    expect(b2?.lanes).toBe(3);
    expect(b3?.lanes).toBe(3);

    // Each block should have a distinct lane
    const assignedLanes = new Set([b1?.lane, b2?.lane, b3?.lane]);
    expect(assignedLanes.size).toBe(3);
    expect(assignedLanes.has(0)).toBe(true);
    expect(assignedLanes.has(1)).toBe(true);
    expect(assignedLanes.has(2)).toBe(true);
  });

  describe('slotInGap cases', () => {
    it('gap 11:15–23:00 click at 18:02 → 18:00–19:00', () => {
      const gap = { start: 11 * 60 + 15, end: 23 * 60 }; // 675 to 1380
      const atMin = 18 * 60 + 2; // 1082
      const slot = slotInGap(gap, atMin);
      expect(slot).toEqual({ start: 18 * 60, end: 19 * 60 }); // 1080 to 1140
    });

    it('gap 11:15–23:00 click at 22:50 → 22:00–23:00', () => {
      const gap = { start: 11 * 60 + 15, end: 23 * 60 }; // 675 to 1380
      const atMin = 22 * 60 + 50; // 1370
      const slot = slotInGap(gap, atMin);
      expect(slot).toEqual({ start: 22 * 60, end: 23 * 60 }); // 1320 to 1380
    });

    it('gap 11:15–23:00 click at 10:00 → 11:15–12:15', () => {
      const gap = { start: 11 * 60 + 15, end: 23 * 60 }; // 675 to 1380
      const atMin = 10 * 60; // 600
      const slot = slotInGap(gap, atMin);
      expect(slot).toEqual({ start: 11 * 60 + 15, end: 12 * 60 + 15 }); // 675 to 735
    });

    it('gap 15:00–15:45 click 15:30 → 15:00–15:45', () => {
      const gap = { start: 15 * 60, end: 15 * 60 + 45 }; // 900 to 945
      const atMin = 15 * 60 + 30; // 930
      const slot = slotInGap(gap, atMin);
      expect(slot).toEqual({ start: 15 * 60, end: 15 * 60 + 45 }); // 900 to 945
    });
  });
});
