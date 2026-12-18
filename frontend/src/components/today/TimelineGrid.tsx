'use client';

import React, { useRef, useState } from 'react';
import { Block, FreeGap, Settings } from '@/lib/types';
import {
  assignLanes,
  awakeWindow,
  ceilTo,
  elapsedAwakeWindow,
  formatSpan,
  freeGaps,
  logPrefill,
  minutesIntoDay,
  minutesToHHMM,
  nowMinutesIntoDay,
  slotInGap,
  visualUntrackedGaps,
} from '@/lib/today-layout';
import { BlockCard } from './BlockCard';

interface TimelineGridProps {
  viewDate: string;
  currentDate: string;
  now: number;
  blocks: Block[];
  settings: Settings;
  openBlockIds: Set<number>;
  onToggleBlockOpen: (id: number) => void;
  onBlockAction?: (block: Block, action: string) => void;
  onPlanInGap?: (gap: FreeGap, atMin?: number) => void;
  onLogTimeInGap?: (gap: FreeGap, prefill?: { start: number; end: number }) => void;
  readOnly?: boolean;
}

function nextPlannedId(blocks: Block[], now: number): number | null {
  const next = blocks.find(
    (b) => b.status === 'planned' && Date.parse(b.start_at) > now
  );
  return next ? next.id : null;
}

function freeSlotLabel(gap: FreeGap): string {
  return `Free ${minutesToHHMM(gap.start)}–${minutesToHHMM(
    gap.end
  )} · ${formatSpan(gap.end - gap.start)} · plan a block`;
}

export function TimelineGrid({
  viewDate,
  currentDate,
  now,
  blocks,
  settings,
  openBlockIds,
  onToggleBlockOpen,
  onBlockAction,
  onPlanInGap,
  onLogTimeInGap,
  readOnly = false,
}: TimelineGridProps) {
  const laneRef = useRef<HTMLDivElement | null>(null);
  const [ghostSlot, setGhostSlot] = useState<{
    start: number;
    end: number;
    visible: boolean;
  } | null>(null);
  const [hoveringGapStart, setHoveringGapStart] = useState<number | null>(null);

  const sortedBlocks = [...blocks].sort(
    (a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)
  );
  const nowMin = nowMinutesIntoDay(viewDate, now);
  const { wake, bed } = awakeWindow(settings);

  // Visible range: awake window widened to fit every block and current time
  let startMin = wake;
  let endMin = bed;
  for (const b of sortedBlocks) {
    startMin = Math.min(startMin, minutesIntoDay(viewDate, b.start_at));
    endMin = Math.max(endMin, minutesIntoDay(viewDate, b.end_at));
  }
  if (viewDate === currentDate && nowMin >= 0 && nowMin <= 1440) {
    startMin = Math.min(startMin, nowMin);
    endMin = Math.max(endMin, nowMin);
  }

  const startHour = Math.max(0, Math.floor(startMin / 60));
  const endHour = Math.min(30, Math.ceil(endMin / 60));
  const hourH = 56;
  const y = (m: number) => ((m - startHour * 60) / 60) * hourH;

  const minuteAt = (clientY: number) => {
    if (!laneRef.current) return startHour * 60;
    const rect = laneRef.current.getBoundingClientRect();
    return startHour * 60 + ((clientY - rect.top) / hourH) * 60;
  };

  // Visual untracked gaps in elapsed window (minGap 30) — split around skipped cards without cramped micro-slivers.
  const elapsed = elapsedAwakeWindow(viewDate, currentDate, nowMin, settings);
  const untracked =
    !readOnly && elapsed && elapsed.end > elapsed.start
      ? visualUntrackedGaps(viewDate, sortedBlocks, elapsed.start, elapsed.end, 30)
      : [];

  // Future free slots - none in readOnly
  let futureGaps: FreeGap[] = [];
  if (!readOnly) {
    if (viewDate === currentDate) {
      const fromGap = Math.max(wake, ceilTo(nowMin, 15));
      if (fromGap < bed) {
        futureGaps = freeGaps(viewDate, sortedBlocks, fromGap, bed, 45);
      }
    } else if (viewDate > currentDate) {
      futureGaps = freeGaps(viewDate, sortedBlocks, wake, bed, 45);
    }
  }

  const lanes = assignLanes(viewDate, sortedBlocks);
  const nextId = nextPlannedId(sortedBlocks, now);

  const hoursList: number[] = [];
  for (let h = startHour; h <= endHour; h++) {
    hoursList.push(h);
  }

  return (
    <div className="tg">
      {hoursList.map((h) => (
        <div key={h} className="tg-hour">
          <span className="tg-hour-label">{minutesToHHMM(h * 60)}</span>
        </div>
      ))}

      <div ref={laneRef} className="tg-lane">
        {untracked.map((gap) => {
          const slotH = y(gap.end) - y(gap.start);
          const compact = slotH < 26;
          const top = compact ? y(gap.start) + 1 : y(gap.start) + 2;
          const height = compact ? Math.max(12, slotH - 2) : slotH - 4;
          const label = `Untracked · ${formatSpan(gap.end - gap.start)} · log what you did`;

          return (
            <button
              key={`untracked-${gap.start}`}
              type="button"
              className={`tg-untracked${compact ? ' is-compact' : ''}`}
              style={{ top: `${top}px`, height: `${height}px` }}
              aria-label={label}
              onClick={() => {
                const prefill = logPrefill(gap.start, gap.end, nowMin);
                onLogTimeInGap?.(gap, prefill);
              }}
            >
              {label}
            </button>
          );
        })}

        {futureGaps.map((gap) => {
          const top = y(gap.start) + 2;
          const height = y(gap.end) - y(gap.start) - 4;
          const isHovering = hoveringGapStart === gap.start;
          const label = freeSlotLabel(gap);

          return (
            <button
              key={`free-${gap.start}`}
              type="button"
              className={`tg-free ${isHovering ? 'is-hovering' : ''}`}
              style={{ top: `${top}px`, height: `${height}px` }}
              aria-label={`${label}. Plans from ${minutesToHHMM(
                slotInGap(gap).start
              )}.`}
              onMouseMove={(e) => {
                const slot = slotInGap(gap, minuteAt(e.clientY));
                setGhostSlot({
                  start: slot.start,
                  end: slot.end,
                  visible: true,
                });
                setHoveringGapStart(gap.start);
              }}
              onMouseLeave={() => {
                setGhostSlot(null);
                setHoveringGapStart(null);
              }}
              onClick={(e) => {
                onPlanInGap?.(
                  gap,
                  e.detail ? minuteAt(e.clientY) : gap.start
                );
              }}
            >
              {label}
            </button>
          );
        })}

        {ghostSlot && ghostSlot.visible ? (
          <div
            className="tg-ghost is-visible"
            aria-hidden="true"
            style={{
              top: `${y(ghostSlot.start) + 2}px`,
              height: `${Math.max(
                20,
                y(ghostSlot.end) - y(ghostSlot.start) - 4
              )}px`,
            }}
          >
            {`${minutesToHHMM(ghostSlot.start)}–${minutesToHHMM(
              ghostSlot.end
            )}`}
          </div>
        ) : null}

        {sortedBlocks.map((b) => {
          const s = minutesIntoDay(viewDate, b.start_at);
          const e = minutesIntoDay(viewDate, b.end_at);
          const top = y(s) + 2;
          const height = Math.max(26, y(e) - y(s) - 4);
          const { lane: li, lanes: n } = lanes.get(b.id) || {
            lane: 0,
            lanes: 1,
          };

          const cls = ['tg-block'];
          if (height < 56) cls.push('is-short');
          if (height >= 110) cls.push('is-roomy');

          return (
            <BlockCard
              key={b.id}
              block={b}
              now={now}
              isNext={b.id === nextId}
              isOpen={openBlockIds.has(b.id)}
              readOnly={readOnly}
              extraClass={cls.join(' ')}
              style={
                {
                  top: `${top}px`,
                  height: `${height}px`,
                  left: `calc(${(li / n) * 100}% + ${li ? 3 : 0}px)`,
                  width: `calc(${100 / n}% - ${n > 1 ? 3 : 0}px)`,
                  ['--min-h' as string]: `${height}px`,
                } as React.CSSProperties
              }
              onToggleOpen={() => onToggleBlockOpen(b.id)}
              onAction={onBlockAction}
            />
          );
        })}
      </div>

      {viewDate === currentDate && nowMin >= startHour * 60 && nowMin <= endHour * 60 ? (
        <div
          className="tg-now"
          style={{ top: `${y(nowMin) - 1}px` }}
          aria-label="Now"
        />
      ) : null}
    </div>
  );
}
