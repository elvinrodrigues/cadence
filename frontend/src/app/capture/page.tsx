'use client';

import React, { Suspense, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { addDays, getTodayDateString } from '@/lib/timezone';
import { captureDraft, TASK_NOTES_MAX, TASK_TITLE_MAX } from '@/lib/capture';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';

type Due = 'none' | 'today' | 'tomorrow';

const DUE_OPTIONS: Array<{ key: Due; label: string }> = [
  { key: 'none', label: 'No date' },
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tomorrow' },
];

function CaptureForm() {
  const params = useSearchParams();
  const router = useRouter();
  const { today, refreshDebt } = useAppData();
  const { showToast } = useToast();

  const draft = useMemo(
    () => captureDraft({ title: params.get('title'), text: params.get('text'), url: params.get('url') }),
    [params]
  );
  const shared = Boolean(params.get('title') || params.get('text') || params.get('url'));

  const [title, setTitle] = useState(draft.title);
  const [notes, setNotes] = useState(draft.notes);
  const [due, setDue] = useState<Due>('none');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Give the task a title');
      return;
    }
    if (saving) return;
    setSaving(true);
    setError(null);
    const day = today || getTodayDateString();
    try {
      await api.createTask({
        title: cleanTitle,
        notes: notes.trim(),
        due_date: due === 'today' ? day : due === 'tomorrow' ? addDays(day, 1) : null,
      });
      showToast('Task captured', 'success');
      await refreshDebt();
      router.replace('/tasks');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setError(err instanceof Error ? err.message : 'Failed to save task');
      setSaving(false);
    }
  };

  return (
    <div className="capture-view">
      <h1 className="view-heading">{shared ? 'Save as task' : 'Quick capture'}</h1>
      <p className="capture-sub">
        {shared ? 'Shared from another app. Edit if needed, then save.' : 'Jot it down now, plan it later.'}
      </p>
      <form className="capture-card" onSubmit={handleSubmit} id="capture-form">
        {error ? <div className="error-box">{error}</div> : null}
        <div className="form-group">
          <label className="form-label" htmlFor="capture-title">
            Task
          </label>
          <input
            id="capture-title"
            className="form-input"
            value={title}
            maxLength={TASK_TITLE_MAX}
            autoFocus
            placeholder="e.g. Revise deadlocks"
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="capture-notes">
            Notes <span className="form-optional">optional</span>
          </label>
          <textarea
            id="capture-notes"
            className="form-textarea"
            rows={4}
            maxLength={TASK_NOTES_MAX}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        <div className="form-group">
          <span className="form-label" id="capture-due-label">
            Due
          </span>
          <div className="capture-due" role="radiogroup" aria-labelledby="capture-due-label">
            {DUE_OPTIONS.map((o) => (
              <button
                key={o.key}
                type="button"
                role="radio"
                aria-checked={due === o.key}
                className={`replan-choice ${due === o.key ? 'active' : ''}`}
                onClick={() => setDue(o.key)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
        <div className="capture-actions">
          <button type="button" className="action-btn" onClick={() => router.replace('/tasks')}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" id="btn-capture-save" disabled={saving}>
            {saving ? 'Saving…' : 'Save task'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function CapturePage() {
  return (
    <Suspense
      fallback={
        <div className="app-shell-loading">
          <span>Loading…</span>
        </div>
      }
    >
      <CaptureForm />
    </Suspense>
  );
}
