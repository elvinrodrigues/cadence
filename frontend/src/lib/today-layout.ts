// Pure time/layout helpers for the Today view. No DOM, no API calls.
import type { FreeGap } from './types';
import { formatTimeKolkata } from './timezone';
export type { FreeGap };

const MIN = 60 * 1000;

export const DEFAULT_BLOCK_MIN = 60;

// Minutes since local (IST) midnight of `dateStr` for an ISO timestamp. May be <0 or >1440.
export function minutesIntoDay(dateStr: string, iso: string): number {
  const midnightUTC = Date.parse(`${dateStr}T00:00:00+05:30`);
  return Math.round((Date.parse(iso) - midnightUTC) / MIN);
}

export function nowMinutesIntoDay(dateStr: string, nowMs = Date.now()): number {
  const midnightUTC = Date.parse(`${dateStr}T00:00:00+05:30`);
  return Math.round((nowMs - midnightUTC) / MIN);
}

export function hhmmToMinutes(hhmm?: string | null, fallback = 0): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function minutesToHHMM(mins: number): string {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function formatHours(mins: number): string {
  const h = mins / 60;
  return Number.isInteger(h) ? `${h}` : h.toFixed(1);
}

export function formatSpan(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

// Settings for one day: when that day's sleep log exists, its real wake time
// replaces the target wake, so the day (untracked time, free slots) starts when you got up.
export function withActualWake(
  settings: Record<string, string> | null | undefined,
  sleepLog: { date: string; wake_at: string } | null | undefined,
  date: string
): Record<string, string> {
  const base = settings || {};
  if (!sleepLog || sleepLog.date !== date) return base;
  return { ...base, target_wake: formatTimeKolkata(sleepLog.wake_at) };
}

// Awake window in minutes-into-day. Bedtime at/after midnight extends past 1440.
export function awakeWindow(settings?: Record<string, string> | null): {
  wake: number;
  bed: number;
} {
  const wake = hhmmToMinutes(settings?.target_wake, 6 * 60 + 30);
  let bed = hhmmToMinutes(settings?.target_bedtime, 23 * 60 + 30);
  if (bed <= wake) bed += 1440;
  return { wake, bed };
}

export type BlockState =
  | 'logged'
  | 'done'
  | 'partial'
  | 'skipped'
  | 'debt'
  | 'current'
  | 'planned';

// One of: logged | done | partial | skipped | debt | current | planned
export function blockState(
  block: { status: string; kind?: string; start_at: string; end_at: string },
  nowMs = Date.now()
): BlockState {
  if (block.kind === 'logged') {
    return 'logged';
  }
  if (
    block.status === 'done' ||
    block.status === 'partial' ||
    block.status === 'skipped'
  ) {
    return block.status as BlockState;
  }
  const start = Date.parse(block.start_at);
  const end = Date.parse(block.end_at);
  if (end <= nowMs) return 'debt';
  if (start <= nowMs) return 'current';
  return 'planned';
}

export function blockMinutes(block: {
  start_at: string;
  end_at: string;
}): number {
  return Math.max(
    0,
    Math.round((Date.parse(block.end_at) - Date.parse(block.start_at)) / MIN)
  );
}

// Focus summary: partial blocks count half; skipped blocks are excluded from the plan.
// Focus now counts only blocks whose category_type is "focus" or that have no category:
// done = done planned focus blocks + half of partial + all logged focus blocks;
// planned = planned-kind focus blocks that are not skipped.
export function focusSummary(
  blocks: Array<{
    status: string;
    kind?: string;
    category_type?: string | null;
    start_at: string;
    end_at: string;
  }>
): { doneMin: number; plannedMin: number } {
  let doneMin = 0;
  let plannedMin = 0;
  for (const b of blocks) {
    if (b.category_type && b.category_type !== 'focus') {
      continue;
    }
    const mins = blockMinutes(b);
    if (b.kind === 'logged') {
      doneMin += mins;
      continue;
    }
    if (b.status === 'skipped') continue;
    plannedMin += mins;
    if (b.status === 'done') doneMin += mins;
    else if (b.status === 'partial') doneMin += mins / 2;
  }
  return { doneMin: Math.round(doneMin), plannedMin };
}

// Minutes in [from, to] covered by blocks whose status is done or partial (this includes every logged block), merging overlaps.
export function accountedMinutes(
  dateStr: string,
  blocks: Array<{ status: string; start_at: string; end_at: string }>,
  from: number,
  to: number
): number {
  if (to <= from) return 0;
  const spans = blocks
    .filter((b) => b.status === 'done' || b.status === 'partial')
    .map((b) => [
      Math.max(from, minutesIntoDay(dateStr, b.start_at)),
      Math.min(to, minutesIntoDay(dateStr, b.end_at)),
    ])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  let total = 0;
  let curStart = -1;
  let curEnd = -1;

  for (const [s, e] of spans) {
    if (curStart === -1) {
      curStart = s;
      curEnd = e;
    } else if (s <= curEnd) {
      curEnd = Math.max(curEnd, e);
    } else {
      total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }

  if (curStart !== -1) {
    total += curEnd - curStart;
  }

  return total;
}

function computeOpenGaps(
  dateStr: string,
  blocks: Array<{ status: string; start_at: string; end_at: string }>,
  from: number,
  to: number,
  minGap: number,
  coverSkipped: boolean
): FreeGap[] {
  if (to <= from) return [];

  const spans = blocks
    .filter((b) => coverSkipped || b.status !== 'skipped')
    .map((b) => [
      Math.max(from, minutesIntoDay(dateStr, b.start_at)),
      Math.min(to, minutesIntoDay(dateStr, b.end_at)),
    ])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: Array<[number, number]> = [];
  for (const [s, e] of spans) {
    if (merged.length === 0) {
      merged.push([s, e]);
    } else {
      const last = merged[merged.length - 1];
      if (s <= last[1]) {
        last[1] = Math.max(last[1], e);
      } else {
        merged.push([s, e]);
      }
    }
  }

  const gaps: FreeGap[] = [];
  let cursor = from;
  for (const [s, e] of merged) {
    if (s > cursor && s - cursor >= minGap) {
      gaps.push({ start: cursor, end: s });
    }
    cursor = Math.max(cursor, e);
    if (cursor >= to) break;
  }
  if (to - cursor >= minGap) {
    gaps.push({ start: cursor, end: to });
  }

  return gaps;
}

// Gaps in [from, to] not covered by any block except skipped ones (planned-but-unresolved blocks DO cover their time — they already show as debt). Return {start, end} in minutes.
export function untrackedGaps(
  dateStr: string,
  blocks: Array<{ status: string; start_at: string; end_at: string }>,
  from: number,
  to: number,
  minGap = 15
): FreeGap[] {
  return computeOpenGaps(dateStr, blocks, from, to, minGap, false);
}

// Visual gap overlays for timelines: splits around all rendered block cards (including skipped blocks)
// so dashed untracked boxes never paint behind or overlap skipped cards.
export function visualUntrackedGaps(
  dateStr: string,
  blocks: Array<{ status: string; start_at: string; end_at: string }>,
  from: number,
  to: number,
  minGap = 15
): FreeGap[] {
  return computeOpenGaps(dateStr, blocks, from, to, minGap, true);
}

// For a past day the whole awake window; for today [wake, min(nowMin, bed)]; for a future day null.
export function elapsedAwakeWindow(
  dateStr: string,
  today: string,
  nowMin: number,
  settings?: Record<string, string> | null
): { start: number; end: number } | null {
  if (dateStr > today) return null;
  const { wake, bed } = awakeWindow(settings);
  if (dateStr < today) {
    return { start: wake, end: bed };
  }
  return { start: wake, end: Math.min(nowMin, bed) };
}

// Free gaps (>= minGap minutes) inside [from, to], skipping time covered by blocks.
export function freeGaps(
  dateStr: string,
  blocks: Array<{ status: string; start_at: string; end_at: string }>,
  from: number,
  to: number,
  minGap = 30
): FreeGap[] {
  const spans = blocks
    .filter((b) => b.status !== 'skipped')
    .map((b) => [
      minutesIntoDay(dateStr, b.start_at),
      minutesIntoDay(dateStr, b.end_at),
    ])
    .sort((a, b) => a[0] - b[0]);

  const gaps: FreeGap[] = [];
  let cursor = from;
  for (const [s, e] of spans) {
    if (s > cursor && Math.min(s, to) - cursor >= minGap) {
      gaps.push({ start: cursor, end: Math.min(s, to) });
    }
    cursor = Math.max(cursor, e);
    if (cursor >= to) break;
  }
  if (to - cursor >= minGap) gaps.push({ start: cursor, end: to });
  return gaps;
}

// Round a minute value up to the next multiple of `step`.
export function ceilTo(mins: number, step = 15): number {
  return Math.ceil(mins / step) * step;
}

export interface LaneAssignment {
  lane: number;
  lanes: number;
}

// Assign side-by-side lanes to overlapping blocks. Returns Map(id -> {lane, lanes}).
export function assignLanes(
  dateStr: string,
  blocks: Array<{ id: number; start_at: string; end_at: string }>
): Map<number, LaneAssignment> {
  const items = blocks
    .map((b) => ({
      id: b.id,
      s: minutesIntoDay(dateStr, b.start_at),
      e: minutesIntoDay(dateStr, b.end_at),
      lane: 0,
    }))
    .sort((a, b) => a.s - b.s || b.e - a.e);

  const result = new Map<number, LaneAssignment>();
  let cluster: typeof items = [];
  let clusterEnd = -Infinity;

  const flush = () => {
    const laneEnds: number[] = [];
    for (const it of cluster) {
      let lane = laneEnds.findIndex((end) => end <= it.s);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(it.e);
      } else {
        laneEnds[lane] = it.e;
      }
      it.lane = lane;
    }
    for (const it of cluster) {
      result.set(it.id, { lane: it.lane, lanes: laneEnds.length });
    }
    cluster = [];
  };

  for (const it of items) {
    if (it.s >= clusterEnd && cluster.length) flush();
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.e);
  }
  if (cluster.length) flush();
  return result;
}

// Prefill start and end (in minutes) for logging an untracked gap or past block.
// Start rounds UP to 5 minutes (never overlaps the block before the gap).
// End rounds DOWN to 5 minutes and is never later than now rounded down.
// If that leaves less than 5 minutes, raw (unrounded) start/end are used.
export function logPrefill(
  gapStartMin: number,
  gapEndMin: number,
  nowMin: number
): { start: number; end: number } {
  const roundedStart = Math.ceil(gapStartMin / 5) * 5;
  const roundedEnd = Math.min(
    Math.floor(gapEndMin / 5) * 5,
    Math.floor(nowMin / 5) * 5
  );
  if (roundedEnd - roundedStart < 5) {
    return {
      start: Math.round(gapStartMin),
      end: Math.round(Math.min(gapEndMin, nowMin)),
    };
  }
  return { start: roundedStart, end: roundedEnd };
}

// A 1-hour slot inside `gap`, starting at `atMin` snapped to 15 minutes (or the gap start).
export function slotInGap(
  gap: { start: number; end: number },
  atMin = gap.start
): { start: number; end: number } {
  const first = ceilTo(gap.start, 15);
  const last = Math.max(first, gap.end - Math.min(DEFAULT_BLOCK_MIN, gap.end - first));
  const start = Math.min(last, Math.max(first, Math.round(atMin / 15) * 15));
  return { start, end: Math.min(gap.end, start + DEFAULT_BLOCK_MIN) };
}
