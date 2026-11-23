import { Block, CategoryType } from './types';
import { isRunning } from './actual';
import { kolkataTimeToUTC, addDays, shiftIsoByDays } from './timezone';

// Re-plan the rest of a day: shift unresolved blocks later (keeping their length and order),
// keep pinned blocks where they are, and move or drop what no longer fits before bedtime.
// Pure functions; the Today page shows the result as a preview before anything is saved.

export type ReplanChoice = 'shift' | 'pin' | 'drop' | 'tomorrow';

export interface ReplanItem {
  block: Block;
  choice: ReplanChoice;
  /** New slot for shift/pin/tomorrow; null for drop. */
  startAt: string | null;
  endAt: string | null;
  /** False when a shifted block would end after bedtime; it then goes to tomorrow. */
  fits: boolean;
  /** True when the block's time actually changes (and so counts as a move). */
  changed: boolean;
}

export interface ReplanPlan {
  items: ReplanItem[];
  /** Number of shifted blocks that don't fit and will go to tomorrow. */
  overflow: number;
}

export interface ReplanRequest {
  moves: { id: number; start_at: string; end_at: string }[];
  drops: { id: number; reason: string; note: string }[];
}

const STEP_MS = 5 * 60 * 1000;
/** A block is "behind" once its start (or a running block's planned end) is this far in the past. */
export const BEHIND_GRACE_MS = 5 * 60 * 1000;
export const DROP_NOTE = 'Dropped in re-plan';

/** Lower number = dropped first by "Make it fit". */
const TYPE_PRIORITY: Record<CategoryType, number> = {
  waste: 0,
  leisure: 1,
  social: 2,
  rest: 3,
  essential: 4,
  focus: 5,
};

function roundUpToStep(ms: number): number {
  return Math.ceil(ms / STEP_MS) * STEP_MS;
}

/** The end of the planning day in ms: bedtime on `date`, or the next morning for a bedtime after midnight. */
export function dayEndMs(date: string, bedtime: string | undefined): number {
  const bed = /^\d{2}:\d{2}$/.test(bedtime ?? '') ? (bedtime as string) : '23:30';
  const day = bed < '12:00' ? addDays(date, 1) : date;
  return Date.parse(kolkataTimeToUTC(day, bed));
}

/** Unresolved planned blocks a re-plan may change (not logged, not running), by start time. */
export function replanCandidates(blocks: Block[]): Block[] {
  return blocks
    .filter((b) => b.kind === 'planned' && b.status === 'planned' && !isRunning(b))
    .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
}

/** True when the day has slipped: a planned block's start passed unresolved, or the running block overran. */
export function isBehind(blocks: Block[], nowMs: number): boolean {
  const late = nowMs - BEHIND_GRACE_MS;
  if (blocks.some((b) => isRunning(b) && Date.parse(b.end_at) < late)) return true;
  return replanCandidates(blocks).some((b) => Date.parse(b.start_at) < late);
}

/** Where shifting starts: now (rounded up to 5 min), or after a running block that is still within its slot. */
export function replanCursor(blocks: Block[], nowMs: number): number {
  let cursor = roundUpToStep(nowMs);
  for (const b of blocks) {
    if (isRunning(b)) cursor = Math.max(cursor, Date.parse(b.end_at));
  }
  return cursor;
}

export function planReplan(
  blocks: Block[],
  nowMs: number,
  endOfDayMs: number,
  choices: Record<number, ReplanChoice> = {}
): ReplanPlan {
  const candidates = replanCandidates(blocks);
  const choiceOf = (b: Block): ReplanChoice => choices[b.id] ?? 'shift';
  const pinned = candidates
    .filter((b) => choiceOf(b) === 'pin')
    .map((b) => ({ start: Date.parse(b.start_at), end: Date.parse(b.end_at) }));

  let cursor = replanCursor(blocks, nowMs);
  // End of the last thing already occupying time (running block, then each shifted block).
  let lastEnd = Math.max(-Infinity, ...blocks.filter(isRunning).map((b) => Date.parse(b.end_at)));
  let overflow = 0;
  const items: ReplanItem[] = candidates.map((block) => {
    const choice = choiceOf(block);
    const origStart = Date.parse(block.start_at);
    const origEnd = Date.parse(block.end_at);

    if (choice === 'drop') {
      return { block, choice, startAt: null, endAt: null, fits: true, changed: true };
    }
    if (choice === 'pin') {
      return { block, choice, startAt: block.start_at, endAt: block.end_at, fits: true, changed: false };
    }
    if (choice === 'tomorrow') {
      return {
        block,
        choice,
        startAt: shiftIsoByDays(block.start_at, 1),
        endAt: shiftIsoByDays(block.end_at, 1),
        fits: true,
        changed: true,
      };
    }

    const duration = origEnd - origStart;
    // A block that started within the grace period is still on time: keep its start
    // (unless something earlier now runs into it) instead of nudging it to the next 5 minutes.
    const onTime = origStart >= nowMs - BEHIND_GRACE_MS && origStart >= lastEnd;
    let start = onTime ? origStart : Math.max(origStart, cursor);
    // Jump past pinned blocks until the slot is free (pins are sorted by start).
    for (const p of pinned) {
      if (start < p.end && start + duration > p.start) start = p.end;
    }
    const end = start + duration;
    if (end > endOfDayMs) {
      overflow++;
      return {
        block,
        choice,
        startAt: shiftIsoByDays(block.start_at, 1),
        endAt: shiftIsoByDays(block.end_at, 1),
        fits: false,
        changed: true,
      };
    }
    cursor = Math.max(cursor, end);
    lastEnd = end;
    return {
      block,
      choice,
      startAt: new Date(start).toISOString(),
      endAt: new Date(end).toISOString(),
      fits: true,
      changed: start !== origStart,
    };
  });
  return { items, overflow };
}

/**
 * "Make it fit": drop the lowest-priority shifted blocks (by category type, then latest start)
 * until everything left fits before bedtime. Returns new choices; never touches pinned blocks.
 */
export function makeItFit(
  blocks: Block[],
  nowMs: number,
  endOfDayMs: number,
  choices: Record<number, ReplanChoice> = {}
): Record<number, ReplanChoice> {
  const next = { ...choices };
  for (;;) {
    const plan = planReplan(blocks, nowMs, endOfDayMs, next);
    if (plan.overflow === 0) return next;
    const shifted = plan.items.filter((i) => i.choice === 'shift');
    if (shifted.length === 0) return next;
    shifted.sort((a, b) => {
      const pa = TYPE_PRIORITY[a.block.category_type ?? 'focus'] ?? 5;
      const pb = TYPE_PRIORITY[b.block.category_type ?? 'focus'] ?? 5;
      if (pa !== pb) return pa - pb;
      return Date.parse(b.block.start_at) - Date.parse(a.block.start_at);
    });
    next[shifted[0].block.id] = 'drop';
  }
}

/** The API request for a plan: only blocks whose time changes are moved. */
export function replanRequest(plan: ReplanPlan): ReplanRequest {
  const req: ReplanRequest = { moves: [], drops: [] };
  for (const item of plan.items) {
    if (item.choice === 'drop') {
      req.drops.push({ id: item.block.id, reason: 'priorities_changed', note: DROP_NOTE });
    } else if (item.changed && item.startAt && item.endAt) {
      req.moves.push({ id: item.block.id, start_at: item.startAt, end_at: item.endAt });
    }
  }
  return req;
}
