'use client';

import React, { useState } from 'react';
import { Block, SkipReason } from '@/lib/types';
import { ModalHeader, ModalFooter } from './parts';
import { displayTitle } from '@/lib/privacy';

interface SkipReasonModalProps {
  block: Block;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}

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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm(selectedReason);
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
        <ModalFooter
          primaryLabel="Mark skipped"
          variant="btn-danger"
          onCancel={onClose}
        />
      </form>
    </>
  );
}
