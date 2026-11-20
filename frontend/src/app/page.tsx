'use client';

import React, { Suspense, useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Block,
  CloseDayPayload,
  CreateBlockPayload,
  DailyReview,
  Habit,
  LogSleepPayload,
  SleepSummary,
} from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { addDays, getCurrentISTClock } from '@/lib/timezone';
import { minutesToHHMM, slotInGap } from '@/lib/today-layout';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { useModal } from '@/components/providers/ModalProvider';
import { useBlockActions } from '@/components/block-actions';
import { TodayHeader } from '@/components/today/TodayHeader';
import { Summary } from '@/components/today/Summary';
import { HabitsWidget } from '@/components/today/HabitsWidget';
import { TimelineList } from '@/components/today/TimelineList';
import { TimelineGrid } from '@/components/today/TimelineGrid';
import { DebtCard } from '@/components/today/DebtCard';
import { DayCloseCard } from '@/components/today/DayCloseCard';
import { CreateBlockModal } from '@/components/modals/CreateBlockModal';
import { SleepLogModal } from '@/components/modals/SleepLogModal';
import { ManageHabitsModal } from '@/components/modals/ManageHabitsModal';
import { CloseDayModal } from '@/components/modals/CloseDayModal';
import { SkipReasonModal } from '@/components/modals/SkipReasonModal';
import { DebtDrawer } from '@/components/modals/DebtDrawer';

interface TodayViewReadyProps {
  viewDate: string;
  today: string;
  onSetViewDate: (dateStr: string) => void;
}

function TodayViewReady({
  viewDate,
  today,
  onSetViewDate,
}: TodayViewReadyProps) {
  const { categories, settings, debt, now, isDesktop, refreshDebt } =
    useAppData();
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();

  const [blocks, setBlocks] = useState<Block[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [sleepSummary, setSleepSummary] = useState<SleepSummary | null>(null);
  const [todayReview, setTodayReview] = useState<DailyReview | null>(null);
  const [openBlockIds, setOpenBlockIds] = useState<Set<number>>(new Set());

  // Reset open cards when viewing a different date
  useEffect(() => {
    setOpenBlockIds(new Set());
  }, [viewDate]);

  // Sync day in URL with window.history.replaceState
  const syncDayInURL = useCallback(
    (newDate: string) => {
      const url = newDate === today ? '/' : `/?date=${newDate}`;
      if (typeof window !== 'undefined') {
        const currentURL = window.location.pathname + window.location.search;
        if (currentURL !== url) {
          window.history.replaceState(null, '', url);
        }
      }
    },
    [today]
  );

  const goToDay = useCallback(
    (dateStr: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return;
      onSetViewDate(dateStr);
      syncDayInURL(dateStr);
    },
    [onSetViewDate, syncDayInURL]
  );

  // Fetch data for viewDate
  const loadDayData = useCallback(async () => {
    try {
      const [fetchedBlocks, fetchedHabits, fetchedSleep, fetchedReview] =
        await Promise.all([
          api.getBlocksForDate(viewDate),
          api.getHabits(viewDate).catch(() => []),
          api.getSleepSummary(viewDate).catch(() => null),
          api.getDayReview(viewDate).catch(() => null),
        ]);
      setBlocks(fetchedBlocks || []);
      setHabits(fetchedHabits || []);
      setSleepSummary(fetchedSleep);
      setTodayReview(fetchedReview);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast('Failed to load today', 'error');
    }
  }, [viewDate, showToast]);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getBlocksForDate(viewDate),
      api.getHabits(viewDate).catch(() => []),
      api.getSleepSummary(viewDate).catch(() => null),
      api.getDayReview(viewDate).catch(() => null),
    ])
      .then(([b, h, s, r]) => {
        if (!active) return;
        setBlocks(b || []);
        setHabits(h || []);
        setSleepSummary(s);
        setTodayReview(r);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) return;
        if (active) showToast('Failed to load today', 'error');
      });

    return () => {
      active = false;
    };
  }, [viewDate, showToast]);

  const { handleBlockAction } = useBlockActions({
    onRefreshScreen: loadDayData,
  });

  const toggleBlockOpen = useCallback((id: number) => {
    setOpenBlockIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  // Keyboard navigation shortcuts
  useEffect(() => {
    const onKeydown = (e: KeyboardEvent) => {
      if (document.querySelector('.modal-backdrop')) return;
      if (
        e.target instanceof Element &&
        e.target.closest('input, textarea, select, button, [contenteditable]')
      ) {
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToDay(addDays(viewDate, -1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToDay(addDays(viewDate, 1));
      } else if (e.key === 't' || e.key === 'T') {
        goToDay(today);
      }
    };

    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, [viewDate, today, goToDay]);

  // Modal launchers
  const promptCreateBlock = useCallback(
    (defaultStart?: string, defaultEnd?: string) => {
      openModal(
        <CreateBlockModal
          categories={categories}
          defaultDate={viewDate}
          defaultStart={defaultStart}
          defaultEnd={defaultEnd}
          onClose={closeModal}
          onSubmit={async (blockData: CreateBlockPayload) => {
            try {
              await api.createBlock(blockData);
              showToast('Block planned', 'success');
              await refreshDebt();
              await loadDayData();
            } catch (err) {
              const message =
                err instanceof Error ? err.message : 'Failed to create block';
              showToast(message, 'error');
            }
          }}
        />
      );
    },
    [
      categories,
      viewDate,
      openModal,
      closeModal,
      showToast,
      refreshDebt,
      loadDayData,
    ]
  );

  const openSleepModal = useCallback(() => {
    openModal(
      <SleepLogModal
        defaultDate={viewDate}
        targetBedtime={settings.target_bedtime || '23:00'}
        targetWake={settings.target_wake || '07:00'}
        existingLog={sleepSummary?.today_log || null}
        onClose={closeModal}
        onSave={async (logData: LogSleepPayload) => {
          try {
            await api.logSleep(logData);
            showToast('Sleep logged', 'success');
            const newSleep = await api.getSleepSummary(viewDate);
            setSleepSummary(newSleep);
          } catch (err) {
            const message =
              err instanceof Error ? err.message : 'Failed to save sleep log';
            showToast(message, 'error');
          }
        }}
      />
    );
  }, [viewDate, settings, sleepSummary, openModal, closeModal, showToast]);

  const openManageHabitsModal = useCallback(async () => {
    try {
      const allHabits = await api.getAllHabits();
      const reload = async () => {
        const fresh = (await api.getHabits(viewDate)) || [];
        setHabits(fresh);
        openManageHabitsModal();
      };

      openModal(
        <ManageHabitsModal
          habits={allHabits || []}
          onClose={closeModal}
          onAdd={async (name) => {
            try {
              await api.createHabit(name);
              showToast('Habit added', 'success');
              await reload();
            } catch (err) {
              const message =
                err instanceof Error ? err.message : 'Failed to add habit';
              showToast(message, 'error');
            }
          }}
          onToggleActive={async (habit) => {
            try {
              if (habit.active) {
                await api.deactivateHabit(habit.id);
                showToast(`Paused "${habit.name}"`);
              } else {
                await api.activateHabit(habit.id);
                showToast(`Activated "${habit.name}"`);
              }
              await reload();
            } catch (err) {
              const message =
                err instanceof Error
                  ? err.message
                  : 'Failed to update habit';
              showToast(message, 'error');
            }
          }}
        />
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load habits';
      showToast('Failed to load habits: ' + message, 'error');
    }
  }, [viewDate, openModal, closeModal, showToast]);

  const handleToggleHabit = useCallback(
    async (habit: Habit) => {
      const newDone = !habit.done;
      try {
        await api.setHabitDone(habit.id, viewDate, newDone);
        const fresh = (await api.getHabits(viewDate)) || [];
        setHabits(fresh);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to update habit';
        showToast(message, 'error');
      }
    },
    [viewDate, showToast]
  );

  const openCloseDayModal = useCallback(() => {
    const leftoverBlocks = blocks.filter((b) => b.status === 'planned');

    const reopen = async () => {
      await refreshDebt();
      await loadDayData();
      const freshReview = await api
        .getDayReview(viewDate)
        .catch(() => null);
      setTodayReview(freshReview);
      const freshBlocks = await api.getBlocksForDate(viewDate);
      setBlocks(freshBlocks || []);
    };

    openModal(
      <CloseDayModal
        date={viewDate}
        unresolvedBlocks={leftoverBlocks}
        existingReview={todayReview}
        onClose={closeModal}
        onResolveBlock={async (block: Block, action: 'done' | 'skip') => {
          if (action === 'skip') {
            openModal(
              <SkipReasonModal
                block={block}
                onClose={closeModal}
                onConfirm={async (reason) => {
                  await api.updateStatus(block.id, 'skipped', reason);
                  showToast('Block resolved', 'success');
                  await reopen();
                }}
              />
            );
          } else {
            await api.updateStatus(block.id, action);
            showToast(`Marked ${action}: ${block.title}`, 'success');
            await reopen();
          }
        }}
        onSubmit={async (reviewData: CloseDayPayload) => {
          try {
            await api.closeDay(reviewData);
            showToast('Day closed', 'success');
            await refreshDebt();
            await loadDayData();
          } catch (err) {
            const message =
              err instanceof Error ? err.message : 'Failed to close day';
            showToast(message, 'error');
          }
        }}
      />
    );
  }, [
    blocks,
    viewDate,
    todayReview,
    openModal,
    closeModal,
    showToast,
    refreshDebt,
    loadDayData,
  ]);

  return (
    <div id="today-view" className="sub-view today">
      <TodayHeader
        viewDate={viewDate}
        currentDate={today}
        clock={getCurrentISTClock()}
        onGoToDay={goToDay}
        onPlanBlock={() => promptCreateBlock()}
      />

      <div className="today-grid">
        <div className="area-summary" id="summary-container">
          <Summary
            viewDate={viewDate}
            currentDate={today}
            now={now}
            blocks={blocks}
            habits={habits}
            settings={settings}
            sleepSummary={sleepSummary}
            onOpenSleepModal={openSleepModal}
          />
        </div>

        <div className="area-habits" id="habits-widget-container">
          <HabitsWidget
            habits={habits}
            viewIsFuture={viewDate > today}
            onToggleHabit={handleToggleHabit}
            onManageHabits={openManageHabitsModal}
          />
        </div>

        <div className="area-timeline">
          <div className="section-head section-head-mobile">
            <h2 className="section-title">Timeline</h2>
          </div>
          <div id="timeline-container">
            {isDesktop ? (
              <TimelineGrid
                viewDate={viewDate}
                now={now}
                blocks={blocks}
                settings={settings}
                openBlockIds={openBlockIds}
                onToggleBlockOpen={toggleBlockOpen}
                onBlockAction={handleBlockAction}
                onPlanInGap={(gap, atMin) => {
                  const slot = slotInGap(gap, atMin);
                  promptCreateBlock(
                    minutesToHHMM(slot.start),
                    minutesToHHMM(slot.end)
                  );
                }}
              />
            ) : (
              <TimelineList
                viewDate={viewDate}
                currentDate={today}
                now={now}
                blocks={blocks}
                settings={settings}
                openBlockIds={openBlockIds}
                onToggleBlockOpen={toggleBlockOpen}
                onBlockAction={handleBlockAction}
                onPlanBlock={() => promptCreateBlock()}
                onPlanInGap={(gap, atMin) => {
                  const slot = slotInGap(gap, atMin);
                  promptCreateBlock(
                    minutesToHHMM(slot.start),
                    minutesToHHMM(slot.end)
                  );
                }}
              />
            )}
          </div>
        </div>

        <div className="area-debt" id="debt-container">
          <DebtCard
            viewDate={viewDate}
            debtBlocks={debt.blocks}
            onResolveEarlier={() => {
              openModal(
                <DebtDrawer
                  debtBlocks={debt.blocks}
                  onClose={closeModal}
                  onResolve={async (
                    block: Block,
                    action: 'done' | 'partial' | 'skip'
                  ) => {
                    if (action === 'skip') {
                      openModal(
                        <SkipReasonModal
                          block={block}
                          onClose={closeModal}
                          onConfirm={async (reason) => {
                            try {
                              await api.updateStatus(block.id, 'skipped', reason);
                              showToast(`Resolved: ${block.title}`, 'success');
                              await refreshDebt();
                              await loadDayData();
                            } catch (err) {
                              const message =
                                err instanceof Error
                                  ? err.message
                                  : 'Failed to resolve block';
                              showToast(message, 'error');
                            }
                          }}
                        />
                      );
                    } else {
                      try {
                        await api.updateStatus(block.id, action);
                        showToast(`Marked ${action}: ${block.title}`, 'success');
                        await refreshDebt();
                        await loadDayData();
                      } catch (err) {
                        const message =
                          err instanceof Error
                            ? err.message
                            : 'Failed to resolve block';
                        showToast(message, 'error');
                      }
                    }
                  }}
                />
              );
            }}
          />
        </div>

        <div className="area-close" id="day-close-container">
          <DayCloseCard
            viewDate={viewDate}
            currentDate={today}
            blocks={blocks}
            settings={settings}
            review={todayReview}
            onOpenCloseDay={openCloseDayModal}
          />
        </div>
      </div>
    </div>
  );
}

function TodayViewContent() {
  const searchParams = useSearchParams();
  const { today } = useAppData();

  const requestedDate = searchParams.get('date');
  const validRequestedDate =
    requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : null;

  const [selectedDate, setSelectedDate] = useState<string | null>(
    validRequestedDate
  );

  useEffect(() => {
    if (validRequestedDate) {
      setSelectedDate(validRequestedDate);
    } else if (today) {
      setSelectedDate(today);
    }
  }, [validRequestedDate, today]);

  const viewDate = selectedDate ?? (validRequestedDate || today);

  if (!viewDate || !today) {
    return (
      <div className="app-shell-loading">
        <span>Loading today...</span>
      </div>
    );
  }

  return (
    <TodayViewReady
      viewDate={viewDate}
      today={today}
      onSetViewDate={setSelectedDate}
    />
  );
}

export default function TodayPage() {
  return (
    <Suspense
      fallback={
        <div className="app-shell-loading">
          <span>Loading today...</span>
        </div>
      }
    >
      <TodayViewContent />
    </Suspense>
  );
}
