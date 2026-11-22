'use client';

import React from 'react';
import { Block } from '@/lib/types';
import { ModalHeader, ModalFooter } from './parts';
import { displayTitle } from '@/lib/privacy';

interface WhatDidYouDoModalProps {
  block: Block;
  onClose: () => void;
  onLogIt: () => void;
}

export function WhatDidYouDoModal({
  block,
  onClose,
  onLogIt,
}: WhatDidYouDoModalProps) {
  return (
    <>
      <ModalHeader
        title="What did you do instead?"
        sub={displayTitle(block)}
        onClose={onClose}
      />
      <div style={{ padding: '8px 0 16px', fontSize: '14px', color: 'var(--text-2)' }}>
        You skipped this block. Record what you actually spent this time on to keep your timeline accurate.
      </div>
      <ModalFooter
        primaryLabel="Log it"
        cancelLabel="Nothing to log"
        onCancel={onClose}
        onClickPrimary={() => {
          onClose();
          onLogIt();
        }}
        type="button"
      />
    </>
  );
}
