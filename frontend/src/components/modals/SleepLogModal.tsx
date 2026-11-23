'use client';

import React, { useState } from 'react';
import { LogSleepPayload, SleepLog } from '@/lib/types';
import {
  formatTimeKolkata,
  kolkataTimeToUTC,
  addDays,
} from '@/lib/timezone';
import { useToast } from '@/components/providers/ToastProvider';
import {
  ModalHeader,
  ModalFooter,
  StarRating,
  friendlyDate,
  minutesBetween,
  spanLabel,
} from './parts';

interface SleepLogModalProps {
  defaultDate: string;
  targetBedtime?: string;
  targetWake?: string;
  existingLog?: SleepLog | null;
  onClose: () => void;
  onSave: (logData: LogSleepPayload) => void;
  // View someone else's sleep (partner view): same layout, nothing editable.
  readOnly?: boolean;
  ownerName?: string;
}

export function SleepLogModal({
  defaultDate,
  targetBedtime,
  targetWake,
  existingLog,
  onClose,
  onSave,
  readOnly = false,
  ownerName,
}: SleepLogModalProps) {
  const { showToast } = useToast();
  const [bedVal, setBedVal] = useState(() =>
    existingLog
      ? formatTimeKolkata(existingLog.sleep_at)
      : targetBedtime || '23:00'
  );
  const [wakeVal, setWakeVal] = useState(() =>
    existingLog
      ? formatTimeKolkata(existingLog.wake_at)
      : targetWake || '07:00'
  );
  const [quality, setQuality] = useState(existingLog?.quality || 4);

  const mins = minutesBetween(bedVal, wakeVal);
  const isUnderSix = mins < 360;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) {
      onClose();
      return;
    }
    const sleepDate =
      bedVal > wakeVal ? addDays(defaultDate, -1) : defaultDate;
    const sleepAt = kolkataTimeToUTC(sleepDate, bedVal);
    const wakeAt = kolkataTimeToUTC(defaultDate, wakeVal);

    const dMins = Math.round(
      (new Date(wakeAt).getTime() - new Date(sleepAt).getTime()) / 60000
    );
    if (dMins < 60 || dMins > 960) {
      showToast('Sleep must be between 1 and 16 hours', 'error');
      return;
    }

    onSave({
      date: defaultDate,
      sleep_at: sleepAt,
      wake_at: wakeAt,
      quality,
    });
    onClose();
  };

  return (
    <>
      <ModalHeader
        title={
          readOnly
            ? `${ownerName ? `${ownerName}'s` : 'Their'} sleep`
            : existingLog
              ? 'Edit sleep'
              : 'Log sleep'
        }
        sub={`Night before ${friendlyDate(defaultDate)}`}
        onClose={onClose}
      />
      <form id="sleep-log-form" onSubmit={handleSubmit}>
        <div className="form-row">
          <div className="form-group">
            <label className="form-label" htmlFor="sleep-bedtime">
              Fell asleep
            </label>
            <input
              type="time"
              id="sleep-bedtime"
              className="form-input"
              value={bedVal}
              required
              readOnly={readOnly}
              disabled={readOnly}
              onChange={(e) => setBedVal(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="sleep-waketime">
              Woke up
            </label>
            <input
              type="time"
              id="sleep-waketime"
              className="form-input"
              value={wakeVal}
              required
              readOnly={readOnly}
              disabled={readOnly}
              onChange={(e) => setWakeVal(e.target.value)}
            />
          </div>
        </div>
        <div
          id="sleep-calc-feedback"
          className={`duration-hint ${isUnderSix ? 'is-warn' : ''}`}
        >
          {`${spanLabel(mins)} of sleep${isUnderSix ? ' · under 6 hours' : ''}`}
        </div>
        <div className="form-group">
          <span className="form-label">Quality</span>
          <StarRating
            id="sleep-quality-stars"
            value={quality}
            label="Sleep quality"
            onChange={setQuality}
            readOnly={readOnly}
          />
        </div>
        {readOnly ? (
          <div className="modal-footer">
            <button type="button" className="btn-primary" onClick={onClose}>
              Close
            </button>
          </div>
        ) : (
          <ModalFooter
            primaryLabel={existingLog ? 'Save' : 'Log sleep'}
            onCancel={onClose}
          />
        )}
      </form>
    </>
  );
}
