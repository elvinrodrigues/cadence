// Pure time/layout helpers for the Today view. No DOM, no API calls.
import type { FreeGap } from './types';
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

// Awake window in minutes-into-day. Bedtime at/after midnight extends past 1440.
export function awakeWindow(settings?: Record<string, string> | null): {
  wake: number;
  bed: number;
} {
  const wake = hhmmToMinutes(settings?.target_wake, 7 * 60);
  let bed = hhmmToMinutes(settings?.target_bedtime, 23 * 60);
  if (bed <= wake) bed += 1440;
  return { wake, bed };
}

export type BlockState =
  | 'done'
  | 'partial'
  | 'skipped'
  | 'debt'
  | 'current'
  | 'planned';

// One of: done | partial | skipped | debt | current | planned
export function blockState(
  block: { status: string; start_at: string; end_at: string },
  nowMs = Date.now()
): BlockState {
  if (
    block.status === 'done' ||
    block.status === 'partial' ||
    block.status === 'skipped'
  ) {
    return block.status;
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
export function focusSummary(
  blocks: Array<{ status: string; start_at: string; end_at: string }>
): { doneMin: number; plannedMin: number } {
  let doneMin = 0;
  let plannedMin = 0;
  for (const b of blocks) {
    const mins = blockMinutes(b);
    if (b.status === 'skipped') continue;
    plannedMin += mins;
    if (b.status === 'done') doneMin += mins;
    else if (b.status === 'partial') doneMin += mins / 2;
  }
  return { doneMin: Math.round(doneMin), plannedMin };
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
