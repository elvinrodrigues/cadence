'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Task } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { groupTasks, dueLabel } from '@/lib/tasks';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { ModalHeader } from './parts';
import { Icon } from '@/components/Icon';
import { getTodayDateString } from '@/lib/timezone';

interface PickTasksModalProps {
  targetDate: string;
  heading?: string;
  onClose: () => void;
  onUpdated?: () => void;
}

export function PickTasksModal({
  targetDate,
  heading = 'Pick top 3',
  onClose,
  onUpdated,
}: PickTasksModalProps) {
  const { today } = useAppData();
  const { showToast } = useToast();

  const [pinnedTasks, setPinnedTasks] = useState<Task[]>([]);
  const [openTasks, setOpenTasks] = useState<Task[]>([]);
  const [search, setSearch] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [addingNew, setAddingNew] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadTasks = useCallback(async () => {
    try {
      const [pinned, allOpen] = await Promise.all([
        api.getTasks({ focus_date: targetDate }),
        api.getTasks({ status: 'open' }),
      ]);
      setPinnedTasks(pinned || []);
      setOpenTasks(allOpen || []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast('Failed to load tasks', 'error');
    } finally {
      setLoading(false);
    }
  }, [targetDate, showToast]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const handleCreateAndPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = newTitle.trim();
    if (!cleanTitle) return;

    if (pinnedTasks.length >= 3) {
      showToast('That day already has 3 top tasks', 'warning');
      return;
    }

    setAddingNew(true);
    try {
      const created = await api.createTask({
        title: cleanTitle,
        due_date: targetDate,
      });
      await api.setTaskFocus(created.id, targetDate);
      showToast('Task created and pinned', 'success');
      setNewTitle('');
      await loadTasks();
      onUpdated?.();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TOP3_FULL') {
        showToast('That day already has 3 top tasks', 'warning');
      } else {
        const msg = err instanceof Error ? err.message : 'Failed to add task';
        showToast(msg, 'error');
      }
    } finally {
      setAddingNew(false);
    }
  };

  const handleTogglePin = async (task: Task) => {
    const isPinned = task.focus_date === targetDate;

    try {
      if (isPinned) {
        await api.setTaskFocus(task.id, null);
        showToast(`Unpinned "${task.title}"`);
      } else {
        if (pinnedTasks.length >= 3) {
          showToast('That day already has 3 top tasks', 'warning');
          return;
        }
        await api.setTaskFocus(task.id, targetDate);
        showToast(`Pinned "${task.title}"`);
      }
      await loadTasks();
      onUpdated?.();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TOP3_FULL') {
        showToast('That day already has 3 top tasks', 'warning');
      } else {
        const msg = err instanceof Error ? err.message : 'Action failed';
        showToast(msg, 'error');
      }
    }
  };

  const pinnedIds = new Set(pinnedTasks.map((t) => t.id));
  const unpinnedOpen = openTasks.filter((t) => !pinnedIds.has(t.id));

  const filtered = unpinnedOpen.filter((t) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      t.title.toLowerCase().includes(q) ||
      (t.notes && t.notes.toLowerCase().includes(q))
    );
  });

  const currentDate = today || getTodayDateString();
  const taskGroups = groupTasks(filtered, currentDate);

  return (
    <>
      <ModalHeader
        title={heading}
        sub={`${pinnedTasks.length} of 3 picked`}
        onClose={onClose}
      />

      <div style={{ marginBottom: '14px' }}>
        <form onSubmit={handleCreateAndPin} className="inline-form">
          <input
            type="text"
            className="form-input"
            placeholder="Add a task…"
            maxLength={255}
            value={newTitle}
            disabled={addingNew || pinnedTasks.length >= 3}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <button
            type="submit"
            className="btn-primary"
            disabled={addingNew || pinnedTasks.length >= 3 || !newTitle.trim()}
          >
            Add
          </button>
        </form>
      </div>

      <div style={{ marginBottom: '12px' }}>
        <input
          type="search"
          className="form-input"
          placeholder="Search open tasks…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="modal-scroll" style={{ maxHeight: '55vh' }}>
        {loading ? (
          <div className="empty-desc" style={{ padding: '12px 0' }}>
            Loading tasks…
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-desc" style={{ padding: '12px 0' }}>
            {search ? 'No matching open tasks' : 'No other open tasks'}
          </div>
        ) : (
          taskGroups.map((group) => (
            <div key={group.key} style={{ marginBottom: '14px' }}>
              <div
                className="cat-group-label"
                style={{
                  color:
                    group.key === 'overdue'
                      ? 'var(--danger-text)'
                      : 'var(--text-3)',
                }}
              >
                {group.label}
              </div>
              {group.tasks.map((task) => {
                const dueText = dueLabel(task.due_date, currentDate);
                const isOverdue = group.key === 'overdue';

                return (
                  <div
                    key={task.id}
                    className="list-row"
                    style={{ cursor: 'pointer' }}
                    onClick={() => handleTogglePin(task)}
                  >
                    <button
                      type="button"
                      className="btn-icon"
                      style={{ width: '28px', height: '28px' }}
                      aria-label="Pin task"
                      disabled={pinnedTasks.length >= 3}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTogglePin(task);
                      }}
                    >
                      <Icon name="star" size={16} />
                    </button>
                    <div className="list-row-main">
                      <span className="list-row-title">
                        {task.priority === 1 ? (
                          <span
                            title="High priority"
                            style={{
                              color: 'var(--danger)',
                              fontWeight: 700,
                              marginRight: '2px',
                            }}
                          >
                            !
                          </span>
                        ) : null}
                        {task.title}
                      </span>
                      <div className="list-row-sub">
                        {task.category_name ? (
                          <span
                            className="cat-pill"
                            style={{ fontSize: '11px', marginRight: '6px' }}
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
                                : undefined,
                              backgroundColor: isOverdue
                                ? 'var(--danger-bg)'
                                : undefined,
                            }}
                          >
                            {dueText}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="action-btn btn-sm"
                      disabled={pinnedTasks.length >= 3}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTogglePin(task);
                      }}
                    >
                      Pick
                    </button>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </>
  );
}
