'use client';

import React, { useState, useEffect } from 'react';
import { Block } from '@/lib/types';
import {
  blockMinutes,
  blockState,
  formatSpan,
} from '@/lib/today-layout';
import { dateInKolkata, formatTimeRange } from '@/lib/timezone';
import { isRunning, elapsedMs, formatClock, actualSummary, canStartBlock } from '@/lib/actual';
import { canDeleteBlock } from '@/lib/blocks';
import { SKIP_REASON_LABELS } from '@/components/modals/SkipReasonModal';
import { Icon } from '@/components/Icon';
import { ReactionBadges, ReactionPicker } from '@/components/BlockReactions';

interface BlockCardProps {
  block: Block;
  now: number;
  isNext?: boolean;
  isOpen: boolean;
  extraClass?: string;
  style?: React.CSSProperties;
  onToggleOpen: () => void;
  onAction?: (block: Block, action: string) => void;
  readOnly?: boolean;
}

export function BlockCard({
  block,
  now,
  isNext,
  isOpen,
  extraClass = '',
  style,
  onToggleOpen,
  onAction,
  readOnly = false,
}: BlockCardProps) {
  const [reactions, setReactions] = useState(block.reactions);
  useEffect(() => setReactions(block.reactions), [block.reactions]);
  const st = blockState(block, now);
  const mins = blockMinutes(block);
  const color = block.category_color || '#3a63d8';
  const running = isRunning(block);
  const [clockStr, setClockStr] = useState(() =>
    running ? formatClock(elapsedMs(block, now)) : ''
  );

  useEffect(() => {
    if (!running) return;
    setClockStr(formatClock(elapsedMs(block, Date.now())));

    const tick = () => {
      if (document.visibilityState === 'visible') {
        setClockStr(formatClock(elapsedMs(block, Date.now())));
      }
    };

    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [running, block]);

  const isLogged = st === 'logged';
  const displayTitle = block.category_private
    ? block.category_name || 'Private'
    : block.title;

  let badge: React.ReactNode = null;
  if (running) {
    badge = (
      <span
        className="bcard-badge now"
        style={{
          color: 'var(--accent)',
          fontVariantNumeric: 'tabular-nums',
          fontWeight: 600,
        }}
      >
        Running {clockStr}
      </span>
    );
  } else if (isLogged) {
    badge = (
      <span className="bcard-badge">
        <Icon name="clock" size={14} /> Logged
      </span>
    );
  } else if (st === 'current') {
    const left = Math.max(
      0,
      Math.round((Date.parse(block.end_at) - now) / 60000)
    );
    badge = (
      <span className="bcard-badge now">Now · {formatSpan(left)} left</span>
    );
  } else if (st === 'debt') {
    badge = <span className="bcard-badge">Unresolved</span>;
  } else if (st === 'done') {
    badge = (
      <span className="bcard-badge">
        <Icon name="circleCheck" size={14} /> Done
      </span>
    );
  } else if (st === 'partial') {
    badge = (
      <span className="bcard-badge">
        <Icon name="circleHalf" size={14} /> Partial
      </span>
    );
  } else if (st === 'skipped') {
    const reason = block.skip_reason
      ? ` · ${SKIP_REASON_LABELS[block.skip_reason] || block.skip_reason}`
      : '';
    badge = (
      <span className="bcard-badge">
        <Icon name="circleX" size={14} /> Skipped{reason}
      </span>
    );
  } else if (isNext) {
    badge = <span className="bcard-badge">Next</span>;
  }

  const movedBadge =
    !isLogged && block.move_count > 0 ? (
      <span
        className={`bcard-badge ${block.move_count >= 3 ? 'is-maxed' : ''}`}
      >
        Moved {block.move_count}×
      </span>
    ) : null;

  let progress: React.ReactNode = null;
  if (st === 'current') {
    const done = Math.min(
      100,
      Math.max(
        0,
        ((now - Date.parse(block.start_at)) / (mins * 60000)) * 100
      )
    );
    progress = (
      <div className="bcard-progress">
        <span style={{ width: `${done.toFixed(1)}%` }} />
      </div>
    );
  }

  const resolved = st === 'done' || st === 'partial' || st === 'skipped' || isLogged;
  const summaryLine = resolved ? actualSummary(block) : null;
  const blockDate = dateInKolkata(block.start_at);
  const canStart = canStartBlock(block, now, blockDate);

  const handleCardClick = () => {
    onToggleOpen();
  };

  const handleActionClick = (e: React.MouseEvent, action: string) => {
    e.stopPropagation();
    if (readOnly || !onAction) return;
    onAction(block, action);
  };

  const cardStyle: React.CSSProperties = {
    ...style,
    ['--cat' as string]: color,
  };

  return (
    <div
      className={`bcard is-${st} ${running ? 'is-running is-current' : ''} ${extraClass} ${isOpen ? 'is-open' : ''}`}
      style={cardStyle}
      onClick={handleCardClick}
    >
      <div className="bcard-top">
        <div className="bcard-title">{displayTitle}</div>
        {badge}
      </div>
      {block.task_id ? (
        <div
          className="bcard-subtask"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            fontSize: '12px',
            color: 'var(--text-2)',
            marginTop: '2px',
          }}
        >
          <Icon name="subtask" size={12} />
          <span>
            {block.category_private
              ? block.category_name || 'Private'
              : block.task_title || 'Task'}
          </span>
        </div>
      ) : null}
      <div className="bcard-meta">
        <span className="bcard-cat">
          <span className="cat-dot" style={{ backgroundColor: color }} />
          {block.category_name || 'General'}
        </span>
        <span>{formatTimeRange(block.start_at, block.end_at)}</span>
        <span>{formatSpan(mins)}</span>
        {movedBadge}
        <ReactionBadges reactions={reactions} />
      </div>
      {summaryLine ? (
        <div
          className="bcard-actual"
          style={{
            fontSize: '12px',
            color: 'var(--text-3)',
            marginTop: '3px',
          }}
        >
          {summaryLine}
        </div>
      ) : null}
      {progress}
      {block.note && !block.category_private ? (
        <div className="bcard-note">{block.note}</div>
      ) : null}
      {st === 'skipped' && block.skip_note && !block.category_private ? (
        <div className="bcard-note">Skipped: {block.skip_note}</div>
      ) : null}
      {(block.warnings || []).map((w, i) => (
        <div key={i} className="bcard-warn">
          {w}
        </div>
      ))}
      {readOnly && isOpen ? (
        <ReactionPicker
          block={{ ...block, reactions }}
          onChange={(b) => setReactions(b.reactions)}
        />
      ) : null}
      {!readOnly ? (
        <div className="bcard-actions">
          {isLogged ? (
            <>
              <button
                type="button"
                className="action-btn btn-sm"
                data-action="edit"
                onClick={(e) => handleActionClick(e, 'edit')}
              >
                <Icon name="edit" size={14} /> Edit
              </button>
              <span className="spacer" />
              <button
                type="button"
                className="btn-icon"
                data-action="delete"
                title="Delete block"
                aria-label="Delete block"
                onClick={(e) => handleActionClick(e, 'delete')}
              >
                <Icon name="trash" size={16} />
              </button>
            </>
          ) : (
            <>
              {running ? (
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  data-action="stop"
                  onClick={(e) => handleActionClick(e, 'stop')}
                >
                  <Icon name="stop" size={14} /> Stop
                </button>
              ) : canStart ? (
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  data-action="start"
                  onClick={(e) => handleActionClick(e, 'start')}
                >
                  <Icon name="play" size={14} /> Start
                </button>
              ) : null}
              <button
                type="button"
                className={`action-btn btn-sm ${block.status === 'done' ? 'active' : ''}`}
                data-action="done"
                aria-pressed={block.status === 'done'}
                disabled={block.status === 'done'}
                onClick={(e) => handleActionClick(e, 'done')}
              >
                <Icon name="check" size={14} /> Done
              </button>
              <button
                type="button"
                className={`action-btn btn-sm ${block.status === 'partial' ? 'active' : ''}`}
                data-action="partial"
                aria-pressed={block.status === 'partial'}
                disabled={block.status === 'partial'}
                onClick={(e) => handleActionClick(e, 'partial')}
              >
                Partial
              </button>
              <button
                type="button"
                className={`action-btn btn-sm ${block.status === 'skipped' ? 'active' : ''}`}
                data-action="skip"
                aria-pressed={block.status === 'skipped'}
                disabled={block.status === 'skipped'}
                onClick={(e) => handleActionClick(e, 'skip')}
              >
                Skip
              </button>
              {!resolved ? (
                <>
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    data-action="push-tomorrow"
                    onClick={(e) => handleActionClick(e, 'push-tomorrow')}
                  >
                    Push to tomorrow
                  </button>
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    data-action="move"
                    onClick={(e) => handleActionClick(e, 'move')}
                  >
                    Move <Icon name="arrowRight" size={14} />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="action-btn btn-sm"
                  data-action="undo"
                  onClick={(e) => handleActionClick(e, 'undo')}
                >
                  Undo
                </button>
              )}
              <button
                type="button"
                className="action-btn btn-sm"
                data-action="edit"
                onClick={(e) => handleActionClick(e, 'edit')}
              >
                <Icon name="edit" size={14} /> Edit
              </button>
              {canDeleteBlock(block, now) ? (
                <>
                  <span className="spacer" />
                  <button
                    type="button"
                    className="btn-icon"
                    data-action="delete"
                    title="Delete block"
                    aria-label="Delete block"
                    onClick={(e) => handleActionClick(e, 'delete')}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
