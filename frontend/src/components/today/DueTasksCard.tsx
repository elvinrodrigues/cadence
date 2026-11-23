'use client';

import React from 'react';
import Link from 'next/link';
import { Task } from '@/lib/types';
import { dueLabel } from '@/lib/tasks';
import { Icon } from '@/components/Icon';

interface DueTasksCardProps {
  viewDate: string;
  currentDate: string;
  tasks: Task[];
  pinnedTaskIds: Set<number>;
  onToggleDone?: (task: Task) => void;
  onPlanTask?: (task: Task) => void;
  onDueTomorrow?: (task: Task) => void;
  readOnly?: boolean;
}

export function DueTasksCard({
  viewDate,
  currentDate,
  tasks,
  pinnedTaskIds,
  onToggleDone,
  onPlanTask,
  onDueTomorrow,
  readOnly = false,
}: DueTasksCardProps) {
  // Hidden when viewed day is in the past
  if (viewDate < currentDate) {
    return null;
  }

  // Open tasks that are overdue or due on the viewed day and NOT pinned to it
  const dueTasks = tasks.filter((t) => {
    if (t.status !== 'open') return false;
    if (pinnedTaskIds.has(t.id)) return false;
    if (!t.due_date) return false;
    const isOverdue = t.due_date < currentDate;
    const isDueToday = t.due_date === viewDate;
    return isOverdue || isDueToday;
  });

  if (dueTasks.length === 0) {
    return null;
  }

  const shown = dueTasks.slice(0, 5);

  return (
    <div className="side-card due-tasks-card" id="due-tasks-container">
      <div className="side-card-title" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>Due tasks ({dueTasks.length})</span>
        <Link
          href="/tasks"
          style={{ fontSize: '11px', color: 'var(--accent-text)', textDecoration: 'none' }}
        >
          View all
        </Link>
      </div>

      <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {shown.map((task) => {
          const isOverdue = !!task.due_date && task.due_date < currentDate;
          const label = dueLabel(task.due_date, currentDate);
          const displayTitle = task.category_private
            ? task.category_name || 'Private'
            : task.title;

          return (
            <div
              key={task.id}
              className="list-row"
              style={{ padding: '4px 0', borderBottom: '1px solid var(--border)' }}
            >
              <button
                type="button"
                className="task-round-check"
                aria-label="Mark done"
                disabled={readOnly}
                style={readOnly ? { cursor: 'default' } : undefined}
                onClick={readOnly ? undefined : () => onToggleDone?.(task)}
              >
                <Icon name="circle" size={14} />
              </button>

              <div className="list-row-main" style={{ minWidth: 0, marginLeft: '6px' }}>
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 500,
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
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '2px' }}>
                  {task.category_name ? (
                    <span className="cat-pill" style={{ fontSize: '11px' }}>
                      <span
                        className="cat-dot"
                        style={{ backgroundColor: task.category_color || '#3a63d8' }}
                      />
                      {task.category_name}
                    </span>
                  ) : null}
                  {label ? (
                    <span
                      className="duration-pill"
                      style={{
                        fontSize: '10px',
                        color: isOverdue ? 'var(--danger-text)' : 'var(--accent-text)',
                        backgroundColor: isOverdue ? 'var(--danger-bg)' : 'var(--accent-bg)',
                      }}
                    >
                      {label}
                    </span>
                  ) : null}
                </div>
              </div>

              {!readOnly ? (
                <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                  {onDueTomorrow ? (
                    <button
                      type="button"
                      className="action-btn btn-sm"
                      style={{ padding: '0 8px', height: '24px', fontSize: '11px' }}
                      onClick={() => onDueTomorrow(task)}
                    >
                      Due tomorrow
                    </button>
                  ) : null}
                  {onPlanTask ? (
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
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
