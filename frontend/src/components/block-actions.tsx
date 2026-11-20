'use client';

import React, { useCallback } from 'react';
import { Block } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/providers/ToastProvider';
import { useModal } from '@/components/providers/ModalProvider';
import { useAppData } from '@/components/providers/AppDataProvider';
import { SkipReasonModal } from '@/components/modals/SkipReasonModal';
import { MoveModal } from '@/components/modals/MoveModal';

interface UseBlockActionsOptions {
  onRefreshScreen?: () => Promise<void> | void;
}

export function useBlockActions(options: UseBlockActionsOptions = {}) {
  const { onRefreshScreen } = options;
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();
  const { refreshDebt } = useAppData();

  const handleAction = useCallback(
    async (block: Block, action: string) => {
      const refreshAll = async () => {
        await refreshDebt();
        if (onRefreshScreen) {
          await onRefreshScreen();
        }
      };

      try {
        switch (action) {
          case 'done':
            await api.updateStatus(block.id, 'done');
            showToast('Marked as done!', 'success');
            await refreshAll();
            break;

          case 'partial':
            await api.updateStatus(block.id, 'partial');
            showToast('Marked as partial', 'info');
            await refreshAll();
            break;

          case 'skip':
            openModal(
              <SkipReasonModal
                block={block}
                onClose={closeModal}
                onConfirm={async (reason) => {
                  try {
                    await api.updateStatus(block.id, 'skipped', reason);
                    showToast('Marked as skipped', 'info');
                    await refreshAll();
                  } catch (err) {
                    const message =
                      err instanceof Error ? err.message : 'Failed to skip block';
                    showToast(message, 'error');
                  }
                }}
              />
            );
            return;

          case 'move':
            openModal(
              <MoveModal
                block={block}
                onClose={closeModal}
                onMove={async (newStart, newEnd) => {
                  try {
                    await api.moveBlock(block.id, newStart, newEnd);
                    showToast('Block rescheduled', 'success');
                    await refreshAll();
                  } catch (err) {
                    const message =
                      err instanceof Error ? err.message : 'Failed to move block';
                    showToast(message, 'error');
                  }
                }}
                onDrop={() => {
                  openModal(
                    <SkipReasonModal
                      block={block}
                      onClose={closeModal}
                      onConfirm={async (reason) => {
                        try {
                          await api.updateStatus(block.id, 'skipped', reason);
                          showToast(
                            'Block dropped and marked skipped',
                            'info'
                          );
                          await refreshAll();
                        } catch (err) {
                          const message =
                            err instanceof Error
                              ? err.message
                              : 'Failed to drop block';
                          showToast(message, 'error');
                        }
                      }}
                    />
                  );
                }}
              />
            );
            return;

          case 'delete':
            if (confirm(`Delete "${block.title}"?`)) {
              try {
                await api.deleteBlock(block.id);
                showToast('Block deleted');
                await refreshAll();
              } catch (delErr) {
                if (delErr instanceof ApiError && delErr.status === 409) {
                  showToast(delErr.message, 'warning');
                  openModal(
                    <SkipReasonModal
                      block={block}
                      onClose={closeModal}
                      onConfirm={async (reason) => {
                        try {
                          await api.updateStatus(block.id, 'skipped', reason);
                          showToast('Block marked as skipped', 'info');
                          await refreshAll();
                        } catch (err) {
                          const message =
                            err instanceof Error
                              ? err.message
                              : 'Failed to skip block';
                          showToast(message, 'error');
                        }
                      }}
                    />
                  );
                  return;
                }
                throw delErr;
              }
            } else {
              return;
            }
            break;

          default:
            console.warn(`Unknown action: ${action}`);
            break;
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        const message =
          err instanceof Error ? err.message : 'Action failed';
        showToast(message, 'error');
      }
    },
    [showToast, openModal, closeModal, refreshDebt, onRefreshScreen]
  );

  return { handleBlockAction: handleAction };
}
