'use client';

import React, { useState } from 'react';
import { CreateTaskPayload, TaskPriority } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { addDays, getTodayDateString } from '@/lib/timezone';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { ModalHeader, ModalFooter, CategoryChips } from './parts';
import { Icon } from '@/components/Icon';

interface QuickTaskModalProps {
  onClose: () => void;
  onSuccess?: () => void;
  defaultDueDate?: string | null;
}

export function QuickTaskModal({
  onClose,
  onSuccess,
  defaultDueDate,
}: QuickTaskModalProps) {
  const { categories, today, refreshDebt } = useAppData();
  const { showToast } = useToast();

  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<TaskPriority>(2);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);

  const initialToday = today || getTodayDateString();
  const [dueChoice, setDueChoice] = useState<'none' | 'today' | 'tomorrow' | 'pick'>(() => {
    if (!defaultDueDate) return 'none';
    if (defaultDueDate === initialToday) return 'today';
    if (defaultDueDate === addDays(initialToday, 1)) return 'tomorrow';
    return 'pick';
  });
  const [customDate, setCustomDate] = useState(() => defaultDueDate || initialToday);

  const [estimateMin, setEstimateMin] = useState<number | null>(null);
  const [estimateInput, setEstimateInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const getComputedDueDate = (): string | null => {
    if (dueChoice === 'none') return null;
    if (dueChoice === 'today') return initialToday;
    if (dueChoice === 'tomorrow') return addDays(initialToday, 1);
    if (dueChoice === 'pick') return customDate || null;
    return null;
  };

  const handleSave = async (keepOpen = false) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Title cannot be empty');
      return;
    }

    setLoading(true);
    setError(null);

    const payload: CreateTaskPayload = {
      title: cleanTitle,
      category_id: categoryId,
      priority,
      due_date: getComputedDueDate(),
      estimate_min: estimateMin,
    };

    try {
      await api.createTask(payload);
      showToast('Task added', 'success');
      await refreshDebt();
      onSuccess?.();

      if (keepOpen) {
        setTitle('');
        setError(null);
      } else {
        onClose();
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setError(err instanceof Error ? err.message : 'Failed to add task');
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) {
        handleSave(true);
      } else {
        handleSave(false);
      }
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

  const selectedCategory = categories.find((c) => c.id === categoryId);

  return (
    <>
      <ModalHeader title="Quick add task" onClose={onClose} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSave(false);
        }}
      >
        {error ? <div className="error-box">{error}</div> : null}

        <div className="form-group">
          <label className="form-label" htmlFor="quick-task-title">
            Task title
          </label>
          <input
            type="text"
            id="quick-task-title"
            className="form-input"
            placeholder="What needs doing?"
            required
            autoFocus
            maxLength={255}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <div className="form-hint">
            Press Enter to add, Shift+Enter to add and keep open.
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">Due date</label>
          <div className="category-chips">
            <button
              type="button"
              className={`chip-label ${dueChoice === 'none' ? 'active' : ''}`}
              onClick={() => setDueChoice('none')}
            >
              None
            </button>
            <button
              type="button"
              className={`chip-label ${dueChoice === 'today' ? 'active' : ''}`}
              onClick={() => setDueChoice('today')}
            >
              Today
            </button>
            <button
              type="button"
              className={`chip-label ${dueChoice === 'tomorrow' ? 'active' : ''}`}
              onClick={() => setDueChoice('tomorrow')}
            >
              Tomorrow
            </button>
            <button
              type="button"
              className={`chip-label ${dueChoice === 'pick' ? 'active' : ''}`}
              onClick={() => setDueChoice('pick')}
            >
              Pick date…
            </button>
          </div>
          {dueChoice === 'pick' ? (
            <div style={{ marginTop: '8px', maxWidth: '200px' }}>
              <input
                type="date"
                className="form-input"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
              />
            </div>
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

        <div className="form-group">
          <label className="form-label">Category</label>
          {showCategoryPicker ? (
            <div>
              <CategoryChips
                categories={categories}
                prefix="quick-task-cat"
                allowNone
                selectedId={categoryId}
                onChange={(id) => setCategoryId(id)}
              />
              <button
                type="button"
                className="btn-ghost btn-sm"
                style={{ marginTop: '6px' }}
                onClick={() => {
                  setCategoryId(null);
                  setShowCategoryPicker(false);
                }}
              >
                Clear category
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="action-btn btn-sm"
              onClick={() => setShowCategoryPicker(true)}
            >
              {selectedCategory ? (
                <>
                  <span
                    className="cat-dot"
                    style={{ backgroundColor: selectedCategory.color }}
                  />
                  {selectedCategory.name}
                </>
              ) : (
                <>
                  <Icon name="plus" size={12} /> Add category
                </>
              )}
            </button>
          )}
        </div>

        <div className="form-group">
          <label className="form-label">Estimate</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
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
            <input
              type="number"
              className="form-input"
              style={{ width: '90px', height: '28px', padding: '2px 8px', fontSize: '12px' }}
              placeholder="Minutes"
              min={5}
              max={1440}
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

        <ModalFooter
          primaryLabel="Add task"
          onCancel={onClose}
          disabled={loading}
        />
      </form>
    </>
  );
}
