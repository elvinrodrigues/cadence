'use client';

import React, { useMemo, useState } from 'react';
import { Block } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { formatTimeKolkata } from '@/lib/timezone';
import { displayTitle } from '@/lib/privacy';
import {
  ReplanChoice,
  ReplanItem,
  dayEndMs,
  makeItFit,
  planReplan,
  replanRequest,
} from '@/lib/replan';
import { useToast } from '@/components/providers/ToastProvider';
import { ModalHeader, ModalFooter } from './parts';

interface ReplanModalProps {
  blocks: Block[];
  date: string;
  bedtime: string | undefined;
  onClose: () => void;
  onApplied: () => void | Promise<void>;
}

const CHOICES: Array<{ key: ReplanChoice; label: string; hint: string }> = [
  { key: 'shift', label: 'Shift', hint: 'Move later to fit' },
  { key: 'pin', label: 'Keep', hint: 'Keep its time (e.g. a lecture)' },
  { key: 'tomorrow', label: 'Tomorrow', hint: 'Same time tomorrow' },
  { key: 'drop', label: 'Drop', hint: 'Mark skipped' },
];

function span(startAt: string, endAt: string): string {
  return `${formatTimeKolkata(startAt)}–${formatTimeKolkata(endAt)}`;
}

function outcome(item: ReplanItem): { text: string; tone: '' | 'is-warn' | 'is-muted' } {
  if (item.choice === 'drop') return { text: 'Dropped', tone: 'is-warn' };
  if (!item.fits) return { text: "Doesn't fit · tomorrow", tone: 'is-warn' };
  if (item.choice === 'tomorrow') return { text: 'Tomorrow', tone: 'is-muted' };
  if (!item.changed || !item.startAt || !item.endAt) return { text: 'Unchanged', tone: 'is-muted' };
  return { text: span(item.startAt, item.endAt), tone: '' };
}

export function ReplanModal({ blocks, date, bedtime, onClose, onApplied }: ReplanModalProps) {
  const { showToast } = useToast();
  // Fixed when the preview opens so the plan doesn't jump while choosing.
  const [nowMs] = useState(() => Date.now());
  const endMs = useMemo(() => dayEndMs(date, bedtime), [date, bedtime]);
  const [choices, setChoices] = useState<Record<number, ReplanChoice>>({});
  const [saving, setSaving] = useState(false);

  const plan = useMemo(() => planReplan(blocks, nowMs, endMs, choices), [blocks, nowMs, endMs, choices]);
  const request = useMemo(() => replanRequest(plan), [plan]);
  const changes = request.moves.length + request.drops.length;

  const setChoice = (id: number, choice: ReplanChoice) =>
    setChoices((prev) => ({ ...prev, [id]: choice }));

  const handleApply = async () => {
    if (changes === 0 || saving) return;
    setSaving(true);
    try {
      const res = await api.replanDay(request);
      const parts = [`${res.moved} moved`];
      if (res.dropped) parts.push(`${res.dropped} dropped`);
      showToast(`Re-planned: ${parts.join(', ')}`, 'success');
      onClose();
      await onApplied();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const message = err instanceof Error ? err.message : 'Failed to re-plan';
      showToast(message, 'error');
      if (err instanceof ApiError && err.code === 'REPLAN_CONFLICT') {
        onClose();
        await onApplied();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ModalHeader
        title="Re-plan rest of day"
        sub={`From ${formatTimeKolkata(new Date(nowMs).toISOString())} until bedtime ${formatTimeKolkata(new Date(endMs).toISOString())}`}
        onClose={onClose}
      />
      {plan.items.length === 0 ? (
        <div className="info-box">Nothing left to re-plan today.</div>
      ) : (
        <>
          <p className="replan-help">
            Blocks keep their length and order. Tap <strong>Keep</strong> on anything that can&apos;t move.
            Each moved block counts as a move.
          </p>
          {plan.overflow > 0 ? (
            <div className="warning-box replan-overflow" role="status">
              <span>
                {plan.overflow === 1 ? '1 block doesn’t' : `${plan.overflow} blocks don’t`} fit before bedtime and
                will move to tomorrow.
              </span>
              <button
                type="button"
                className="action-btn btn-sm"
                id="btn-replan-fit"
                onClick={() => setChoices(makeItFit(blocks, nowMs, endMs, choices))}
              >
                Make it fit
              </button>
            </div>
          ) : null}
          <ul className="replan-list" aria-label="Blocks to re-plan">
            {plan.items.map((item) => {
              const out = outcome(item);
              return (
                <li key={item.block.id} className="replan-row">
                  <div className="replan-row-head">
                    <span
                      className="replan-dot"
                      style={{ backgroundColor: item.block.category_color || 'var(--text-3)' }}
                      aria-hidden="true"
                    />
                    <span className="replan-title">{displayTitle(item.block)}</span>
                  </div>
                  <div className="replan-times">
                    <span className="replan-was">{span(item.block.start_at, item.block.end_at)}</span>
                    <span aria-hidden="true">→</span>
                    <span className={`replan-now ${out.tone}`}>{out.text}</span>
                  </div>
                  <div className="replan-choices" role="radiogroup" aria-label={`What to do with ${displayTitle(item.block)}`}>
                    {CHOICES.map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        role="radio"
                        aria-checked={item.choice === c.key}
                        title={c.hint}
                        className={`replan-choice ${item.choice === c.key ? 'active' : ''}`}
                        onClick={() => setChoice(item.block.id, c.key)}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <ModalFooter
        primaryLabel={saving ? 'Saving…' : changes === 0 ? 'No changes' : `Apply ${changes} change${changes === 1 ? '' : 's'}`}
        type="button"
        id="btn-replan-apply"
        onCancel={onClose}
        onClickPrimary={handleApply}
        disabled={changes === 0 || saving}
      />
    </>
  );
}
