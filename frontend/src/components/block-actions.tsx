'use client';

import React, { useCallback, useRef } from 'react';
import { Block } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { isRunning } from '@/lib/actual';
import { dateInKolkata, shiftIsoByDays } from '@/lib/timezone';
import {
  logPrefill,
  minutesIntoDay,
  minutesToHHMM,
  nowMinutesIntoDay,
} from '@/lib/today-layout';
import { useToast } from '@/components/providers/ToastProvider';
import { useModal } from '@/components/providers/ModalProvider';
import { useAppData } from '@/components/providers/AppDataProvider';
import { SkipReasonModal } from '@/components/modals/SkipReasonModal';
import { MoveModal } from '@/components/modals/MoveModal';
import { EditBlockModal } from '@/components/modals/EditBlockModal';
import { WhatDidYouDoModal } from '@/components/modals/WhatDidYouDoModal';
import { LogTimeModal } from '@/components/modals/LogTimeModal';
import { TaskDonePromptModal } from '@/components/modals/TaskDonePromptModal';
import { CheckInModal } from '@/components/modals/CheckInModal';
import { displayTitle } from '@/lib/privacy';

interface UseBlockActionsOptions {
  onRefreshScreen?: () => Promise<void> | void;
}

export function useBlockActions(options: UseBlockActionsOptions = {}) {
  const { onRefreshScreen } = options;
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();
  const { refreshDebt, refreshRunning } = useAppData();
  // Status changes in flight, keyed "blockId:action", so double taps send one request.
  const inFlight = useRef(new Set<string>());

  const runAction = useCallback(
    async (block: Block, action: string) => {
      const refreshAll = async () => {
        await Promise.all([
          refreshDebt(),
          refreshRunning(),
        ]);
        if (onRefreshScreen) {
          await onRefreshScreen();
        }
      };

      const promptFollowUpIfPast = (b: Block) => {
        if (Date.parse(b.start_at) < Date.now()) {
          openModal(
            <WhatDidYouDoModal
              block={b}
              onClose={closeModal}
              onLogIt={() => {
                const bDate = dateInKolkata(b.start_at);
                const startMin = minutesIntoDay(bDate, b.start_at);
                const endMin = minutesIntoDay(bDate, b.end_at);
                const nowMin = nowMinutesIntoDay(bDate, Date.now());
                const prefill = logPrefill(startMin, endMin, nowMin);
                openModal(
                  <LogTimeModal
                    defaultDate={bDate}
                    defaultStart={minutesToHHMM(prefill.start)}
                    defaultEnd={minutesToHHMM(prefill.end)}
                    defaultCategoryId={b.category_id}
                    onClose={closeModal}
                    onSuccess={refreshAll}
                  />
                );
              }}
            />
          );
        }
      };

      const promptMoveLimitDrop = (b: Block) => {
        openModal(
          <MoveModal
            block={{ ...b, move_count: Math.max(b.move_count || 0, 2) }}
            onClose={closeModal}
            onMove={async (newStart, newEnd, isTomorrow) => {
              try {
                await api.moveBlock(b.id, newStart, newEnd);
                showToast(
                  isTomorrow ? 'Moved to tomorrow' : 'Block rescheduled',
                  'success'
                );
                await refreshAll();
              } catch (err) {
                if (err instanceof ApiError && err.code === 'MAX_MOVES_EXCEEDED') {
                  promptMoveLimitDrop(b);
                } else {
                  const message =
                    err instanceof Error ? err.message : 'Failed to move block';
                  showToast(message, 'error');
                }
              }
            }}
            onDrop={() => {
              openModal(
                <SkipReasonModal
                  block={b}
                  onClose={closeModal}
                  onConfirm={async (reason, note) => {
                    try {
                      await api.updateStatus(b.id, 'skipped', reason, note);
                      showToast(
                        'Block dropped and marked skipped',
                        'info'
                      );
                      await refreshAll();
                      promptFollowUpIfPast(b);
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
      };

      try {
        // If marking done/partial/skip on a running block, stop it first
        if (
          (action === 'done' || action === 'partial' || action === 'skip') &&
          isRunning(block)
        ) {
          try {
            await api.stopBlock(block.id);
          } catch {
            // If already stopped, continue
          }
        }

        switch (action) {
          case 'start':
            await api.startBlock(block.id);
            showToast('Block started', 'success');
            await refreshAll();
            break;

          case 'stop': {
            let stopped = block;
            try {
              stopped = await api.stopBlock(block.id);
            } catch (err) {
              if (err instanceof ApiError && err.code === 'NOT_STARTED') {
                // Ignore if not started
              } else {
                throw err;
              }
            }
            await refreshAll();
            openModal(
              <CheckInModal
                block={stopped}
                onClose={closeModal}
                onAction={handleAction}
              />
            );
            return;
          }

          case 'done':
            if (block.status === 'done') return; // already done: nothing to change
            await api.updateStatus(block.id, 'done');
            showToast('Marked as done', 'success');
            await refreshAll();
            if (block.task_id) {
              openModal(
                <TaskDonePromptModal
                  taskId={block.task_id}
                  taskTitle={block.task_title || 'task'}
                  onClose={closeModal}
                  onSuccess={refreshAll}
                />
              );
            }
            break;

          case 'partial':
            if (block.status === 'partial') return;
            await api.updateStatus(block.id, 'partial');
            showToast('Marked as partial', 'info');
            await refreshAll();
            break;

          case 'undo':
            // Back to planned (e.g. after a mis-click); a past block becomes unresolved again.
            if (block.status === 'planned') return;
            await api.updateStatus(block.id, 'planned');
            showToast('Back to planned', 'info');
            await refreshAll();
            break;

          case 'skip':
            openModal(
              <SkipReasonModal
                block={block}
                onClose={closeModal}
                onConfirm={async (reason, note) => {
                  try {
                    await api.updateStatus(block.id, 'skipped', reason, note);
                    showToast('Marked as skipped', 'info');
                    await refreshAll();
                    promptFollowUpIfPast(block);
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
                onMove={async (newStart, newEnd, isTomorrow) => {
                  try {
                    await api.moveBlock(block.id, newStart, newEnd);
                    showToast(
                      isTomorrow ? 'Moved to tomorrow' : 'Block rescheduled',
                      'success'
                    );
                    await refreshAll();
                  } catch (err) {
                    if (
                      err instanceof ApiError &&
                      err.code === 'MAX_MOVES_EXCEEDED'
                    ) {
                      promptMoveLimitDrop(block);
                    } else {
                      const message =
                        err instanceof Error
                          ? err.message
                          : 'Failed to move block';
                      showToast(message, 'error');
                    }
                  }
                }}
                onDrop={() => {
                  openModal(
                    <SkipReasonModal
                      block={block}
                      onClose={closeModal}
                      onConfirm={async (reason, note) => {
                        try {
                          await api.updateStatus(block.id, 'skipped', reason, note);
                          showToast(
                            'Block dropped and marked skipped',
                            'info'
                          );
                          await refreshAll();
                          promptFollowUpIfPast(block);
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

          case 'push-tomorrow': {
            const newStart = shiftIsoByDays(block.start_at, 1);
            const newEnd = shiftIsoByDays(block.end_at, 1);
            try {
              await api.moveBlock(block.id, newStart, newEnd);
              showToast('Moved to tomorrow', 'success');
              await refreshAll();
            } catch (err) {
              if (
                err instanceof ApiError &&
                err.code === 'MAX_MOVES_EXCEEDED'
              ) {
                promptMoveLimitDrop(block);
              } else {
                if (err instanceof ApiError && err.status === 401) return;
                const message =
                  err instanceof Error ? err.message : 'Failed to move block';
                showToast(message, 'error');
              }
            }
            break;
          }

          case 'edit':
            openModal(
              <EditBlockModal
                block={block}
                onClose={closeModal}
                onSaved={refreshAll}
              />
            );
            return;

          case 'delete':
            if (confirm(`Delete "${displayTitle(block)}"?`)) {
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
                      onConfirm={async (reason, note) => {
                        try {
                          await api.updateStatus(block.id, 'skipped', reason, note);
                          showToast('Block marked as skipped', 'info');
                          await refreshAll();
                          promptFollowUpIfPast(block);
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
    [showToast, openModal, closeModal, refreshDebt, refreshRunning, onRefreshScreen]
  );

  const handleAction = useCallback(
    async (block: Block, action: string) => {
      const guarded = ['done', 'partial', 'undo', 'start', 'stop', 'push-tomorrow'].includes(action);
      const key = `${block.id}:${action}`;
      if (guarded) {
        if (inFlight.current.has(key)) return;
        inFlight.current.add(key);
      }
      try {
        await runAction(block, action);
      } finally {
        if (guarded) inFlight.current.delete(key);
      }
    },
    [runAction]
  );

  return { handleBlockAction: handleAction };
}
