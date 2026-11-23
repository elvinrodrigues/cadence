'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createInFlight } from '@/lib/inflight';
import { CreateBlockPayload, Task } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { groupTasks, dueLabel, taskProgressLabel } from '@/lib/tasks';
import { addDays, tomorrowOf, getTodayDateString } from '@/lib/timezone';
import { displayTitle } from '@/lib/privacy';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { useModal } from '@/components/providers/ModalProvider';
import { useView } from '@/components/providers/ViewProvider';
import { Icon } from '@/components/Icon';
import { QuickTaskModal } from '@/components/modals/QuickTaskModal';
import { TaskModal } from '@/components/modals/TaskModal';
import { CreateBlockModal } from '@/components/modals/CreateBlockModal';
import { useOnSynced } from '@/components/OfflineStatus';

export default function TasksPage() {
  const { today, categories, refreshDebt } = useAppData();
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();
  const { view, isPartnerView } = useView();

  const [openTasks, setOpenTasks] = useState<Task[]>([]);
  const [doneTasks, setDoneTasks] = useState<Task[]>([]);
  const [droppedTasks, setDroppedTasks] = useState<Task[]>([]);
  const [showDropped, setShowDropped] = useState(false);
  const [loading, setLoading] = useState(true);

  const [completingIds, setCompletingIds] = useState<Set<number>>(new Set());
  const [menuTaskId, setMenuTaskId] = useState<number | null>(null);
  const [taskHasBlocksError, setTaskHasBlocksError] = useState<Record<number, boolean>>({});

  const currentDate = today || getTodayDateString();
  const menuRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [open, done] = await Promise.all([
        api.getTasks({ status: 'open' }, view),
        api.getTasks({ status: 'done' }, view),
      ]);
      setOpenTasks(open || []);
      setDoneTasks((done || []).slice(0, 20));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast('Failed to load tasks', 'error');
    } finally {
      setLoading(false);
    }
  }, [view, showToast]);
  useOnSynced(loadData);

  const loadDropped = useCallback(async () => {
    try {
      const dropped = await api.getTasks({ status: 'dropped' }, view);
      setDroppedTasks(dropped || []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast('Failed to load dropped tasks', 'error');
    }
  }, [view, showToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (showDropped) {
      loadDropped();
    }
  }, [showDropped, loadDropped]);

  // Click outside to close ⋯ menu
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuTaskId(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const openQuickModal = () => {
    openModal(
      <QuickTaskModal
        onClose={closeModal}
        onSuccess={() => {
          loadData();
          refreshDebt();
        }}
      />
    );
  };

  const openPlanModal = (task: Task) => {
    openModal(
      <CreateBlockModal
        categories={categories}
        defaultDate={currentDate}
        task={task}
        onClose={closeModal}
        onSubmit={async (blockData: CreateBlockPayload) => {
          try {
            await api.createBlock(blockData);
            showToast('Block planned', 'success');
            await refreshDebt();
            await loadData();
          } catch (err) {
            const message =
              err instanceof Error ? err.message : 'Failed to create block';
            showToast(message, 'error');
          }
        }}
      />
    );
  };

  const openEditModal = (task: Task) => {
    openModal(
      <TaskModal
        task={task}
        onClose={closeModal}
        onSaved={() => {
          loadData();
          refreshDebt();
        }}
      />
    );
  };

  const completingRef = useRef(new Set<number>());
  const statusInFlight = useRef(createInFlight());

  const handleToggleComplete = (task: Task) => {
    // Ref check is synchronous, so rapid repeated taps can't send several requests.
    if (completingRef.current.has(task.id) || completingIds.has(task.id)) return;
    completingRef.current.add(task.id);

    setCompletingIds((prev) => new Set(prev).add(task.id));

    setTimeout(async () => {
      try {
        await api.setTaskStatus(task.id, 'done');
        showToast('Task completed', 'success');
        completingRef.current.delete(task.id);
        setCompletingIds((prev) => {
          const next = new Set(prev);
          next.delete(task.id);
          return next;
        });
        await loadData();
        await refreshDebt();
      } catch (err) {
        completingRef.current.delete(task.id);
        setCompletingIds((prev) => {
          const next = new Set(prev);
          next.delete(task.id);
          return next;
        });
        if (err instanceof ApiError && err.status === 401) return;
        const msg = err instanceof Error ? err.message : 'Failed to complete task';
        showToast(msg, 'error');
      }
    }, 600);
  };

  const handleReopen = (task: Task) =>
    statusInFlight.current(`reopen:${task.id}`, async () => {
      try {
        await api.setTaskStatus(task.id, 'open');
        showToast('Task reopened', 'success');
        await loadData();
        if (showDropped) {
          await loadDropped();
        }
        await refreshDebt();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        const msg = err instanceof Error ? err.message : 'Failed to reopen task';
        showToast(msg, 'error');
      }
    });

  const handleTogglePinToday = async (task: Task) => {
    const isPinned = task.focus_date === currentDate;
    try {
      if (isPinned) {
        await api.setTaskFocus(task.id, null);
        showToast(`Unpinned "${task.title}"`);
      } else {
        await api.setTaskFocus(task.id, currentDate);
        showToast(`Pinned "${task.title}" to today`);
      }
      await loadData();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TOP3_FULL') {
        showToast('Today already has 3 top tasks', 'warning');
      } else {
        const msg = err instanceof Error ? err.message : 'Action failed';
        showToast(msg, 'error');
      }
    }
  };

  const handlePinTomorrow = async (task: Task) => {
    setMenuTaskId(null);
    const tomorrow = addDays(currentDate, 1);
    try {
      await api.setTaskFocus(task.id, tomorrow);
      showToast(`Pinned "${task.title}" to tomorrow`);
      await loadData();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TOP3_FULL') {
        showToast('Tomorrow already has 3 top tasks', 'warning');
      } else {
        const msg = err instanceof Error ? err.message : 'Action failed';
        showToast(msg, 'error');
      }
    }
  };

  const handleSetDueTomorrow = async (task: Task) => {
    setMenuTaskId(null);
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
      await loadData();
      await refreshDebt();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const msg = err instanceof Error ? err.message : 'Failed to update due date';
      showToast(msg, 'error');
    }
  };

  const handleDrop = (task: Task) =>
    statusInFlight.current(`drop:${task.id}`, async () => {
      setMenuTaskId(null);
      try {
        await api.setTaskStatus(task.id, 'dropped');
        showToast(`Dropped "${task.title}"`, 'info');
        setTaskHasBlocksError((prev) => {
          const next = { ...prev };
          delete next[task.id];
          return next;
        });
        await loadData();
        if (showDropped) {
          await loadDropped();
        }
        await refreshDebt();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        const msg = err instanceof Error ? err.message : 'Failed to drop task';
        showToast(msg, 'error');
      }
    });

  const handleDelete = async (task: Task) => {
    setMenuTaskId(null);
    try {
      await api.deleteTask(task.id);
      showToast('Task deleted');
      setTaskHasBlocksError((prev) => {
        const next = { ...prev };
        delete next[task.id];
        return next;
      });
      await loadData();
      await refreshDebt();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TASK_HAS_BLOCKS') {
        setTaskHasBlocksError((prev) => ({ ...prev, [task.id]: true }));
      } else {
        const msg = err instanceof Error ? err.message : 'Failed to delete task';
        showToast(msg, 'error');
      }
    }
  };

  const taskGroups = groupTasks(openTasks, currentDate);

  return (
    <div id="tasks-view" className="sub-view">
      <div className="view-header">
        <div>
          <h1 className="view-heading">Tasks</h1>
          <span style={{ fontSize: '13px', color: 'var(--text-2)' }}>
            {openTasks.length} open task{openTasks.length === 1 ? '' : 's'}
          </span>
        </div>
        {!isPartnerView ? (
          <button
            type="button"
            id="add-task-btn"
            className="btn-primary"
            onClick={openQuickModal}
          >
            <Icon name="plus" /> Add task
          </button>
        ) : null}
      </div>

      {loading ? (
        <div className="empty-desc" style={{ padding: '24px 0' }}>
          Loading tasks…
        </div>
      ) : openTasks.length === 0 ? (
        <div className="empty-state">
          <div className="empty-title">All caught up</div>
          <div className="empty-desc">No open tasks right now.</div>
          {!isPartnerView ? (
            <button type="button" className="btn-primary btn-sm" onClick={openQuickModal}>
              <Icon name="plus" /> Add task
            </button>
          ) : null}
        </div>
      ) : (
        <div className="tasks-groups-container">
          {taskGroups.map((group) => {
            const isOverdue = group.key === 'overdue';
            return (
              <section
                key={group.key}
                className="task-section"
                style={{ marginBottom: '24px' }}
              >
                <h2
                  className="section-title"
                  style={{
                    color: isOverdue ? 'var(--danger-text)' : 'var(--text)',
                    fontSize: '14px',
                    fontWeight: 600,
                    marginBottom: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  {isOverdue ? <Icon name="alert" size={14} /> : null}
                  {group.label} ({group.tasks.length})
                </h2>

                <div
                  className="task-list"
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-md)',
                    overflow: 'visible',
                  }}
                >
                  {group.tasks.map((task) => {
                    const isCompleting = completingIds.has(task.id);
                    const isPinnedToday = task.focus_date === currentDate;
                    const dueText = dueLabel(task.due_date, currentDate);
                    const progress = taskProgressLabel(task);
                    const hasBlocksError = taskHasBlocksError[task.id];

                    return (
                      <div
                        key={task.id}
                        className={`task-row ${isCompleting ? 'is-animating-done' : ''}`}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          borderBottom: '1px solid var(--border)',
                          padding: '10px 14px',
                          opacity: isCompleting ? 0 : 1,
                          transform: isCompleting ? 'translateX(16px)' : 'none',
                          transition: 'opacity 0.5s ease, transform 0.5s ease',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '10px',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '10px',
                              flex: 1,
                              minWidth: 0,
                            }}
                          >
                            <button
                              type="button"
                              className="task-round-check"
                              aria-label={isPartnerView ? 'Task status' : 'Mark done'}
                              disabled={isPartnerView}
                              style={isPartnerView ? { cursor: 'default' } : undefined}
                              onClick={isPartnerView ? undefined : () => handleToggleComplete(task)}
                            >
                              <Icon name={isCompleting ? 'check' : 'circle'} size={16} />
                            </button>

                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div
                                style={{
                                  fontSize: '14px',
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
                                      marginRight: '4px',
                                    }}
                                  >
                                    !
                                  </span>
                                ) : null}
                                {displayTitle(task)}
                              </div>

                              <div
                                style={{
                                  display: 'flex',
                                  flexWrap: 'wrap',
                                  alignItems: 'center',
                                  gap: '6px',
                                  marginTop: '3px',
                                }}
                              >
                                {task.category_name ? (
                                  <span
                                    className="cat-pill"
                                    style={{ fontSize: '11px' }}
                                  >
                                    <span
                                      className="cat-dot"
                                      style={{
                                        backgroundColor:
                                          task.category_color || '#3a63d8',
                                      }}
                                    />
                                    {task.category_name}
                                  </span>
                                ) : null}

                                {dueText ? (
                                  <span
                                    className="duration-pill"
                                    style={{
                                      fontSize: '11px',
                                      color: isOverdue
                                        ? 'var(--danger-text)'
                                        : group.key === 'today'
                                        ? 'var(--accent-text)'
                                        : 'var(--text-2)',
                                      backgroundColor: isOverdue
                                        ? 'var(--danger-bg)'
                                        : group.key === 'today'
                                        ? 'var(--accent-bg)'
                                        : 'var(--surface-2)',
                                    }}
                                  >
                                    {dueText}
                                  </span>
                                ) : null}

                                {progress ? (
                                  <span
                                    style={{
                                      fontSize: '11px',
                                      color: 'var(--text-3)',
                                    }}
                                  >
                                    {progress}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </div>

                          {!isPartnerView ? (
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                              }}
                            >
                              <button
                                type="button"
                                className={`btn-icon ${isPinnedToday ? 'active' : ''}`}
                                title={
                                  isPinnedToday
                                    ? "Unpin from today's top 3"
                                    : "Pin to today's top 3"
                                }
                                aria-label="Pin to today"
                                onClick={() => handleTogglePinToday(task)}
                              >
                                <Icon
                                  name={isPinnedToday ? 'starFilled' : 'star'}
                                  size={16}
                                />
                              </button>

                              <button
                                type="button"
                                className="action-btn btn-sm"
                                onClick={() => openPlanModal(task)}
                              >
                                Plan
                              </button>

                              <div style={{ position: 'relative' }}>
                                <button
                                  type="button"
                                  className="btn-icon"
                                  aria-label="Task options"
                                  onClick={() =>
                                    setMenuTaskId(
                                      menuTaskId === task.id ? null : task.id
                                    )
                                  }
                                >
                                  <Icon name="moreHorizontal" size={16} />
                                </button>

                                {menuTaskId === task.id ? (
                                  <div
                                    ref={menuRef}
                                    className="tasks-dropdown-menu"
                                    style={{
                                      position: 'absolute',
                                      right: 0,
                                      top: '100%',
                                      zIndex: 20,
                                      background: 'var(--surface)',
                                      border: '1px solid var(--border-strong)',
                                      borderRadius: 'var(--radius-sm)',
                                      boxShadow: 'var(--shadow-pop)',
                                      padding: '4px',
                                      minWidth: '150px',
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: '2px',
                                    }}
                                  >
                                    <button
                                      type="button"
                                      className="menu-item-btn"
                                      onClick={() => {
                                        setMenuTaskId(null);
                                        openEditModal(task);
                                      }}
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      className="menu-item-btn"
                                      onClick={() => handleSetDueTomorrow(task)}
                                    >
                                      Due tomorrow
                                    </button>
                                    <button
                                      type="button"
                                      className="menu-item-btn"
                                      onClick={() => handlePinTomorrow(task)}
                                    >
                                      Pin to tomorrow
                                    </button>
                                    <button
                                      type="button"
                                      className="menu-item-btn"
                                      onClick={() => handleDrop(task)}
                                    >
                                      Drop
                                    </button>
                                    <button
                                      type="button"
                                      className="menu-item-btn is-danger"
                                      onClick={() => handleDelete(task)}
                                    >
                                      Delete
                                    </button>
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          ) : null}
                        </div>

                        {hasBlocksError ? (
                          <div
                            className="warning-box"
                            style={{
                              marginTop: '8px',
                              marginBottom: 0,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '8px',
                            }}
                          >
                            <span style={{ fontSize: '12px' }}>
                              This task has time logged against it. Drop it instead?
                            </span>
                            <div style={{ display: 'flex', gap: '6px' }}>
                              <button
                                type="button"
                                className="action-btn btn-sm"
                                onClick={() => handleDrop(task)}
                              >
                                Drop
                              </button>
                              <button
                                type="button"
                                className="btn-ghost btn-sm"
                                onClick={() =>
                                  setTaskHasBlocksError((prev) => {
                                    const next = { ...prev };
                                    delete next[task.id];
                                    return next;
                                  })
                                }
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Done section */}
      <details
        className="tasks-done-details"
        style={{
          marginTop: '24px',
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-md)',
          padding: '12px 16px',
        }}
      >
        <summary
          style={{
            cursor: 'pointer',
            fontSize: '14px',
            fontWeight: 600,
            color: 'var(--text-2)',
          }}
        >
          Done ({doneTasks.length})
        </summary>
        <div style={{ marginTop: '12px' }}>
          {doneTasks.length === 0 ? (
            <div className="empty-desc" style={{ fontSize: '12px' }}>
              No completed tasks yet.
            </div>
          ) : (
            doneTasks.map((t) => (
              <div
                key={t.id}
                className="list-row"
                style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}
              >
                <div className="list-row-main" style={{ textDecoration: 'line-through', color: 'var(--text-3)' }}>
                  {displayTitle(t)}
                </div>
                {!isPartnerView ? (
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    onClick={() => handleReopen(t)}
                  >
                    Undo
                  </button>
                ) : null}
              </div>
            ))
          )}
        </div>
      </details>

      {/* Dropped section */}
      <div style={{ marginTop: '16px' }}>
        <button
          type="button"
          className="btn-ghost btn-sm"
          onClick={() => setShowDropped((prev) => !prev)}
        >
          {showDropped ? 'Hide dropped' : 'Show dropped'}
        </button>

        {showDropped ? (
          <div
            style={{
              marginTop: '8px',
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-md)',
              padding: '12px 16px',
            }}
          >
            {droppedTasks.length === 0 ? (
              <div className="empty-desc" style={{ fontSize: '12px' }}>
                No dropped tasks.
              </div>
            ) : (
              droppedTasks.map((t) => (
                <div
                  key={t.id}
                  className="list-row"
                  style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}
                >
                  <div className="list-row-main" style={{ color: 'var(--text-3)' }}>
                    {displayTitle(t)}
                  </div>
                  {!isPartnerView ? (
                    <button
                      type="button"
                      className="action-btn btn-sm"
                      onClick={() => handleReopen(t)}
                    >
                      Reopen
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>

      {/* Floating round + button for phone */}
      {!isPartnerView ? (
        <button
          type="button"
          id="tasks-floating-add-btn"
          className="floating-add-btn"
          aria-label="Add task"
          onClick={openQuickModal}
        >
          <Icon name="plus" size={24} />
        </button>
      ) : null}
    </div>
  );
}
