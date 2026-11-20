'use client';

import React from 'react';
import { Block, FreeGap, Settings } from '@/lib/types';
import {
  awakeWindow,
  ceilTo,
  formatSpan,
  freeGaps,
  minutesIntoDay,
  minutesToHHMM,
  nowMinutesIntoDay,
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
  onBlockAction: (block: Block, action: string) => void;
  onPlanBlock: () => void;
  onPlanInGap: (gap: FreeGap, atMin?: number) => void;
}

function nextPlannedId(blocks: Block[], now: number): number | null {
  const next = blocks.find(
    (b) => b.status === 'planned' && Date.parse(b.start_at) > now
  );
  return next ? next.id : null;
}

function upcomingGaps(
  dateStr: string,
  blocks: Block[],
  nowMin: number,
  settings: Settings
): FreeGap[] {
  const { wake, bed } = awakeWindow(settings);
  const from = Math.max(wake, ceilTo(nowMin, 15));
  return from < bed ? freeGaps(dateStr, blocks, from, bed, 45) : [];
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
}: TimelineListProps) {
  const sortedBlocks = [...blocks].sort(
    (a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)
  );
  const nowMin = nowMinutesIntoDay(viewDate, now);

  if (sortedBlocks.length === 0) {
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
        {!past ? (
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
  const gaps = upcomingGaps(viewDate, sortedBlocks, nowMin, settings);

  type TimelineItem =
    | { kind: 'block'; at: number; block: Block }
    | { kind: 'gap'; at: number; gap: FreeGap };

  const items: TimelineItem[] = [
    ...sortedBlocks.map(
      (b) =>
        ({
          kind: 'block',
          at: minutesIntoDay(viewDate, b.start_at),
          block: b,
        } as const)
    ),
    ...gaps.map((g) => ({ kind: 'gap', at: g.start, gap: g } as const)),
  ].sort((a, b) => a.at - b.at || (a.kind === 'block' ? -1 : 1));

  let nowPlaced = nowMin < 0 || nowMin > 1440;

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
                    onToggleOpen={() => onToggleBlockOpen(item.block.id)}
                    onAction={onBlockAction}
                  />
                </>
              ) : (
                <>
                  <div className="tl-time">{minutesToHHMM(item.gap.start)}</div>
                  <button
                    type="button"
                    className="tl-free"
                    onClick={() => onPlanInGap(item.gap)}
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
