'use client';

import React, { useState } from 'react';
import { Block, Task } from '@/lib/types';
import { formatTimeKolkata, tomorrowOf, getTodayDateString } from '@/lib/timezone';
import { dueLabel } from '@/lib/tasks';
import { api, ApiError } from '@/lib/api';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Icon } from '@/components/Icon';
import { ModalHeader, friendlyDate, dateInKolkata } from './parts';
import { displayTitle } from '@/lib/privacy';

interface DebtDrawerProps {
  debtBlocks: Block[];
  overdueTasks?: Task[];
  onClose: () => void;
  onResolve: (block: Block, action: 'done' | 'partial' | 'skip') => void;
  onTaskResolved?: () => void;
}

export function DebtDrawer({
  debtBlocks,
  overdueTasks: initialOverdueTasks,
  onClose,
  onResolve,
  onTaskResolved,
}: DebtDrawerProps) {
  const { overdueTasks: contextOverdueTasks, refreshDebt, today } = useAppData();
  const { showToast } = useToast();

  const [taskList, setTaskList] = useState<Task[]>(
    initialOverdueTasks ?? contextOverdueTasks ?? []
  );
  const [movingTaskId, setMovingTaskId] = useState<number | null>(null);
  const [moveDateVal, setMoveDateVal] = useState<string>('');

  const currentDate = today || getTodayDateString();
  const totalCount = debtBlocks.length + taskList.length;

  const handleTaskDone = async (task: Task) => {
    try {
      await api.setTaskStatus(task.id, 'done');
      showToast('Task marked done', 'success');
      setTaskList((prev) => prev.filter((t) => t.id !== task.id));
      await refreshDebt();
      onTaskResolved?.();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const msg = err instanceof Error ? err.message : 'Failed to update task';
      showToast(msg, 'error');
    }
  };

  const handleTaskDrop = async (task: Task) => {
    try {
      await api.setTaskStatus(task.id, 'dropped');
      showToast('Task dropped', 'info');
      setTaskList((prev) => prev.filter((t) => t.id !== task.id));
      await refreshDebt();
      onTaskResolved?.();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const msg = err instanceof Error ? err.message : 'Failed to drop task';
      showToast(msg, 'error');
    }
  };

  const handleDueTomorrow = async (task: Task) => {
    const tomorrow = tomorrowOf(currentDate);
    try {
      await api.updateTask(task.id, {
        title: task.title,
        notes: task.notes,
        category_id: task.category_id,
        priority: task.priority,
        due_date: tomorrow,
        estimate_min: task.estimate_min,
      });
      showToast('Due date set to tomorrow', 'success');
      setTaskList((prev) => prev.filter((t) => t.id !== task.id));
      await refreshDebt();
      onTaskResolved?.();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const msg = err instanceof Error ? err.message : 'Failed to update due date';
      showToast(msg, 'error');
    }
  };

  const handleStartMove = (task: Task) => {
    setMovingTaskId(task.id);
    setMoveDateVal(currentDate);
  };

  const handleSaveMove = async (task: Task) => {
    if (!moveDateVal) return;
    try {
      await api.updateTask(task.id, {
        title: task.title,
        notes: task.notes,
        category_id: task.category_id,
        priority: task.priority,
        due_date: moveDateVal,
        estimate_min: task.estimate_min,
      });
      showToast('Due date updated', 'success');
      setMovingTaskId(null);
      setTaskList((prev) => prev.filter((t) => t.id !== task.id));
      await refreshDebt();
      onTaskResolved?.();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const msg = err instanceof Error ? err.message : 'Failed to move due date';
      showToast(msg, 'error');
    }
  };

  return (
    <>
      <ModalHeader
        title={`Unresolved debt (${totalCount})`}
        sub="Past blocks and overdue tasks that need attention."
        onClose={onClose}
      />
      <div className="modal-scroll" style={{ maxHeight: '65vh' }}>
        <div style={{ marginBottom: '20px' }}>
          <h4
            className="section-title"
            style={{ fontSize: '13px', color: 'var(--text-3)', marginBottom: '8px' }}
          >
            Unresolved blocks ({debtBlocks.length})
          </h4>
          {debtBlocks.length === 0 ? (
            <div className="empty-desc" style={{ fontSize: '12px' }}>
              No unresolved blocks.
            </div>
          ) : (
            debtBlocks.map((b) => (
              <div key={b.id} className="resolve-item">
                <div className="resolve-info">
                  <div className="resolve-title">{displayTitle(b)}</div>
                  <div className="resolve-meta">
                    <span
                      className="cat-dot"
                      style={{
                        backgroundColor: b.category_color || '#3a63d8',
                      }}
                    />
                    {b.category_name || 'General'} ·{' '}
                    {friendlyDate(dateInKolkata(b.start_at))},{' '}
                    {formatTimeKolkata(b.start_at)}–{formatTimeKolkata(b.end_at)}
                  </div>
                </div>
                <div className="resolve-actions">
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    data-action="done"
                    data-id={b.id}
                    onClick={() => {
                      onClose();
                      onResolve(b, 'done');
                    }}
                  >
                    <Icon name="check" size={14} /> Done
                  </button>
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    data-action="partial"
                    data-id={b.id}
                    onClick={() => {
                      onClose();
                      onResolve(b, 'partial');
                    }}
                  >
                    Partial
                  </button>
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    data-action="skip"
                    data-id={b.id}
                    onClick={() => {
                      onClose();
                      onResolve(b, 'skip');
                    }}
                  >
                    Skip
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div>
          <h4
            className="section-title"
            style={{ fontSize: '13px', color: 'var(--danger-text)', marginBottom: '8px' }}
          >
            Overdue tasks ({taskList.length})
          </h4>
          {taskList.length === 0 ? (
            <div className="empty-desc" style={{ fontSize: '12px' }}>
              No overdue tasks.
            </div>
          ) : (
            taskList.map((task) => {
              const dueText = dueLabel(task.due_date, currentDate);
              const isMoving = movingTaskId === task.id;

              return (
                <div key={task.id} className="resolve-item">
                  <div className="resolve-info">
                    <div className="resolve-title">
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
                      {displayTitle(task)}
                    </div>
                    <div className="resolve-meta">
                      {task.category_name ? (
                        <>
                          <span
                            className="cat-dot"
                            style={{
                              backgroundColor:
                                task.category_color || '#3a63d8',
                            }}
                          />
                          {task.category_name} ·{' '}
                        </>
                      ) : null}
                      <span
                        style={{
                          color: 'var(--danger-text)',
                          fontWeight: 500,
                        }}
                      >
                        {dueText || 'Overdue'}
                      </span>
                    </div>
                  </div>

                  {isMoving ? (
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <input
                        type="date"
                        className="form-input"
                        style={{ height: '28px', padding: '2px 6px', fontSize: '12px' }}
                        value={moveDateVal}
                        onChange={(e) => setMoveDateVal(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        onClick={() => handleSaveMove(task)}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => setMovingTaskId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="resolve-actions">
                      <button
                        type="button"
                        className="action-btn btn-sm"
                        onClick={() => handleTaskDone(task)}
                      >
                        <Icon name="check" size={14} /> Done
                      </button>
                      <button
                        type="button"
                        className="action-btn btn-sm"
                        onClick={() => handleDueTomorrow(task)}
                      >
                        Due tomorrow
                      </button>
                      <button
                        type="button"
                        className="action-btn btn-sm"
                        onClick={() => handleStartMove(task)}
                      >
                        Move due date
                      </button>
                      <button
                        type="button"
                        className="action-btn btn-sm"
                        onClick={() => handleTaskDrop(task)}
                      >
                        Drop
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </>
  );
}
