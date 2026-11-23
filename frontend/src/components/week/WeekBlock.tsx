'use client';

import React from 'react';
import { Block } from '@/lib/types';
import { blockState } from '@/lib/today-layout';
import { formatTimeKolkata } from '@/lib/timezone';
import { actualSummary } from '@/lib/actual';
import { canDeleteBlock } from '@/lib/blocks';
import { Icon } from '@/components/Icon';
import { ReactionBadges } from '@/components/BlockReactions';

interface WeekBlockProps {
  block: Block;
  now: number;
  overlaps: boolean;
  isOpen: boolean;
  onToggleOpen: () => void;
  onAction?: (block: Block, action: string) => void;
  readOnly?: boolean;
}

export function WeekBlock({
  block,
  now,
  overlaps,
  isOpen,
  onToggleOpen,
  onAction,
  readOnly = false,
}: WeekBlockProps) {
  const st = blockState(block, now);
  const isLogged = st === 'logged';
  const displayTitle = block.category_private
    ? block.category_name || 'Private'
    : block.title;

  let statusIcon: React.ReactNode = null;
  if (isLogged) {
    statusIcon = <Icon name="clock" size={14} />;
  } else if (st === 'done') {
    statusIcon = <Icon name="circleCheck" size={14} />;
  } else if (st === 'partial') {
    statusIcon = <Icon name="circleHalf" size={14} />;
  } else if (st === 'skipped') {
    statusIcon = <Icon name="circleX" size={14} />;
  } else if (st === 'debt') {
    statusIcon = <Icon name="alert" size={14} />;
  } else if (st === 'current') {
    statusIcon = <span className="wblock-live" aria-label="In progress" />;
  }

  const resolved = st === 'done' || st === 'partial' || st === 'skipped' || isLogged;
  const summaryLine = resolved ? actualSummary(block) : null;

  const handleActionClick = (e: React.MouseEvent, action: string) => {
    e.stopPropagation();
    if (readOnly || !onAction) return;
    onAction(block, action);
  };

  return (
    <div
      className={`wblock is-${st} ${overlaps ? 'has-overlap' : ''} ${
        isOpen ? 'is-open' : ''
      }`}
      style={{ '--cat': block.category_color || '#3a63d8' } as React.CSSProperties}
      onClick={onToggleOpen}
    >
      <div className="wblock-top">
        <span className="wblock-time">
          {formatTimeKolkata(block.start_at)}–{formatTimeKolkata(block.end_at)}
        </span>
        <span className="wblock-status">{statusIcon}</span>
      </div>
      <div className="wblock-title">{displayTitle}</div>
      {summaryLine ? (
        <div
          className="wblock-actual"
          style={{
            fontSize: '11px',
            color: 'var(--text-3)',
            marginTop: '2px',
          }}
        >
          {summaryLine}
        </div>
      ) : null}
      {block.task_id ? (
        <div
          className="wblock-subtask"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '3px',
            fontSize: '11px',
            color: 'var(--text-2)',
            marginTop: '2px',
          }}
        >
          <Icon name="subtask" size={11} />
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {block.category_private
              ? block.category_name || 'Private'
              : block.task_title || 'Task'}
          </span>
        </div>
      ) : null}
      {block.reactions && block.reactions.length > 0 ? (
        <div className="wblock-meta">
          <ReactionBadges reactions={block.reactions} />
        </div>
      ) : null}
      {!isLogged && block.move_count > 0 ? (
        <div
          className={`wblock-meta ${
            block.move_count >= 3 ? 'is-maxed' : ''
          }`}
        >
          Moved {block.move_count}×
        </div>
      ) : null}
      {!readOnly ? (
        <div className="wblock-actions">
          {isLogged ? (
            <>
              <button
                type="button"
                className="action-btn btn-sm"
                data-action="edit"
                onClick={(e) => handleActionClick(e, 'edit')}
              >
                <Icon name="edit" size={12} /> Edit
              </button>
              <button
                type="button"
                className="action-btn btn-sm is-danger"
                data-action="delete"
                onClick={(e) => handleActionClick(e, 'delete')}
              >
                <Icon name="trash" size={12} /> Delete
              </button>
            </>
          ) : (
            <>
              {!resolved ? (
                <>
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    data-action="done"
                    onClick={(e) => handleActionClick(e, 'done')}
                  >
                    <Icon name="check" size={12} /> Done
                  </button>
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    data-action="skip"
                    onClick={(e) => handleActionClick(e, 'skip')}
                  >
                    Skip
                  </button>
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
                    Move
                  </button>
                </>
              ) : (
                <>
                  {block.status !== 'done' ? (
                    <button
                      type="button"
                      className="action-btn btn-sm"
                      data-action="done"
                      onClick={(e) => handleActionClick(e, 'done')}
                    >
                      <Icon name="check" size={12} /> Done
                    </button>
                  ) : null}
                  {block.status !== 'partial' ? (
                    <button
                      type="button"
                      className="action-btn btn-sm"
                      data-action="partial"
                      onClick={(e) => handleActionClick(e, 'partial')}
                    >
                      Partial
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="action-btn btn-sm"
                    data-action="undo"
                    onClick={(e) => handleActionClick(e, 'undo')}
                  >
                    Undo
                  </button>
                </>
              )}
              <button
                type="button"
                className="action-btn btn-sm"
                data-action="edit"
                onClick={(e) => handleActionClick(e, 'edit')}
              >
                <Icon name="edit" size={12} /> Edit
              </button>
              {canDeleteBlock(block, now) ? (
                <button
                  type="button"
                  className="action-btn btn-sm is-danger"
                  data-action="delete"
                  onClick={(e) => handleActionClick(e, 'delete')}
                >
                  <Icon name="trash" size={12} /> Delete
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
