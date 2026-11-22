'use client';

import React, { useState } from 'react';
import { Block, SkipReason } from '@/lib/types';
import { ModalHeader, ModalFooter } from './parts';
import { displayTitle } from '@/lib/privacy';

interface SkipReasonModalProps {
  block: Block;
  onClose: () => void;
  onConfirm: (reason: string, note: string) => void;
}

// Matches the server's limit on skip notes.
export const SKIP_NOTE_MAX = 500;

export const SKIP_REASON_LABELS: Record<string, string> = {
  tired: 'Low energy',
  distracted: 'Distracted',
  overran: 'Previous block overran',
  priorities_changed: 'Priorities changed',
  other: 'Something else',
};

const REASONS: Array<{ key: SkipReason; label: string; desc: string }> = [
  { key: 'tired', label: 'Low energy', desc: 'Short on sleep or physically tired' },
  { key: 'distracted', label: 'Distracted', desc: 'Phone, feeds or a wandering mind' },
  { key: 'overran', label: 'Previous block overran', desc: 'Something earlier took longer' },
  {
    key: 'priorities_changed',
    label: 'Priorities changed',
    desc: 'Something more urgent came up',
  },
  { key: 'other', label: 'Something else', desc: 'Anything not covered above' },
];

export function SkipReasonModal({
  block,
  onClose,
  onConfirm,
}: SkipReasonModalProps) {
  const [selectedReason, setSelectedReason] = useState<SkipReason>('tired');
  const [note, setNote] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm(selectedReason, note.trim());
    onClose();
  };

  return (
    <>
      <ModalHeader
        title="Why was it skipped?"
        sub={displayTitle(block)}
        onClose={onClose}
      />
      <form id="skip-reason-form" onSubmit={handleSubmit}>
        <div className="radio-list">
          {REASONS.map((r) => (
            <label key={r.key} className="radio-card">
              <input
                type="radio"
                name="skip_reason"
                value={r.key}
                checked={selectedReason === r.key}
                onChange={() => setSelectedReason(r.key)}
              />
              <span className="radio-text">
                <span>{r.label}</span>
                <small>{r.desc}</small>
              </span>
            </label>
          ))}
        </div>
        <div className="form-group" style={{ marginTop: '12px' }}>
          <label className="form-label" htmlFor="skip-note">
            What happened? <span style={{ color: 'var(--text-3)', fontWeight: 400 }}>(optional)</span>
          </label>
          <textarea
            id="skip-note"
            className="form-textarea"
            rows={2}
            maxLength={SKIP_NOTE_MAX}
            placeholder="A line for your weekly review, e.g. stayed up late, so slept in"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <ModalFooter
          primaryLabel="Mark skipped"
          variant="btn-danger"
          onCancel={onClose}
        />
      </form>
    </>
  );
}
