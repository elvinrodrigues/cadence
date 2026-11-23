'use client';

import React, { useState } from 'react';
import { Block } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import {
  dateInKolkata,
  formatTimeKolkata,
  kolkataTimeToUTC,
  addDays,
} from '@/lib/timezone';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import {
  ModalHeader,
  ModalFooter,
  CategoryChips,
  DurationHint,
  TaskSelect,
} from './parts';

interface EditBlockModalProps {
  block: Block;
  onClose: () => void;
  onSaved?: () => void;
}

export function EditBlockModal({
  block,
  onClose,
  onSaved,
}: EditBlockModalProps) {
  const isLogged = block.kind === 'logged';
  const { categories, refreshDebt, today } = useAppData();
  const { showToast } = useToast();

  const [title, setTitle] = useState(block.title);
  const [categoryId, setCategoryId] = useState<number | null>(block.category_id);
  const [taskId, setTaskId] = useState<number | null>(block.task_id ?? null);
  const [taskTitle, setTaskTitle] = useState<string | null>(block.task_title ?? null);
  const [note, setNote] = useState(block.note || '');

  // Logged block timing fields
  const [dateVal, setDateVal] = useState(() => dateInKolkata(block.start_at));
  const [startVal, setStartVal] = useState(() => formatTimeKolkata(block.start_at));
  const [endVal, setEndVal] = useState(() => formatTimeKolkata(block.end_at));

  // Planned block actual timing fields
  const [actualStartVal, setActualStartVal] = useState(() =>
    block.actual_start_at ? formatTimeKolkata(block.actual_start_at) : ''
  );
  const [actualEndVal, setActualEndVal] = useState(() =>
    block.actual_end_at ? formatTimeKolkata(block.actual_end_at) : ''
  );

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Title cannot be empty');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      if (isLogged) {
        const startAt = kolkataTimeToUTC(dateVal, startVal);
        let endAt = kolkataTimeToUTC(dateVal, endVal);
        if (endVal <= startVal) {
          endAt = kolkataTimeToUTC(addDays(dateVal, 1), endVal);
        }

        const endMs = Date.parse(endAt);
        if (endMs > Date.now() + 2 * 60 * 1000) {
          setError('You can only log time that already happened');
          setLoading(false);
          return;
        }

        await api.updateBlock(block.id, {
          title: cleanTitle,
          category_id: categoryId,
          note: note.trim(),
          status: 'done',
          skip_reason: null,
          start_at: startAt,
          end_at: endAt,
          kind: 'logged',
          task_id: taskId,
        });
      } else {
        const initialActualStart = block.actual_start_at
          ? formatTimeKolkata(block.actual_start_at)
          : '';
        const initialActualEnd = block.actual_end_at
          ? formatTimeKolkata(block.actual_end_at)
          : '';
        const actualChanged =
          actualStartVal !== initialActualStart || actualEndVal !== initialActualEnd;

        if (actualChanged) {
          if (
            (actualStartVal && !actualEndVal) ||
            (!actualStartVal && actualEndVal)
          ) {
            setError('Both actual start and end time are required, or clear both');
            setLoading(false);
            return;
          }

          let actStartAt: string | null = null;
          let actEndAt: string | null = null;
          if (actualStartVal && actualEndVal) {
            const bDate = dateInKolkata(block.start_at);
            actStartAt = kolkataTimeToUTC(bDate, actualStartVal);
            actEndAt = kolkataTimeToUTC(bDate, actualEndVal);
            if (actualEndVal <= actualStartVal) {
              actEndAt = kolkataTimeToUTC(addDays(bDate, 1), actualEndVal);
            }
          }

          await api.setBlockActual(block.id, {
            actual_start_at: actStartAt,
            actual_end_at: actEndAt,
          });
        }

        await api.updateBlock(block.id, {
          title: cleanTitle,
          category_id: categoryId,
          note: note.trim(),
          status: block.status,
          skip_reason: block.skip_reason,
          start_at: block.start_at,
          end_at: block.end_at,
          kind: 'planned',
          task_id: taskId,
        });
      }

      showToast('Block updated', 'success');
      await refreshDebt();
      onSaved?.();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'LOGGED_IN_FUTURE') {
          setError('You can only log time that already happened');
        } else if (err.code === 'TIME_CHANGE_REQUIRES_MOVE') {
          setError('Time change requires move');
        } else {
          setError(err.message);
        }
      } else {
        setError(err instanceof Error ? err.message : 'Failed to update block');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <ModalHeader
        title={isLogged ? 'Edit logged block' : 'Edit planned block'}
        onClose={onClose}
      />
      <form onSubmit={handleSubmit}>
        {error ? <div className="error-box">{error}</div> : null}

        <div className="form-group">
          <label className="form-label" htmlFor="edit-title">
            Title
          </label>
          <input
            type="text"
            id="edit-title"
            className="form-input"
            maxLength={255}
            required
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="form-group">
          <label className="form-label">Task <span className="form-optional">optional</span></label>
          <TaskSelect
            selectedTaskId={taskId}
            selectedTaskTitle={taskTitle}
            today={today}
            onSelect={(selectedTask) => {
              if (selectedTask) {
                setTaskId(selectedTask.id);
                setTaskTitle(selectedTask.title);
              } else {
                setTaskId(null);
                setTaskTitle(null);
              }
            }}
          />
        </div>

        <div className="form-group">
          <span className="form-label">Category</span>
          <CategoryChips
            categories={categories}
            prefix="edit-cat"
            selectedId={categoryId}
            onChange={setCategoryId}
            allowNone={block.category_id === null}
          />
        </div>

        {isLogged ? (
          <>
            <div className="form-group">
              <label className="form-label" htmlFor="edit-date">
                Date
              </label>
              <input
                type="date"
                id="edit-date"
                className="form-input"
                value={dateVal}
                required
                onChange={(e) => setDateVal(e.target.value)}
              />
            </div>
            <div className="form-row">
              <div className="form-group">
                <label className="form-label" htmlFor="edit-start">
                  Start
                </label>
                <input
                  type="time"
                  id="edit-start"
                  className="form-input"
                  value={startVal}
                  required
                  onChange={(e) => setStartVal(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="edit-end">
                  End
                </label>
                <input
                  type="time"
                  id="edit-end"
                  className="form-input"
                  value={endVal}
                  required
                  onChange={(e) => setEndVal(e.target.value)}
                />
              </div>
            </div>
            <DurationHint
              startTime={startVal}
              endTime={endVal}
              id="edit-duration-hint"
            />
          </>
        ) : (
          <>
            <div className="form-hint" style={{ marginBottom: '14px' }}>
              Time: {formatTimeKolkata(block.start_at)}–{formatTimeKolkata(block.end_at)} (use move on the card to reschedule)
            </div>
            <div className="form-group">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '6px',
                }}
              >
                <span className="form-label" style={{ marginBottom: 0 }}>
                  Actual time <span className="form-optional">optional</span>
                </span>
                {actualStartVal || actualEndVal ? (
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{
                      height: 'auto',
                      padding: '0 4px',
                      fontSize: '12px',
                    }}
                    onClick={() => {
                      setActualStartVal('');
                      setActualEndVal('');
                    }}
                  >
                    Clear
                  </button>
                ) : null}
              </div>
              <div className="form-row">
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="edit-actual-start">
                    Start
                  </label>
                  <input
                    type="time"
                    id="edit-actual-start"
                    className="form-input"
                    value={actualStartVal}
                    onChange={(e) => setActualStartVal(e.target.value)}
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="edit-actual-end">
                    End
                  </label>
                  <input
                    type="time"
                    id="edit-actual-end"
                    className="form-input"
                    value={actualEndVal}
                    onChange={(e) => setActualEndVal(e.target.value)}
                  />
                </div>
              </div>
            </div>
          </>
        )}

        <div className="form-group">
          <label className="form-label" htmlFor="edit-note">
            Note <span className="form-optional">optional</span>
          </label>
          <textarea
            id="edit-note"
            className="form-textarea"
            rows={2}
            placeholder="Links, context or a checklist"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <ModalFooter
          primaryLabel="Save changes"
          onCancel={onClose}
          disabled={loading}
        />
      </form>
    </>
  );
}
