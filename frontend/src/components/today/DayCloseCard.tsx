'use client';

import React from 'react';
import { Block, DailyReview, Settings } from '@/lib/types';
import { addDays } from '@/lib/timezone';
import { Icon } from '@/components/Icon';

interface DayCloseCardProps {
  viewDate: string;
  currentDate: string;
  blocks: Block[];
  settings: Settings;
  review: DailyReview | null;
  onOpenCloseDay?: () => void;
  onOpenEveningRoutine?: () => void;
  readOnly?: boolean;
}

export function DayCloseCard({
  viewDate,
  currentDate,
  blocks,
  settings,
  review,
  onOpenCloseDay,
  onOpenEveningRoutine,
  readOnly = false,
}: DayCloseCardProps) {
  const isFuture = viewDate > currentDate;
  const isClosable =
    !isFuture && viewDate >= addDays(currentDate, -7);

  if (isFuture) return null;

  if (!review && !isClosable) {
    return (
      <div className="side-card close-card">
        <div className="close-body">
          <div className="side-card-title">
            <Icon name="moon" size={14} /> Not closed
          </div>
          <div className="side-card-sub">
            Days older than a week can&apos;t be closed.
          </div>
        </div>
      </div>
    );
  }

  const leftoverBlocks = blocks.filter((b) => b.status === 'planned');

  if (review) {
    const stars =
      '★'.repeat(review.rating || 0) + '☆'.repeat(5 - (review.rating || 0));
    const bits: string[] = [];
    if (review.count_unresolved > 0) {
      bits.push(`${review.count_unresolved} left unresolved`);
    }
    if (review.wins) {
      bits.push(`Win: ${review.wins}`);
    }

    return (
      <div className="side-card close-card is-closed">
        <div className="close-body">
          <div className="side-card-title">
            <Icon name="circleCheck" size={14} /> Day closed{' '}
            <span className="stars" aria-label={`${review.rating} of 5`}>
              {stars}
            </span>
          </div>
          <div className="side-card-sub">
            {bits.join(' · ') || 'Review saved'}
          </div>
        </div>
        {isClosable && !readOnly && onOpenCloseDay ? (
          <button
            type="button"
            className="action-btn btn-sm"
            id="btn-reclose-day"
            onClick={onOpenCloseDay}
          >
            Edit review
          </button>
        ) : null}
      </div>
    );
  }

  const closeAt = settings?.close_day_time || '22:00';
  const sub = leftoverBlocks.length
    ? `${leftoverBlocks.length} block${
        leftoverBlocks.length === 1 ? '' : 's'
      } still planned`
    : 'Rate it, note a win and a miss';

  const title =
    viewDate === currentDate ? `Close the day at ${closeAt}` : 'Close this day';

  return (
    <div className="side-card close-card">
      <div className="close-body">
        <div className="side-card-title">
          <Icon name="moon" size={14} /> {title}
        </div>
        <div className="side-card-sub">{sub}</div>
      </div>
      {!readOnly && (onOpenEveningRoutine || onOpenCloseDay) ? (
        <button
          type="button"
          className="action-btn btn-sm"
          id="btn-open-close-day"
          onClick={onOpenEveningRoutine || onOpenCloseDay}
        >
          Close day
        </button>
      ) : null}
    </div>
  );
}
