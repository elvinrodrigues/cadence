'use client';

import React from 'react';
import { Block } from '@/lib/types';
import { formatTimeRange } from '@/lib/timezone';
import { Icon } from '@/components/Icon';
import { ModalHeader } from './parts';

interface CheckInModalProps {
  block: Block;
  onClose: () => void;
  onAction: (block: Block, action: string) => void;
}

export function CheckInModal({ block, onClose, onAction }: CheckInModalProps) {
  const displayTitle = block.category_private
    ? block.category_name || 'Private'
    : block.title;
  const timeRange = formatTimeRange(block.start_at, block.end_at);
  const color = block.category_color || '#3a63d8';

  return (
    <>
      <ModalHeader title="How did it go?" onClose={onClose} />
      <div style={{ marginBottom: '18px' }}>
        <div
          style={{
            fontSize: '16px',
            fontWeight: 600,
            color: 'var(--text)',
            overflowWrap: 'anywhere',
          }}
        >
          {displayTitle}
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '13px',
            color: 'var(--text-2)',
            marginTop: '4px',
          }}
        >
          <span className="cat-dot" style={{ backgroundColor: color }} />
          <span>{block.category_name || 'General'}</span>
          <span>·</span>
          <span>{timeRange}</span>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        <button
          type="button"
          className="btn-primary"
          style={{ height: '38px' }}
          onClick={() => {
            onClose();
            onAction(block, 'done');
          }}
        >
          <Icon name="check" size={16} /> Done
        </button>
        <button
          type="button"
          className="action-btn"
          style={{ height: '38px' }}
          onClick={() => {
            onClose();
            onAction(block, 'partial');
          }}
        >
          Partial
        </button>
        <button
          type="button"
          className="action-btn"
          style={{ height: '38px' }}
          onClick={() => {
            onClose();
            onAction(block, 'skip');
          }}
        >
          Skip
        </button>
        <button
          type="button"
          className="action-btn"
          style={{ height: '38px' }}
          onClick={() => {
            onClose();
            onAction(block, 'push-tomorrow');
          }}
        >
          Push to tomorrow
        </button>
      </div>
    </>
  );
}
