'use client';

import React from 'react';
import { Block } from '@/lib/types';
import { formatTimeKolkata } from '@/lib/timezone';
import { Icon } from '@/components/Icon';
import { ModalHeader, friendlyDate, dateInKolkata } from './parts';

interface DebtDrawerProps {
  debtBlocks: Block[];
  onClose: () => void;
  onResolve: (block: Block, action: 'done' | 'partial' | 'skip') => void;
}

export function DebtDrawer({
  debtBlocks,
  onClose,
  onResolve,
}: DebtDrawerProps) {
  return (
    <>
      <ModalHeader
        title={`Unresolved blocks (${debtBlocks.length})`}
        sub="These ended without a status. Mark what actually happened."
        onClose={onClose}
      />
      <div className="modal-scroll">
        {debtBlocks.length === 0 ? (
          <div className="empty-desc">
            Nothing to resolve. Every past block has a status.
          </div>
        ) : (
          debtBlocks.map((b) => (
            <div key={b.id} className="resolve-item">
              <div className="resolve-info">
                <div className="resolve-title">{b.title}</div>
                <div className="resolve-meta">
                  <span
                    className="cat-dot"
                    style={{
                      backgroundColor: b.category_color || '#3a63d8',
                    }}
                  ></span>
                  {b.category_name || 'General'} ·{' '}
                  {friendlyDate(dateInKolkata(b.start_at))},{' '}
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
                    onResolve(b, 'done');
                  }}
                >
                  <Icon name="check" size={14} /> Done
                </button>
                <button
                  type="button"
                  className="action-btn btn-sm"
                  data-action="partial"
                  data-id={b.id}
                  onClick={() => {
                    onClose();
                    onResolve(b, 'partial');
                  }}
                >
                  Partial
                </button>
                <button
                  type="button"
                  className="action-btn btn-sm"
                  data-action="skip"
                  data-id={b.id}
                  onClick={() => {
                    onClose();
                    onResolve(b, 'skip');
                  }}
                >
                  Skip
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </>
  );
}
