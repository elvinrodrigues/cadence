'use client';

import React from 'react';
import { Habit } from '@/lib/types';
import { Icon } from '@/components/Icon';

interface HabitsWidgetProps {
  habits: Habit[];
  viewIsFuture: boolean;
  onToggleHabit?: (habit: Habit) => void;
  onManageHabits?: () => void;
  readOnly?: boolean;
}

export function HabitsWidget({
  habits,
  viewIsFuture,
  onToggleHabit,
  onManageHabits,
  readOnly = false,
}: HabitsWidgetProps) {
  return (
    <div className="habits">
      <div className="habits-head">
        <h2 className="section-title">Habits</h2>
        {!readOnly && onManageHabits ? (
          <button
            type="button"
            className="btn-icon"
            id="btn-manage-habits"
            title="Manage habits"
            aria-label="Manage habits"
            onClick={onManageHabits}
          >
            <Icon name="settings" size={16} />
          </button>
        ) : null}
      </div>

      <div className="habit-chips">
        {habits.length === 0 ? (
          <div className="habits-empty">
            {readOnly ? 'No habits tracked yet.' : 'No habits yet. Add up to 5 you want to keep daily.'}
          </div>
        ) : (
          habits.map((h) => {
            const streak =
              h.streak && h.streak > 0 ? (
                <>
                  <Icon name="flame" size={12} />
                  {h.streak}d ·{' '}
                </>
              ) : null;
            return (
              <button
                key={h.id}
                type="button"
                className={`habit-chip ${h.done ? 'is-done' : ''}`}
                data-id={h.id}
                aria-pressed={h.done}
                disabled={readOnly || viewIsFuture}
                style={readOnly ? { cursor: 'default' } : undefined}
                title={
                  readOnly
                    ? undefined
                    : viewIsFuture
                    ? 'Habits can only be marked on or after the day'
                    : undefined
                }
                onClick={readOnly ? undefined : () => onToggleHabit?.(h)}
              >
                <span className="habit-check">
                  <Icon
                    name={h.done ? 'circleCheck' : 'circle'}
                    size={16}
                  />
                </span>
                <span>{h.name}</span>
                <span className="habit-meta">
                  {streak}
                  {Math.round(h.hit_rate ?? 0)}%
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
