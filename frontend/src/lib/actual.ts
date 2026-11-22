import { Block } from './types';
import { formatTimeKolkata, dateInKolkata } from './timezone';
import { formatSpan } from './today-layout';

export function isRunning(block?: Block | null): boolean {
  return Boolean(block && block.actual_start_at && !block.actual_end_at);
}

export function elapsedMs(
  block?: Block | null,
  nowMs: number = Date.now()
): number {
  if (!block || !block.actual_start_at) return 0;
  const start = Date.parse(block.actual_start_at);
  if (Number.isNaN(start)) return 0;
  const end = block.actual_end_at ? Date.parse(block.actual_end_at) : nowMs;
  if (Number.isNaN(end)) return 0;
  return Math.max(0, end - start);
}

export function formatClock(ms: number): string {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const paddedSecs = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${paddedSecs}`;
  }
  return `${String(mins).padStart(2, '0')}:${paddedSecs}`;
}

export function actualSummary(block: Block): string | null {
  if (!block.actual_start_at || !block.actual_end_at) {
    return null;
  }
  const actualStartMs = Date.parse(block.actual_start_at);
  const actualEndMs = Date.parse(block.actual_end_at);
  if (Number.isNaN(actualStartMs) || Number.isNaN(actualEndMs)) {
    return null;
  }
  const timeRange = `${formatTimeKolkata(block.actual_start_at)}–${formatTimeKolkata(block.actual_end_at)}`;
  const durMin = Math.round(Math.max(0, actualEndMs - actualStartMs) / 60000);
  const span = formatSpan(durMin);

  let delaySuffix = '';
  const plannedStartMs = Date.parse(block.start_at);
  if (!Number.isNaN(plannedStartMs)) {
    const delayMin = Math.round((actualStartMs - plannedStartMs) / 60000);
    if (delayMin >= 5) {
      delaySuffix = ` · started ${delayMin}m late`;
    } else if (delayMin <= -5) {
      delaySuffix = ` · started ${Math.abs(delayMin)}m early`;
    }
  }

  return `Actual ${timeRange} · ${span}${delaySuffix}`;
}

export function canStartBlock(
  block: Block,
  nowMs: number = Date.now(),
  todayDateStr?: string
): boolean {
  if (block.kind === 'logged') return false;
  if (block.status !== 'planned') return false;
  if (isRunning(block)) return false;

  const startMs = Date.parse(block.start_at);
  if (Number.isNaN(startMs)) return false;

  // Already started earlier today (has a previous actual start)
  if (block.actual_start_at) return true;

  // Currently scheduled window
  const endMs = Date.parse(block.end_at);
  if (!Number.isNaN(endMs) && startMs <= nowMs && nowMs < endMs) {
    return true;
  }

  // Starts within 15 minutes
  if (startMs > nowMs && startMs - nowMs <= 15 * 60 * 1000) {
    return true;
  }

  // Already started earlier today according to planned schedule
  if (todayDateStr) {
    const blockDate = dateInKolkata(block.start_at);
    if (blockDate === todayDateStr && startMs <= nowMs) {
      return true;
    }
  }

  return false;
}
