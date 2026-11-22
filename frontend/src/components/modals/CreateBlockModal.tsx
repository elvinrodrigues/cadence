'use client';

import React, { useState } from 'react';
import { Category, CreateBlockPayload } from '@/lib/types';
import { kolkataTimeToUTC, addDays } from '@/lib/timezone';
import {
  ModalHeader,
  ModalFooter,
  CategoryChips,
  DurationHint,
  friendlyDate,
} from './parts';

interface CreateBlockModalProps {
  categories: Category[];
  defaultDate: string;
  defaultStart?: string;
  defaultEnd?: string;
  onClose: () => void;
  onSubmit: (blockData: CreateBlockPayload) => void;
}

export function CreateBlockModal({
  categories,
  defaultDate,
  defaultStart = '09:00',
  defaultEnd = '10:30',
  onClose,
  onSubmit,
}: CreateBlockModalProps) {
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(() => {
    const active = categories.filter((c) => !c.archived);
    return active.length > 0 ? active[0].id : null;
  });
  const [start, setStart] = useState(defaultStart);
  const [end, setEnd] = useState(defaultEnd);
  const [note, setNote] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;

    const startAt = kolkataTimeToUTC(defaultDate, start);
    let endAt = kolkataTimeToUTC(defaultDate, end);
    if (end <= start) {
      endAt = kolkataTimeToUTC(addDays(defaultDate, 1), end); // crosses midnight
    }

    onSubmit({
      title: cleanTitle,
      category_id: categoryId,
      start_at: startAt,
      end_at: endAt,
      note: note.trim() || undefined,
    });
    onClose();
  };

  return (
    <>
      <ModalHeader
        title="Plan a block"
        sub={friendlyDate(defaultDate)}
        onClose={onClose}
      />
      <form id="create-block-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="block-title">
            What will you do?
          </label>
          <input
            type="text"
            id="block-title"
            className="form-input"
            placeholder="Solve 3 DP problems"
            required
            autoFocus
            maxLength={255}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <div className="form-hint">A verb and a concrete outcome.</div>
        </div>

        <div className="form-group">
          <span className="form-label">Category</span>
          <CategoryChips
            categories={categories}
            prefix="cat"
            selectedId={categoryId}
            onChange={setCategoryId}
          />
        </div>

        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="block-start">
              Start
            </label>
            <input
              type="time"
              id="block-start"
              className="form-input"
              value={start}
              required
              onChange={(e) => setStart(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="block-end">
              End
            </label>
            <input
              type="time"
              id="block-end"
              className="form-input"
              value={end}
              required
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
        </div>
        <DurationHint
          startTime={start}
          endTime={end}
          id="duration-feedback"
        />

        <div className="form-group">
          <label className="form-label" htmlFor="block-note">
            Note <span className="form-optional">optional</span>
          </label>
          <textarea
            id="block-note"
            className="form-textarea"
            rows={2}
            placeholder="Links, context or a checklist"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <ModalFooter primaryLabel="Add block" onCancel={onClose} />
      </form>
    </>
  );
}
