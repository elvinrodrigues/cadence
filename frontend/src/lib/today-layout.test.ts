import { describe, it, expect } from 'vitest';
import {
  minutesIntoDay,
  awakeWindow,
  blockState,
  focusSummary,
  freeGaps,
  assignLanes,
  slotInGap,
  accountedMinutes,
  untrackedGaps,
  visualUntrackedGaps,
  elapsedAwakeWindow,
  logPrefill,
  withActualWake,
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

  it('determines blockState for each state including logged', () => {
    const now = Date.parse('2026-11-20T12:00:00+05:30');

    // Kind logged always returns logged regardless of times or status
    expect(
      blockState(
        {
          kind: 'logged',
          status: 'done',
          start_at: '2026-11-20T09:00:00+05:30',
          end_at: '2026-11-20T10:00:00+05:30',
        },
        now
      )
    ).toBe('logged');

    // Explicit done / partial / skipped statuses
    expect(
      blockState(
        {
          status: 'done',
          start_at: '2026-11-20T09:00:00+05:30',
          end_at: '2026-11-20T10:00:00+05:30',
        },
        now
      )
    ).toBe('done');

    expect(
      blockState(
        {
          status: 'partial',
          start_at: '2026-11-20T09:00:00+05:30',
          end_at: '2026-11-20T10:00:00+05:30',
        },
        now
      )
    ).toBe('partial');

    expect(
      blockState(
        {
          status: 'skipped',
          start_at: '2026-11-20T09:00:00+05:30',
          end_at: '2026-11-20T10:00:00+05:30',
        },
        now
      )
    ).toBe('skipped');

    // Planned block that ended in the past: debt
    expect(
      blockState(
        {
          status: 'planned',
          start_at: '2026-11-20T09:00:00+05:30',
          end_at: '2026-11-20T10:00:00+05:30',
        },
        now
      )
    ).toBe('debt');

    // Planned block currently active: current
    expect(
      blockState(
        {
          status: 'planned',
          start_at: '2026-11-20T11:30:00+05:30',
          end_at: '2026-11-20T12:30:00+05:30',
        },
        now
      )
    ).toBe('current');

    // Planned block in the future: planned
    expect(
      blockState(
        {
          status: 'planned',
          start_at: '2026-11-20T14:00:00+05:30',
          end_at: '2026-11-20T15:00:00+05:30',
        },
        now
      )
    ).toBe('planned');
  });

  it('computes focusSummary filtering by category_type and handling logged blocks', () => {
    const blocks = [
      // Focus done block (60 min) -> done 60, plan 60
      {
        category_type: 'focus',
        status: 'done',
        start_at: '2026-11-20T09:00:00+05:30',
        end_at: '2026-11-20T10:00:00+05:30',
      },
      // Uncategorized partial block (counts as focus, 60 min) -> done 30, plan 60
      {
        status: 'partial',
        start_at: '2026-11-20T10:00:00+05:30',
        end_at: '2026-11-20T11:00:00+05:30',
      },
      // Non-focus done block (essential, 60 min) -> ignored
      {
        category_type: 'essential',
        status: 'done',
        start_at: '2026-11-20T11:00:00+05:30',
        end_at: '2026-11-20T12:00:00+05:30',
      },
      // Focus skipped block -> excluded
      {
        category_type: 'focus',
        status: 'skipped',
        start_at: '2026-11-20T12:00:00+05:30',
        end_at: '2026-11-20T13:00:00+05:30',
      },
      // Logged focus block (45 min) -> done 45, NOT added to plan
      {
        category_type: 'focus',
        kind: 'logged',
        status: 'done',
        start_at: '2026-11-20T13:00:00+05:30',
        end_at: '2026-11-20T13:45:00+05:30',
      },
      // Planned focus block (60 min) -> done 0, plan 60
      {
        category_type: 'focus',
        status: 'planned',
        start_at: '2026-11-20T14:00:00+05:30',
        end_at: '2026-11-20T15:00:00+05:30',
      },
    ];

    const summary = focusSummary(blocks);
    // plan = 60 (first) + 60 (second) + 60 (last) = 180
    expect(summary.plannedMin).toBe(180);
    // done = 60 (first) + 30 (second) + 45 (logged) = 135
    expect(summary.doneMin).toBe(135);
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
    expect(gaps).toEqual([
      { start: 420, end: 540 },
      { start: 600, end: 720 },
      { start: 800, end: 900 },
    ]);
  });

  describe('accountedMinutes', () => {
    const dateStr = '2026-11-20';

    it('merges overlapping blocks correctly', () => {
      const blocks = [
        // 09:00 - 10:30 (540 - 630) = 90 min
        { status: 'done', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:30:00+05:30' },
        // 10:00 - 11:00 (600 - 660) overlaps -> union is 540 - 660 = 120 min
        { status: 'done', start_at: '2026-11-20T10:00:00+05:30', end_at: '2026-11-20T11:00:00+05:30' },
      ];
      expect(accountedMinutes(dateStr, blocks, 500, 700)).toBe(120);
    });

    it('excludes skipped and debt/planned blocks, includes partial and logged', () => {
      const blocks = [
        // Done: 09:00 - 10:00 (540 - 600) -> 60 min
        { status: 'done', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' },
        // Skipped: 10:00 - 11:00 -> excluded
        { status: 'skipped', start_at: '2026-11-20T10:00:00+05:30', end_at: '2026-11-20T11:00:00+05:30' },
        // Debt (planned in past): 11:00 - 12:00 -> excluded from accounted
        { status: 'planned', start_at: '2026-11-20T11:00:00+05:30', end_at: '2026-11-20T12:00:00+05:30' },
        // Partial: 12:00 - 13:00 (720 - 780) -> included (covers span) -> 60 min
        { status: 'partial', start_at: '2026-11-20T12:00:00+05:30', end_at: '2026-11-20T13:00:00+05:30' },
      ];
      // Total = 60 + 60 = 120 min
      expect(accountedMinutes(dateStr, blocks, 500, 800)).toBe(120);
    });

    it('clips to from/to window', () => {
      const blocks = [
        // 08:00 - 10:00 (480 - 600)
        { status: 'done', start_at: '2026-11-20T08:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' },
      ];
      // Window is 540 to 660 (09:00 to 11:00) -> clipped to 540..600 = 60 min
      expect(accountedMinutes(dateStr, blocks, 540, 660)).toBe(60);
    });
  });

  describe('untrackedGaps', () => {
    const dateStr = '2026-11-20';

    it('merges overlapping blocks and drops gaps shorter than minGap', () => {
      const blocks = [
        // 09:00 - 10:00 (540 - 600)
        { status: 'done', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' },
        // 10:10 - 11:00 (610 - 660) -> gap 600-610 is 10 min < minGap 15 -> dropped
        { status: 'done', start_at: '2026-11-20T10:10:00+05:30', end_at: '2026-11-20T11:00:00+05:30' },
        // 11:30 - 12:00 (690 - 720) -> gap 660-690 is 30 min >= 15 -> kept
        { status: 'done', start_at: '2026-11-20T11:30:00+05:30', end_at: '2026-11-20T12:00:00+05:30' },
      ];
      // Window: 540 to 720
      const gaps = untrackedGaps(dateStr, blocks, 540, 720, 15);
      expect(gaps).toEqual([{ start: 660, end: 690 }]);
    });

    it('skipped blocks do not count as covering time, leaving gaps untracked', () => {
      const blocks = [
        // 09:00 - 10:00 (540 - 600) done
        { status: 'done', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' },
        // 10:00 - 11:00 (600 - 660) skipped -> does NOT cover time
        { status: 'skipped', start_at: '2026-11-20T10:00:00+05:30', end_at: '2026-11-20T11:00:00+05:30' },
        // 11:00 - 12:00 (660 - 720) done
        { status: 'done', start_at: '2026-11-20T11:00:00+05:30', end_at: '2026-11-20T12:00:00+05:30' },
      ];
      const gaps = untrackedGaps(dateStr, blocks, 540, 720, 15);
      expect(gaps).toEqual([{ start: 600, end: 660 }]);
    });

    it('debt blocks cover their span in untrackedGaps', () => {
      const blocks = [
        // Debt block (status planned): 09:00 - 10:00 (540 - 600) -> covers time!
        { status: 'planned', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' },
      ];
      // In window 540 - 600, covered by the debt block -> no untracked gaps
      const gaps = untrackedGaps(dateStr, blocks, 540, 600, 15);
      expect(gaps).toEqual([]);
    });

    it('visualUntrackedGaps splits around skipped blocks so cards never overlap', () => {
      const blocks = [
        { status: 'done', start_at: '2026-11-20T09:00:00+05:30', end_at: '2026-11-20T10:00:00+05:30' },
        { status: 'skipped', start_at: '2026-11-20T10:30:00+05:30', end_at: '2026-11-20T11:30:00+05:30' },
        { status: 'done', start_at: '2026-11-20T12:00:00+05:30', end_at: '2026-11-20T13:00:00+05:30' },
      ];
      expect(visualUntrackedGaps(dateStr, blocks, 540, 780, 15)).toEqual([
        { start: 600, end: 630 },
        { start: 690, end: 720 },
      ]);
    });
  });

  describe('elapsedAwakeWindow', () => {
    const settings = { target_wake: '07:00', target_bedtime: '23:00' }; // 420 to 1380

    it('returns whole awake window for a past day', () => {
      const window = elapsedAwakeWindow('2026-11-19', '2026-11-20', 600, settings);
      expect(window).toEqual({ start: 420, end: 1380 });
    });

    it('returns null for a future day', () => {
      const window = elapsedAwakeWindow('2026-11-21', '2026-11-20', 600, settings);
      expect(window).toBeNull();
    });

    it('returns [wake, min(nowMin, bed)] for today', () => {
      // 10:00 AM (600) -> [420, 600]
      const morning = elapsedAwakeWindow('2026-11-20', '2026-11-20', 600, settings);
      expect(morning).toEqual({ start: 420, end: 600 });

      // Late night past bed: 1400 -> clipped to bed (1380)
      const late = elapsedAwakeWindow('2026-11-20', '2026-11-20', 1400, settings);
      expect(late).toEqual({ start: 420, end: 1380 });
    });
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

    const assignedLanes = new Set([b1?.lane, b2?.lane, b3?.lane]);
    expect(assignedLanes.size).toBe(3);
    expect(assignedLanes.has(0)).toBe(true);
    expect(assignedLanes.has(1)).toBe(true);
    expect(assignedLanes.has(2)).toBe(true);
  });

  describe('slotInGap cases', () => {
    it('gap 11:15–23:00 click at 18:02 → 18:00–19:00', () => {
      const gap = { start: 11 * 60 + 15, end: 23 * 60 };
      const atMin = 18 * 60 + 2;
      const slot = slotInGap(gap, atMin);
      expect(slot).toEqual({ start: 18 * 60, end: 19 * 60 });
    });

    it('gap 11:15–23:00 click at 22:50 → 22:00–23:00', () => {
      const gap = { start: 11 * 60 + 15, end: 23 * 60 };
      const atMin = 22 * 60 + 50;
      const slot = slotInGap(gap, atMin);
      expect(slot).toEqual({ start: 22 * 60, end: 23 * 60 });
    });

    it('gap 11:15–23:00 click at 10:00 → 11:15–12:15', () => {
      const gap = { start: 11 * 60 + 15, end: 23 * 60 };
      const atMin = 10 * 60;
      const slot = slotInGap(gap, atMin);
      expect(slot).toEqual({ start: 11 * 60 + 15, end: 12 * 60 + 15 });
    });

    it('gap 15:00–15:45 click 15:30 → 15:00–15:45', () => {
      const gap = { start: 15 * 60, end: 15 * 60 + 45 };
      const atMin = 15 * 60 + 30;
      const slot = slotInGap(gap, atMin);
      expect(slot).toEqual({ start: 15 * 60, end: 15 * 60 + 45 });
    });
  });

  describe('logPrefill', () => {
    it('rounds start up to 5 min and end down to 5 min when well within bounds', () => {
      // 09:00 (540) to 10:00 (600), now is 12:00 (720)
      expect(logPrefill(540, 600, 720)).toEqual({ start: 540, end: 600 });
      // 09:02 (542) rounds up to 09:05 (545); 10:00 (600) stays 600
      expect(logPrefill(542, 600, 720)).toEqual({ start: 545, end: 600 });
      // 09:05 (545) stays 545; 10:04 (604) rounds down to 10:00 (600)
      expect(logPrefill(545, 604, 720)).toEqual({ start: 545, end: 600 });
    });

    it('end is never later than now rounded down', () => {
      // Observed bug: 16:44 (1004) -> nearest 5 min was 16:45 (1005).
      // With logPrefill, now 16:44 (1004) rounds down to 16:40 (1000).
      // Gap is 16:00 (960) to 17:00 (1020).
      const res = logPrefill(960, 1020, 1004);
      expect(res).toEqual({ start: 960, end: 1000 });
      expect(res.end).toBeLessThanOrEqual(Math.floor(1004 / 5) * 5);
    });

    it('uses raw start/end if rounded interval leaves less than 5 minutes', () => {
      // 09:02 (542) to 09:06 (546): ceil is 545, floor is 545 -> diff is 0 < 5
      expect(logPrefill(542, 546, 720)).toEqual({ start: 542, end: 546 });
      // Gap 09:00 (540) to 09:04 (544) with now at 09:03 (543):
      // ceil is 540, floor is 540 -> diff 0 < 5 -> raw start 540, raw end clipped to now (543)
      expect(logPrefill(540, 544, 543)).toEqual({ start: 540, end: 543 });
    });
  });
});

describe('withActualWake', () => {
  const settings = { target_wake: '06:30', target_bedtime: '23:30' };
  const log = { date: '2026-11-23', wake_at: '2026-11-23T05:40:00Z' }; // 11:10 IST

  it('starts the day at the logged wake time', () => {
    const s = withActualWake(settings, log, '2026-11-23');
    expect(s.target_wake).toBe('11:10');
    expect(awakeWindow(s).wake).toBe(11 * 60 + 10);
    expect(s.target_bedtime).toBe('23:30');
  });

  it('keeps the target wake without a log for that day', () => {
    expect(withActualWake(settings, null, '2026-11-23').target_wake).toBe('06:30');
    expect(withActualWake(settings, log, '2026-11-24').target_wake).toBe('06:30');
  });
});
