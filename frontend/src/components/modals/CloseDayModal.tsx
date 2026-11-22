'use client';

import React, { useState } from 'react';
import { Block, CloseDayPayload, DailyReview } from '@/lib/types';
import { formatTimeKolkata, addDays } from '@/lib/timezone';
import { api } from '@/lib/api';
import { useModal } from '@/components/providers/ModalProvider';
import { Icon } from '@/components/Icon';
import { ModalHeader, ModalFooter, StarRating, friendlyDate } from './parts';
import { PickTasksModal } from './PickTasksModal';
import { displayTitle } from '@/lib/privacy';

interface CloseDayModalProps {
  date: string;
  unresolvedBlocks?: Block[];
  existingReview?: DailyReview | null;
  onClose: () => void;
  onResolveBlock?: (block: Block, action: 'done' | 'skip') => void;
  onSubmit: (reviewData: CloseDayPayload) => Promise<void> | void;
}

export function CloseDayModal({
  date,
  unresolvedBlocks,
  existingReview,
  onClose,
  onResolveBlock,
  onSubmit,
}: CloseDayModalProps) {
  const { openModal, closeModal } = useModal();
  const [rating, setRating] = useState(existingReview?.rating || 4);
  const [wins, setWins] = useState(existingReview?.wins || '');
  const [misses, setMisses] = useState(existingReview?.misses || '');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSubmit({
        date,
        rating,
        wins: wins.trim(),
        misses: misses.trim(),
      });
      const tomorrow = addDays(date, 1);
      const tomorrowPinned = await api
        .getTasks({ focus_date: tomorrow })
        .catch(() => []);
      if (tomorrowPinned.length < 3) {
        openModal(
          <PickTasksModal
            targetDate={tomorrow}
            heading="Pick tomorrow's top 3"
            onClose={closeModal}
          />
        );
      } else {
        onClose();
      }
    } catch {
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <ModalHeader
        title={existingReview ? 'Edit day review' : 'Close the day'}
        sub={friendlyDate(date)}
        onClose={onClose}
      />
      {unresolvedBlocks && unresolvedBlocks.length > 0 ? (
        <div className="leftover-box">
          <div className="leftover-title">
            <Icon name="alert" size={14} /> {unresolvedBlocks.length} block
            {unresolvedBlocks.length === 1 ? '' : 's'} still planned
          </div>
          <p className="leftover-sub">
            Resolve them now, or close anyway and they stay as debt.
          </p>
          {unresolvedBlocks.map((b) => (
            <div key={b.id} className="resolve-item">
              <div className="resolve-info">
                <div className="resolve-title">{displayTitle(b)}</div>
                <div className="resolve-meta">
                  {formatTimeKolkata(b.start_at)}–{formatTimeKolkata(b.end_at)}
                </div>
              </div>
              <div className="resolve-actions">
                <button
                  type="button"
                  className="action-btn btn-sm"
                  data-action="done"
                  data-id={b.id}
                  onClick={() => {
                    onClose();
                    if (onResolveBlock) onResolveBlock(b, 'done');
                  }}
                >
                  <Icon name="check" size={14} /> Done
                </button>
                <button
                  type="button"
                  className="action-btn btn-sm"
                  data-action="skip"
                  data-id={b.id}
                  onClick={() => {
                    onClose();
                    if (onResolveBlock) onResolveBlock(b, 'skip');
                  }}
                >
                  Skip
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <form id="close-day-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <span className="form-label">How did today go?</span>
          <StarRating
            id="review-stars"
            value={rating}
            label="Day rating"
            onChange={setRating}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="review-wins">
            A win
          </label>
          <textarea
            id="review-wins"
            className="form-textarea"
            rows={2}
            placeholder="Finished the DP set before lunch"
            value={wins}
            onChange={(e) => setWins(e.target.value)}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="review-misses">
            A miss, and what you&apos;d change
          </label>
          <textarea
            id="review-misses"
            className="form-textarea"
            rows={2}
            placeholder="Scrolled after lunch; phone goes in the drawer tomorrow"
            value={misses}
            onChange={(e) => setMisses(e.target.value)}
          />
        </div>
        <ModalFooter
          primaryLabel={existingReview ? 'Save review' : 'Close day'}
          onCancel={onClose}
          disabled={submitting}
        />
      </form>
    </>
  );
}
