'use client';

import React from 'react';
import { Block, FreeGap, Settings } from '@/lib/types';
import {
  awakeWindow,
  ceilTo,
  elapsedAwakeWindow,
  formatSpan,
  freeGaps,
  logPrefill,
  minutesIntoDay,
  minutesToHHMM,
  nowMinutesIntoDay,
  visualUntrackedGaps,
} from '@/lib/today-layout';
import { formatTimeKolkata } from '@/lib/timezone';
import { Icon } from '@/components/Icon';
import { BlockCard } from './BlockCard';

interface TimelineListProps {
  viewDate: string;
  currentDate: string;
  now: number;
  blocks: Block[];
  settings: Settings;
  openBlockIds: Set<number>;
  onToggleBlockOpen: (id: number) => void;
  onBlockAction?: (block: Block, action: string) => void;
  onPlanBlock?: () => void;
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

export function TimelineList({
  viewDate,
  currentDate,
  now,
  blocks,
  settings,
  openBlockIds,
  onToggleBlockOpen,
  onBlockAction,
  onPlanBlock,
  onPlanInGap,
  onLogTimeInGap,
  readOnly = false,
}: TimelineListProps) {
  const sortedBlocks = [...blocks].sort(
    (a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)
  );
  const nowMin = nowMinutesIntoDay(viewDate, now);
  const { wake, bed } = awakeWindow(settings);

  // Visual untracked gaps in elapsed window (minGap 15) — split around skipped cards so list items never overlap skipped intervals.
  const elapsed = elapsedAwakeWindow(viewDate, currentDate, nowMin, settings);
  const untracked =
    !readOnly && elapsed && elapsed.end > elapsed.start
      ? visualUntrackedGaps(viewDate, sortedBlocks, elapsed.start, elapsed.end, 15)
      : [];

  // Future free slots (minGap 45) - none in readOnly
  let futureSlots: FreeGap[] = [];
  if (!readOnly) {
    if (viewDate === currentDate) {
      const from = Math.max(wake, ceilTo(nowMin, 15));
      if (from < bed) {
        futureSlots = freeGaps(viewDate, sortedBlocks, from, bed, 45);
      }
    } else if (viewDate > currentDate) {
      futureSlots = freeGaps(viewDate, sortedBlocks, wake, bed, 45);
    }
  }

  if (sortedBlocks.length === 0 && untracked.length === 0) {
    const past = viewDate < currentDate;
    return (
      <div className="empty-state">
        <h3 className="empty-title">
          {past
            ? 'Nothing was planned'
            : viewDate === currentDate
            ? 'Plan your first block'
            : 'Nothing planned yet'}
        </h3>
        <p className="empty-desc">
          {past
            ? 'No blocks on this day.'
            : '45–120 minutes, a verb and an outcome. Unfinished blocks become debt.'}
        </p>
        {!past && !readOnly && onPlanBlock ? (
          <button
            type="button"
            className="btn-primary"
            id="empty-plan-btn"
            onClick={onPlanBlock}
          >
            <Icon name="plus" size={16} /> Plan block
          </button>
        ) : null}
      </div>
    );
  }

  const nextId = nextPlannedId(sortedBlocks, now);

  type TimelineItem =
    | { kind: 'block'; at: number; block: Block }
    | { kind: 'untracked'; at: number; gap: FreeGap }
    | { kind: 'free'; at: number; gap: FreeGap };

  const items: TimelineItem[] = [
    ...sortedBlocks.map(
      (b) =>
        ({
          kind: 'block',
          at: minutesIntoDay(viewDate, b.start_at),
          block: b,
        } as const)
    ),
    ...untracked.map((g) => ({ kind: 'untracked', at: g.start, gap: g } as const)),
    ...futureSlots.map((g) => ({ kind: 'free', at: g.start, gap: g } as const)),
  ].sort((a, b) => a.at - b.at || (a.kind === 'block' ? -1 : 1));

  let nowPlaced = nowMin < 0 || nowMin > 1440 || viewDate !== currentDate;

  return (
    <div className="tl-list">
      {items.map((item, idx) => {
        const renderNowBefore = !nowPlaced && item.at > nowMin;
        if (renderNowBefore) {
          nowPlaced = true;
        }

        return (
          <React.Fragment key={idx}>
            {renderNowBefore ? (
              <div className="tl-now" aria-label="Now">
                <span className="tl-now-time">{minutesToHHMM(nowMin)}</span>
                <span className="tl-now-line" />
              </div>
            ) : null}

            <div className="tl-row">
              {item.kind === 'block' ? (
                <>
                  <div className="tl-time">
                    {formatTimeKolkata(item.block.start_at)}
                  </div>
                  <BlockCard
                    block={item.block}
                    now={now}
                    isNext={item.block.id === nextId}
                    isOpen={openBlockIds.has(item.block.id)}
                    readOnly={readOnly}
                    onToggleOpen={() => onToggleBlockOpen(item.block.id)}
                    onAction={onBlockAction}
                  />
                </>
              ) : item.kind === 'untracked' ? (
                <>
                  <div className="tl-time">{minutesToHHMM(item.gap.start)}</div>
                  <button
                    type="button"
                    className="tl-untracked"
                    onClick={() => {
                      const prefill = logPrefill(item.gap.start, item.gap.end, nowMin);
                      onLogTimeInGap?.(item.gap, prefill);
                    }}
                  >
                    Untracked · {formatSpan(item.gap.end - item.gap.start)} · log what you did
                  </button>
                </>
              ) : (
                <>
                  <div className="tl-time">{minutesToHHMM(item.gap.start)}</div>
                  <button
                    type="button"
                    className="tl-free"
                    onClick={() => onPlanInGap?.(item.gap)}
                  >
                    Free · {formatSpan(item.gap.end - item.gap.start)} · plan a
                    block
                  </button>
                </>
              )}
            </div>
          </React.Fragment>
        );
      })}

      {!nowPlaced ? (
        <div className="tl-now" aria-label="Now">
          <span className="tl-now-time">{minutesToHHMM(nowMin)}</span>
          <span className="tl-now-line" />
        </div>
      ) : null}
    </div>
  );
}
