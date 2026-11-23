'use client';

import React from 'react';
import { Task } from '@/lib/types';
import { taskProgressLabel } from '@/lib/tasks';
import { Icon } from '@/components/Icon';

interface TopThreeCardProps {
  viewDate: string;
  tasks: Task[];
  onToggleDone?: (task: Task) => void;
  onPlanTask?: (task: Task) => void;
  onOpenPickModal?: () => void;
  readOnly?: boolean;
}

export function TopThreeCard({
  viewDate: _viewDate,
  tasks,
  onToggleDone,
  onPlanTask,
  onOpenPickModal,
  readOnly = false,
}: TopThreeCardProps) {
  const openOrDone = tasks.filter((t) => t.status !== 'dropped');

  return (
    <div className="side-card top-three-card" id="top-three-container">
      <div className="side-card-title" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Icon name="starFilled" size={14} /> Top priorities
        </span>
        <span style={{ fontSize: '11px', color: 'var(--text-3)', fontWeight: 500 }}>
          {openOrDone.length}/3
        </span>
      </div>

      {openOrDone.length === 0 ? (
        <div style={{ marginTop: '8px' }}>
          <div className="side-card-sub" style={{ marginBottom: readOnly ? 0 : '10px' }}>
            {readOnly
              ? 'No top priorities picked for today.'
              : 'Pick up to 3 tasks that would make this day a win.'}
          </div>
          {!readOnly && onOpenPickModal ? (
            <button
              type="button"
              className="action-btn btn-sm"
              style={{ width: '100%' }}
              onClick={onOpenPickModal}
            >
              <Icon name="plus" size={12} /> Pick a task
            </button>
          ) : null}
        </div>
      ) : (
        <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {openOrDone.map((task) => {
            const isDone = task.status === 'done';
            const displayTitle = task.category_private
              ? task.category_name || 'Private'
              : task.title;
            const progress = taskProgressLabel(task);

            return (
              <div
                key={task.id}
                className={`top3-row ${isDone ? 'is-done' : ''}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '6px 0',
                  borderBottom: '1px solid var(--border)',
                }}
              >
                <button
                  type="button"
                  className={`task-round-check ${isDone ? 'is-checked' : ''}`}
                  aria-label={isDone ? 'Mark open' : 'Mark done'}
                  disabled={readOnly}
                  style={readOnly ? { cursor: 'default' } : undefined}
                  onClick={readOnly ? undefined : () => onToggleDone?.(task)}
                >
                  <Icon name={isDone ? 'check' : 'circle'} size={14} />
                </button>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: '13px',
                      fontWeight: 500,
                      textDecoration: isDone ? 'line-through' : 'none',
                      color: isDone ? 'var(--text-3)' : 'var(--text)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {task.priority === 1 ? (
                      <span
                        title="High priority"
                        style={{
                          color: 'var(--danger)',
                          fontWeight: 700,
                          marginRight: '3px',
                        }}
                      >
                        !
                      </span>
                    ) : null}
                    {displayTitle}
                  </div>
                  {progress ? (
                    <div style={{ fontSize: '11px', color: 'var(--text-3)' }}>
                      {progress}
                    </div>
                  ) : null}
                </div>

                {!isDone && !readOnly && onPlanTask ? (
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    style={{ padding: '0 8px', height: '24px', fontSize: '11px' }}
                    onClick={() => onPlanTask(task)}
                  >
                    Plan
                  </button>
                ) : null}
              </div>
            );
          })}

          {!readOnly && openOrDone.length < 3 && onOpenPickModal ? (
            <button
              type="button"
              className="btn-ghost btn-sm"
              style={{
                width: '100%',
                border: '1px dashed var(--border-strong)',
                justifyContent: 'center',
                color: 'var(--text-3)',
                height: '28px',
              }}
              onClick={onOpenPickModal}
            >
              <Icon name="plus" size={12} /> Pick a task
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
