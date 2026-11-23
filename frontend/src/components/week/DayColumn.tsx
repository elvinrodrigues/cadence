'use client';

import React from 'react';
import { Block, DayWorkload, Task } from '@/lib/types';
import { formatDateFriendly, TIMEZONE } from '@/lib/timezone';
import { Icon } from '@/components/Icon';
import { WeekBlock } from './WeekBlock';

interface DayColumnProps {
  day: DayWorkload;
  currentDate: string;
  tasksDue?: Task[];
  now: number;
  openBlockIds: Set<number>;
  onOpenDay: (date: string) => void;
  onAddBlock?: (date: string) => void;
  onToggleBlockOpen: (id: number) => void;
  onBlockAction?: (block: Block, action: string) => void;
  partnerDay?: DayWorkload | null;
  partnerLabel?: string;
  readOnly?: boolean;
}

export function DayColumn({
  day,
  currentDate,
  tasksDue,
  now,
  openBlockIds,
  onOpenDay,
  onAddBlock,
  onToggleBlockOpen,
  onBlockAction,
  partnerDay = null,
  partnerLabel = 'Partner',
  readOnly = false,
}: DayColumnProps) {
  const isToday = day.date === currentDate;
  const isPast = day.date < currentDate;
  const noon = new Date(`${day.date}T12:00:00+05:30`);
  const dow = new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    weekday: 'short',
  }).format(noon);
  const dayNum = new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    day: 'numeric',
  }).format(noon);

  const focus = day.focus_hours || 0;
  const load = Math.min(100, (focus / 6) * 100);
  const overlapIds = new Set(day.overlapping_block_ids || []);
  const blocks = [...(day.blocks || [])].sort(
    (a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)
  );

  return (
    <section
      className={`day-column ${isToday ? 'is-today' : ''} ${
        isPast ? 'is-past' : ''
      }`}
      aria-label={formatDateFriendly(day.date)}
    >
      <header className="day-head">
        <button
          type="button"
          className="day-name-link"
          data-open-day
          title="Open this day"
          onClick={() => onOpenDay(day.date)}
        >
          <span className="day-date">
            <span className="day-dow">{dow}</span>
            <span className="day-num">{dayNum}</span>
          </span>
        </button>
        <span className="day-focus" title="Focus hours">
          {focus ? `${focus.toFixed(1).replace('.0', '')}h` : ''}
        </span>
      </header>

      <div
        className={`day-load ${day.has_focus_warning ? 'is-over' : ''}`}
        role="img"
        aria-label={`${focus.toFixed(1)} of 6 focus hours`}
      >
        <span style={{ width: `${load}%` }} />
      </div>

      {day.has_focus_warning || day.has_buffer_warning || overlapIds.size > 0 ? (
        <div className="day-notes">
          {day.has_focus_warning ? (
            <span className="day-note is-danger">Over 6h of focus</span>
          ) : null}
          {day.has_buffer_warning ? (
            <span className="day-note is-warn">Under 20% free time</span>
          ) : null}
          {overlapIds.size > 0 ? (
            <span className="day-note is-warn">Overlapping blocks</span>
          ) : null}
        </div>
      ) : null}

      {tasksDue && tasksDue.length > 0 ? (
        <div
          className="day-due-tasks"
          style={{ display: 'flex', flexWrap: 'wrap', gap: '3px' }}
        >
          {tasksDue.map((t) => {
            const isOverdue =
              t.status === 'open' && t.due_date !== null && t.due_date < currentDate;
            const isDone = t.status === 'done';
            const displayTitle = t.category_private
              ? t.category_name || 'Private'
              : t.title;

            return (
              <span
                key={t.id}
                className={`due-chip ${isOverdue ? 'is-overdue' : ''} ${
                  isDone ? 'is-done' : ''
                }`}
                title={displayTitle}
              >
                {displayTitle}
              </span>
            );
          })}
        </div>
      ) : null}

      {partnerDay ? (
        <div className="day-both-lanes">
          <div className="day-lane day-lane-mine">
            <div className="day-lane-header">You</div>
            <div className="day-blocks">
              {blocks.length === 0 ? (
                <div className="day-empty">
                  {isPast ? 'Nothing logged' : 'Nothing planned'}
                </div>
              ) : (
                blocks.map((b) => (
                  <WeekBlock
                    key={b.id}
                    block={b}
                    now={now}
                    overlaps={overlapIds.has(b.id)}
                    isOpen={openBlockIds.has(b.id)}
                    readOnly={readOnly}
                    onToggleOpen={() => onToggleBlockOpen(b.id)}
                    onAction={onBlockAction}
                  />
                ))
              )}
            </div>
            {!isPast && !readOnly && onAddBlock ? (
              <button
                type="button"
                className="day-add"
                onClick={() => onAddBlock(day.date)}
              >
                <Icon name="plus" size={14} /> Add
              </button>
            ) : null}
          </div>

          <div className="day-lane day-lane-partner">
            <div className="day-lane-header">{partnerLabel}</div>
            <div className="day-blocks">
              {(() => {
                const partnerBlocks = [...(partnerDay.blocks || [])].sort(
                  (a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)
                );
                const partnerOverlapIds = new Set(
                  partnerDay.overlapping_block_ids || []
                );
                if (partnerBlocks.length === 0) {
                  return (
                    <div className="day-empty">
                      {isPast ? 'Nothing logged' : 'Nothing planned'}
                    </div>
                  );
                }
                return partnerBlocks.map((b) => (
                  <WeekBlock
                    key={b.id}
                    block={b}
                    now={now}
                    overlaps={partnerOverlapIds.has(b.id)}
                    isOpen={openBlockIds.has(b.id)}
                    readOnly={true}
                    onToggleOpen={() => onToggleBlockOpen(b.id)}
                  />
                ));
              })()}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="day-blocks">
            {blocks.length === 0 ? (
              <div className="day-empty">
                {isPast ? 'Nothing logged' : 'Nothing planned'}
              </div>
            ) : (
              blocks.map((b) => (
                <WeekBlock
                  key={b.id}
                  block={b}
                  now={now}
                  overlaps={overlapIds.has(b.id)}
                  isOpen={openBlockIds.has(b.id)}
                  readOnly={readOnly}
                  onToggleOpen={() => onToggleBlockOpen(b.id)}
                  onAction={onBlockAction}
                />
              ))
            )}
          </div>

          {!isPast && !readOnly && onAddBlock ? (
            <button
              type="button"
              className="day-add"
              onClick={() => onAddBlock(day.date)}
            >
              <Icon name="plus" size={14} /> Add
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
