'use client';

import React, { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { kolkataTimeToUTC, addDays, getTodayDateString } from '@/lib/timezone';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  ModalHeader,
  ModalFooter,
  CategoryChips,
  DurationHint,
  friendlyDate,
} from './parts';

interface LogTimeModalProps {
  defaultDate?: string;
  defaultStart?: string;
  defaultEnd?: string;
  defaultCategoryId?: number | null;
  defaultTitle?: string;
  onClose: () => void;
  onSuccess?: () => void;
}

export function LogTimeModal({
  defaultDate,
  defaultStart = '09:00',
  defaultEnd = '10:00',
  defaultCategoryId = null,
  defaultTitle = '',
  onClose,
  onSuccess,
}: LogTimeModalProps) {
  const { categories, today, refreshDebt } = useAppData();
  const { showToast } = useToast();

  const targetDate = defaultDate || today || getTodayDateString();
  const [date, setDate] = useState(targetDate);
  const [start, setStart] = useState(defaultStart);
  const [end, setEnd] = useState(defaultEnd);
  const [categoryId, setCategoryId] = useState<number | null>(() => {
    if (defaultCategoryId !== null) return defaultCategoryId;
    const active = categories.filter((c) => !c.archived);
    return active.length > 0 ? active[0].id : null;
  });
  const [title, setTitle] = useState(defaultTitle);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (categoryId === null) {
      setError('Please select a category');
      return;
    }

    const startAt = kolkataTimeToUTC(date, start);
    let endAt = kolkataTimeToUTC(date, end);
    if (end <= start) {
      endAt = kolkataTimeToUTC(addDays(date, 1), end);
    }

    // End may not be later than now + 2 minutes
    const endMs = Date.parse(endAt);
    if (endMs > Date.now() + 2 * 60 * 1000) {
      setError('You can only log time that already happened');
      return;
    }

    const selectedCat = categories.find((c) => c.id === categoryId);
    const cleanTitle = title.trim() || selectedCat?.name || 'Logged';

    setLoading(true);
    try {
      await api.createBlock({
        title: cleanTitle,
        category_id: categoryId,
        start_at: startAt,
        end_at: endAt,
        note: note.trim() || undefined,
        kind: 'logged',
      });
      showToast('Logged', 'success');
      await refreshDebt();
      onSuccess?.();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'LOGGED_IN_FUTURE') {
        setError('You can only log time that already happened');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to log time');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <ModalHeader
        title="Log time"
        sub={friendlyDate(date)}
        onClose={onClose}
      />
      <form onSubmit={handleSubmit}>
        {error ? <div className="error-box">{error}</div> : null}

        <div className="form-group">
          <label className="form-label" htmlFor="log-date">
            Date
          </label>
          <input
            type="date"
            id="log-date"
            className="form-input"
            value={date}
            required
            onChange={(e) => setDate(e.target.value)}
          />
        </div>

        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="log-start">
              Start
            </label>
            <input
              type="time"
              id="log-start"
              className="form-input"
              value={start}
              required
              onChange={(e) => setStart(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="log-end">
              End
            </label>
            <input
              type="time"
              id="log-end"
              className="form-input"
              value={end}
              required
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
        </div>
        <DurationHint startTime={start} endTime={end} id="log-duration-hint" />

        <div className="form-group">
          <span className="form-label">Category</span>
          <CategoryChips
            categories={categories}
            prefix="log-cat"
            selectedId={categoryId}
            onChange={setCategoryId}
          />
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="log-title">
            Title <span className="form-optional">optional</span>
          </label>
          <input
            type="text"
            id="log-title"
            className="form-input"
            placeholder="What did you do?"
            maxLength={255}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <div className="form-hint">Leave blank to use the category name</div>
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor="log-note">
            Note <span className="form-optional">optional</span>
          </label>
          <textarea
            id="log-note"
            className="form-textarea"
            rows={2}
            placeholder="Links, context or details"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <ModalFooter
          primaryLabel="Log time"
          onCancel={onClose}
          disabled={loading}
        />
      </form>
    </>
  );
}
