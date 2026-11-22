'use client';

import React, { useState } from 'react';
import { Category, CreateTemplatePayload } from '@/lib/types';
import { useToast } from '@/components/providers/ToastProvider';
import {
  ModalHeader,
  ModalFooter,
  CategoryChips,
  DurationHint,
} from './parts';

interface CreateTemplateModalProps {
  categories: Category[];
  onClose: () => void;
  onSubmit: (templateData: CreateTemplatePayload) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function CreateTemplateModal({
  categories,
  onClose,
  onSubmit,
}: CreateTemplateModalProps) {
  const { showToast } = useToast();
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(() => {
    const active = categories.filter((c) => !c.archived);
    return active.length > 0 ? active[0].id : null;
  });
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:30');

  const toggleWeekday = (day: number) => {
    setWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort()
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (weekdays.length === 0) {
      showToast('Pick at least one day', 'error');
      return;
    }
    if (startTime === endTime) {
      showToast("Start and end can't be the same time", 'error');
      return;
    }

    onSubmit({
      title: title.trim(),
      category_id: categoryId,
      weekdays,
      start_time: startTime,
      end_time: endTime,
      active: true,
    });
    onClose();
  };

  return (
    <>
      <ModalHeader title="New template" onClose={onClose} />
      <form id="create-template-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="tmpl-title">
            Title
          </label>
          <input
            type="text"
            id="tmpl-title"
            className="form-input"
            placeholder="Deep work: projects"
            required
            autoFocus
            maxLength={255}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="form-group">
          <span className="form-label">Category</span>
          <CategoryChips
            categories={categories}
            prefix="tmpl-cat"
            selectedId={categoryId}
            onChange={setCategoryId}
          />
        </div>

        <div className="form-group">
          <span className="form-label">Repeats on</span>
          <div className="weekday-selector">
            {WEEKDAYS.map((label, i) => {
              const val = i + 1;
              return (
                <React.Fragment key={val}>
                  <input
                    type="checkbox"
                    id={`wday-${val}`}
                    name="weekday"
                    value={val}
                    className="weekday-pill-input"
                    checked={weekdays.includes(val)}
                    onChange={() => toggleWeekday(val)}
                  />
                  <label htmlFor={`wday-${val}`} className="weekday-pill-label">
                    {label}
                  </label>
                </React.Fragment>
              );
            })}
          </div>
        </div>

        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="tmpl-start">
              Start
            </label>
            <input
              type="time"
              id="tmpl-start"
              className="form-input"
              value={startTime}
              required
              onChange={(e) => setStartTime(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="tmpl-end">
              End
            </label>
            <input
              type="time"
              id="tmpl-end"
              className="form-input"
              value={endTime}
              required
              onChange={(e) => setEndTime(e.target.value)}
            />
          </div>
        </div>
        <DurationHint
          startTime={startTime}
          endTime={endTime}
          id="tmpl-duration"
        />

        <ModalFooter primaryLabel="Save template" onCancel={onClose} />
      </form>
    </>
  );
}
