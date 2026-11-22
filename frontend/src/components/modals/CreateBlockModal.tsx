'use client';

import React, { useState } from 'react';
import { Category, CreateBlockPayload, Task } from '@/lib/types';
import { kolkataTimeToUTC, addDays, getTodayDateString } from '@/lib/timezone';
import { ceilTo, minutesToHHMM, nowMinutesIntoDay } from '@/lib/today-layout';
import { useAppData } from '@/components/providers/AppDataProvider';
import {
  ModalHeader,
  ModalFooter,
  CategoryChips,
  DurationHint,
  TaskSelect,
  friendlyDate,
} from './parts';

interface CreateBlockModalProps {
  categories: Category[];
  defaultDate: string;
  defaultStart?: string;
  defaultEnd?: string;
  task?: Task;
  onClose: () => void;
  onSubmit: (blockData: CreateBlockPayload) => void;
}

export function CreateBlockModal({
  categories,
  defaultDate,
  defaultStart,
  defaultEnd,
  task,
  onClose,
  onSubmit,
}: CreateBlockModalProps) {
  const { today } = useAppData();
  const currentDate = today || getTodayDateString();

  // Compute timing
  const computeInitialTimes = () => {
    if (defaultStart && defaultEnd) {
      return { start: defaultStart, end: defaultEnd };
    }

    const estimateRemaining = task?.estimate_min
      ? Math.max(
          15,
          task.estimate_min - (task.done_minutes || 0) - (task.planned_minutes || 0)
        )
      : null;
    const durationMin = estimateRemaining
      ? Math.min(estimateRemaining, 90)
      : 60;

    if (defaultDate === currentDate) {
      const nowMin = nowMinutesIntoDay(currentDate, Date.now());
      const nextSlotMin = ceilTo(nowMin, 15);
      return {
        start: minutesToHHMM(nextSlotMin),
        end: minutesToHHMM(nextSlotMin + durationMin),
      };
    }

    return {
      start: '09:00',
      end: minutesToHHMM(9 * 60 + durationMin),
    };
  };

  const initialTimes = computeInitialTimes();

  const [title, setTitle] = useState(task?.title || '');
  const [taskId, setTaskId] = useState<number | null>(task?.id ?? null);
  const [taskTitle, setTaskTitle] = useState<string | null>(task?.title ?? null);

  const [categoryId, setCategoryId] = useState<number | null>(() => {
    if (task?.category_id !== null && task?.category_id !== undefined) {
      return task.category_id;
    }
    const active = categories.filter((c) => !c.archived);
    return active.length > 0 ? active[0].id : null;
  });

  const [start, setStart] = useState(initialTimes.start);
  const [end, setEnd] = useState(initialTimes.end);
  const [note, setNote] = useState('');

  const handleSelectTask = (selectedTask: Task | null) => {
    if (selectedTask) {
      setTaskId(selectedTask.id);
      setTaskTitle(selectedTask.title);
      if (!title || (taskTitle && title === taskTitle)) {
        setTitle(selectedTask.title);
      }
      if (selectedTask.category_id !== null) {
        setCategoryId(selectedTask.category_id);
      }
    } else {
      setTaskId(null);
      setTaskTitle(null);
    }
  };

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
      task_id: taskId,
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
          <label className="form-label">Task <span className="form-optional">optional</span></label>
          <TaskSelect
            selectedTaskId={taskId}
            selectedTaskTitle={taskTitle}
            today={currentDate}
            onSelect={handleSelectTask}
          />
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
