'use client';

import React, { useState } from 'react';
import { Block } from '@/lib/types';
import {
  formatTimeKolkata,
  kolkataTimeToUTC,
  addDays,
  shiftIsoByDays,
} from '@/lib/timezone';
import {
  ModalHeader,
  ModalFooter,
  DurationHint,
  dateInKolkata,
} from './parts';
import { displayTitle } from '@/lib/privacy';

interface MoveModalProps {
  block: Block;
  onClose: () => void;
  onMove: (newStartAt: string, newEndAt: string, isTomorrow?: boolean) => void;
  onDrop?: () => void;
}

export function MoveModal({ block, onClose, onMove, onDrop }: MoveModalProps) {
  const moveCount = block.move_count || 0;
  const startMs = Date.parse(block.start_at);
  const isWithin24h = Date.now() >= startMs - 24 * 3600 * 1000;
  const isAtLimit = isWithin24h && moveCount >= 2;

  const [dateVal, setDateVal] = useState(() => dateInKolkata(block.start_at));
  const [startVal, setStartVal] = useState(() => formatTimeKolkata(block.start_at));
  const [endVal, setEndVal] = useState(() => formatTimeKolkata(block.end_at));

  if (isAtLimit) {
    return (
      <>
        <ModalHeader
          title="Move limit reached"
          sub={displayTitle(block)}
          onClose={onClose}
        />
        <div className="error-box">
          This block starts within 24 hours and has already moved {moveCount}{' '}
          times. Drop it, or shrink it to fit the time you have left today.
        </div>
        <ModalFooter
          primaryLabel="Drop block"
          cancelLabel="Keep as planned"
          variant="btn-danger"
          type="button"
          id="btn-drop-block"
          onCancel={onClose}
          onClickPrimary={() => {
            onClose();
            if (onDrop) onDrop();
          }}
        />
      </>
    );
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const newStartAt = kolkataTimeToUTC(dateVal, startVal);
    let newEndAt = kolkataTimeToUTC(dateVal, endVal);
    if (endVal <= startVal) {
      newEndAt = kolkataTimeToUTC(addDays(dateVal, 1), endVal); // crosses midnight
    }

    onMove(newStartAt, newEndAt);
    onClose();
  };

  const note = isWithin24h ? (
    <div className="info-box">
      This will be move {moveCount + 1} of 2 allowed within 24 hours of the
      start.
    </div>
  ) : (
    <div className="info-box">
      More than 24 hours out, so this move is free and doesn&apos;t count toward
      the limit.
    </div>
  );

  return (
    <>
      <ModalHeader title="Move block" sub={displayTitle(block)} onClose={onClose} />
      {note}
      <div style={{ marginBottom: '14px' }}>
        <button
          type="button"
          className="action-btn btn-sm"
          style={{ width: '100%', justifyContent: 'center' }}
          onClick={() => {
            const newStart = shiftIsoByDays(block.start_at, 1);
            const newEnd = shiftIsoByDays(block.end_at, 1);
            onMove(newStart, newEnd, true);
            onClose();
          }}
        >
          Tomorrow, same time
        </button>
      </div>
      <form id="move-block-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="move-date">
            Date
          </label>
          <input
            type="date"
            id="move-date"
            className="form-input"
            value={dateVal}
            required
            onChange={(e) => setDateVal(e.target.value)}
          />
        </div>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="move-start">
              Start
            </label>
            <input
              type="time"
              id="move-start"
              className="form-input"
              value={startVal}
              required
              onChange={(e) => setStartVal(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="move-end">
              End
            </label>
            <input
              type="time"
              id="move-end"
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
          id="move-duration"
        />
        <ModalFooter primaryLabel="Move block" onCancel={onClose} />
      </form>
    </>
  );
}
