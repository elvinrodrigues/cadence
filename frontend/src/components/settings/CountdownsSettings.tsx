'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Category, Deadline } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { formatDateFriendly } from '@/lib/timezone';
import { countdownLabel, daysUntil } from '@/lib/targets';
import { useToast } from '@/components/providers/ToastProvider';

interface CountdownsSettingsProps {
  categories: Category[];
  today: string;
}

export function CountdownsSettings({
  categories,
  today,
}: CountdownsSettingsProps) {
  const { showToast } = useToast();
  const [deadlines, setDeadlines] = useState<Deadline[]>([]);
  const [loading, setLoading] = useState(true);

  // Add countdown form state
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  // Edit countdown state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editCategoryId, setEditCategoryId] = useState<string>('');
  const [savingEdit, setSavingEdit] = useState(false);

  const loadDeadlines = useCallback(async () => {
    try {
      const data = await api.getDeadlines(true);
      setDeadlines(data || []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(
        err instanceof Error ? err.message : 'Failed to load countdowns',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadDeadlines();
  }, [loadDeadlines]);

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      showToast('Title is required', 'error');
      return;
    }
    if (cleanTitle.length > 120) {
      showToast('Title must be at most 120 characters', 'error');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      showToast('Please select a valid date', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await api.createDeadline({
        title: cleanTitle,
        date,
        category_id: categoryId ? parseInt(categoryId, 10) : null,
      });
      showToast('Countdown added', 'success');
      setTitle('');
      setDate('');
      setCategoryId('');
      await loadDeadlines();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(
        err instanceof Error ? err.message : 'Failed to create countdown',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartEdit = (d: Deadline) => {
    setEditingId(d.id);
    setEditTitle(d.title);
    setEditDate(d.date);
    setEditCategoryId(d.category_id != null ? String(d.category_id) : '');
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditTitle('');
    setEditDate('');
    setEditCategoryId('');
  };

  const handleSaveEdit = async (e: React.FormEvent, id: number) => {
    e.preventDefault();
    const cleanTitle = editTitle.trim();
    if (!cleanTitle) {
      showToast('Title is required', 'error');
      return;
    }
    if (cleanTitle.length > 120) {
      showToast('Title must be at most 120 characters', 'error');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(editDate)) {
      showToast('Please select a valid date', 'error');
      return;
    }

    setSavingEdit(true);
    try {
      await api.updateDeadline(id, {
        title: cleanTitle,
        date: editDate,
        category_id: editCategoryId ? parseInt(editCategoryId, 10) : null,
      });
      showToast('Countdown updated', 'success');
      handleCancelEdit();
      await loadDeadlines();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(
        err instanceof Error ? err.message : 'Failed to update countdown',
        'error'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('Delete this countdown?')) return;
    try {
      await api.deleteDeadline(id);
      showToast('Countdown deleted', 'success');
      await loadDeadlines();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(
        err instanceof Error ? err.message : 'Failed to delete countdown',
        'error'
      );
    }
  };

  const activeCategories = categories.filter((c) => !c.archived);
  const sortedDeadlines = [...deadlines].sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  return (
    <section
      className="settings-section"
      id="countdowns"
      aria-labelledby="settings-countdowns-title"
    >
      <h2 id="settings-countdowns-title" className="settings-section-title">
        Countdowns
      </h2>

      {/* Deadlines list */}
      <div className="countdowns-list" style={{ marginBottom: '24px' }}>
        {loading ? (
          <div style={{ fontSize: '13px', color: 'var(--text-3)' }}>
            Loading countdowns...
          </div>
        ) : sortedDeadlines.length === 0 ? (
          <div style={{ fontSize: '13px', color: 'var(--text-3)' }}>
            No countdowns added yet.
          </div>
        ) : (
          sortedDeadlines.map((d) => {
            const isPast = daysUntil(d.date, today) < 0;
            const category = activeCategories.find((c) => c.id === d.category_id);
            const dotColor = category ? category.color : d.category_color;

            if (editingId === d.id) {
              return (
                <form
                  key={d.id}
                  onSubmit={(e) => handleSaveEdit(e, d.id)}
                  style={{
                    padding: '10px 0',
                    borderBottom: '1px solid var(--border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}
                >
                  <div className="form-row">
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label
                        htmlFor={`edit-title-${d.id}`}
                        className="form-label"
                      >
                        Title
                      </label>
                      <input
                        id={`edit-title-${d.id}`}
                        type="text"
                        className="form-input"
                        value={editTitle}
                        maxLength={120}
                        required
                        disabled={savingEdit}
                        onChange={(e) => setEditTitle(e.target.value)}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label
                        htmlFor={`edit-date-${d.id}`}
                        className="form-label"
                      >
                        Date
                      </label>
                      <input
                        id={`edit-date-${d.id}`}
                        type="date"
                        className="form-input"
                        value={editDate}
                        required
                        disabled={savingEdit}
                        onChange={(e) => setEditDate(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label
                      htmlFor={`edit-category-${d.id}`}
                      className="form-label"
                    >
                      Category <span className="form-optional">(optional)</span>
                    </label>
                    <select
                      id={`edit-category-${d.id}`}
                      className="form-select"
                      value={editCategoryId}
                      disabled={savingEdit}
                      onChange={(e) => setEditCategoryId(e.target.value)}
                    >
                      <option value="">None</option>
                      {activeCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      type="submit"
                      className="btn-primary btn-sm"
                      disabled={savingEdit}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className="action-btn btn-sm"
                      disabled={savingEdit}
                      onClick={handleCancelEdit}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              );
            }

            return (
              <div
                key={d.id}
                className={`list-row ${isPast ? 'is-inactive' : ''}`}
                style={isPast ? { opacity: 0.55 } : undefined}
              >
                {dotColor ? (
                  <span
                    className="cat-dot"
                    style={{
                      backgroundColor: dotColor,
                      width: '10px',
                      height: '10px',
                    }}
                  />
                ) : null}
                <div className="list-row-main">
                  <div className="list-row-title">{d.title}</div>
                  <div className="list-row-sub">
                    {formatDateFriendly(d.date)} · {countdownLabel(d.date, today)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    onClick={() => handleStartEdit(d)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    onClick={() => handleDelete(d.id)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add countdown form */}
      <div
        style={{
          borderTop: '1px solid var(--border)',
          paddingTop: '16px',
        }}
      >
        <h3
          style={{
            fontSize: '14px',
            fontWeight: 600,
            marginBottom: '12px',
          }}
        >
          Add countdown
        </h3>
        <form onSubmit={handleAddSubmit}>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="new-countdown-title" className="form-label">
                Title
              </label>
              <input
                id="new-countdown-title"
                type="text"
                className="form-input"
                placeholder="e.g. Marathon, Product launch"
                value={title}
                maxLength={120}
                required
                disabled={submitting}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label htmlFor="new-countdown-date" className="form-label">
                Date
              </label>
              <input
                id="new-countdown-date"
                type="date"
                className="form-input"
                value={date}
                required
                disabled={submitting}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>
          <div className="form-group" style={{ maxWidth: '300px' }}>
            <label htmlFor="new-countdown-category" className="form-label">
              Category <span className="form-optional">(optional)</span>
            </label>
            <select
              id="new-countdown-category"
              className="form-select"
              value={categoryId}
              disabled={submitting}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="">None</option>
              {activeCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="btn-primary btn-sm"
            disabled={submitting}
          >
            Add countdown
          </button>
        </form>
      </div>
    </section>
  );
}
