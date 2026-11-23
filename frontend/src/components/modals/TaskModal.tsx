'use client';

import React, { useState } from 'react';
import { CreateTaskPayload, Task, TaskPriority } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { ModalHeader, ModalFooter, CategoryChips } from './parts';

interface TaskModalProps {
  task?: Task;
  defaultDueDate?: string | null;
  onClose: () => void;
  onSaved?: (task: Task) => void;
}

export function TaskModal({
  task,
  defaultDueDate,
  onClose,
  onSaved,
}: TaskModalProps) {
  const isEditing = !!task;
  const { categories, refreshDebt } = useAppData();
  const { showToast } = useToast();

  const [title, setTitle] = useState(task?.title || '');
  const [notes, setNotes] = useState(task?.notes || '');
  const [categoryId, setCategoryId] = useState<number | null>(
    task ? task.category_id : null
  );
  const [priority, setPriority] = useState<TaskPriority>(task?.priority || 2);
  const [dueDate, setDueDate] = useState<string>(
    task?.due_date || defaultDueDate || ''
  );
  const [estimateMin, setEstimateMin] = useState<number | null>(
    task?.estimate_min ?? null
  );
  const [estimateInput, setEstimateInput] = useState<string>(
    task?.estimate_min ? String(task.estimate_min) : ''
  );

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Title cannot be empty');
      return;
    }

    setLoading(true);
    setError(null);

    const payload: CreateTaskPayload = {
      title: cleanTitle,
      notes: notes.trim(),
      category_id: categoryId,
      priority,
      due_date: dueDate.trim() ? dueDate.trim() : null,
      estimate_min: estimateMin,
    };

    try {
      let saved: Task;
      if (task) {
        saved = await api.updateTask(task.id, payload);
        showToast('Task updated', 'success');
      } else {
        saved = await api.createTask(payload);
        showToast('Task added', 'success');
      }
      await refreshDebt();
      onSaved?.(saved);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setError(err instanceof Error ? err.message : 'Failed to save task');
    } finally {
      setLoading(false);
    }
  };

  const handleEstimateChip = (mins: number) => {
    if (estimateMin === mins) {
      setEstimateMin(null);
      setEstimateInput('');
    } else {
      setEstimateMin(mins);
      setEstimateInput(String(mins));
    }
  };

  return (
    <>
      <ModalHeader
        title={isEditing ? 'Edit task' : 'New task'}
        onClose={onClose}
      />
      <form onSubmit={handleSubmit}>
        {error ? <div className="error-box">{error}</div> : null}

        <div className="form-group">
          <label className="form-label" htmlFor="task-title">
            Title
          </label>
          <input
            type="text"
            id="task-title"
            className="form-input"
            maxLength={255}
            required
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="form-group">
          <span className="form-label">Category</span>
          <CategoryChips
            categories={categories}
            prefix="task-modal-cat"
            allowNone
            selectedId={categoryId}
            onChange={(id) => setCategoryId(id)}
          />
          {categoryId !== null ? (
            <button
              type="button"
              className="btn-ghost btn-sm"
              style={{ marginTop: '6px' }}
              onClick={() => setCategoryId(null)}
            >
              Clear category
            </button>
          ) : null}
        </div>

        <div className="form-group">
          <label className="form-label">Priority</label>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className={`action-btn btn-sm ${priority === 1 ? 'active' : ''}`}
              onClick={() => setPriority(1)}
            >
              High
            </button>
            <button
              type="button"
              className={`action-btn btn-sm ${priority === 2 ? 'active' : ''}`}
              onClick={() => setPriority(2)}
            >
              Normal
            </button>
            <button
              type="button"
              className={`action-btn btn-sm ${priority === 3 ? 'active' : ''}`}
              onClick={() => setPriority(3)}
            >
              Low
            </button>
          </div>
        </div>

        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="task-due-date">
              Due date <span className="form-optional">optional</span>
            </label>
            <input
              type="date"
              id="task-due-date"
              className="form-input"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="task-estimate">
              Estimate (min) <span className="form-optional">optional</span>
            </label>
            <input
              type="number"
              id="task-estimate"
              className="form-input"
              min={5}
              max={1440}
              placeholder="e.g. 60"
              value={estimateInput}
              onChange={(e) => {
                const val = e.target.value;
                setEstimateInput(val);
                const n = parseInt(val, 10);
                setEstimateMin(isNaN(n) ? null : n);
              }}
            />
          </div>
        </div>

        <div className="form-group">
          <div style={{ display: 'flex', gap: '6px' }}>
            {[30, 60, 120, 180].map((mins) => (
              <button
                key={mins}
                type="button"
                className={`action-btn btn-sm ${estimateMin === mins ? 'active' : ''}`}
                onClick={() => handleEstimateChip(mins)}
              >
                {mins === 30 ? '30m' : `${mins / 60}h`}
              </button>
            ))}
          </div>
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="task-notes">
            Notes <span className="form-optional">optional</span>
          </label>
          <textarea
            id="task-notes"
            className="form-textarea"
            rows={3}
            maxLength={5000}
            placeholder="Context, links, details"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <ModalFooter
          primaryLabel={isEditing ? 'Save changes' : 'Add task'}
          onCancel={onClose}
          disabled={loading}
        />
      </form>
    </>
  );
}
