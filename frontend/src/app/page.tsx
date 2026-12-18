'use client';

import React, { Suspense, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Block,
  CloseDayPayload,
  CreateBlockPayload,
  DailyReview,
  FreeGap,
  Habit,
  LogSleepPayload,
  Settings,
  SleepSummary,
  Task,
  WeekTargets,
} from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { addDays, dateInKolkata, getCurrentISTClock, istHour, tomorrowOf } from '@/lib/timezone';
import { remindersBroken } from '@/lib/targets';
import {
  blockState,
  logPrefill,
  minutesIntoDay,
  minutesToHHMM,
  nowMinutesIntoDay,
  slotInGap,
  withActualWake,
} from '@/lib/today-layout';
import { isRunning, formatClock, elapsedMs } from '@/lib/actual';
import { shouldShowMorningCard } from '@/lib/routines';
import { Icon } from '@/components/Icon';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useView } from '@/components/providers/ViewProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { useModal } from '@/components/providers/ModalProvider';
import { useBlockActions } from '@/components/block-actions';
import { createInFlight } from '@/lib/inflight';
import { TodayHeader } from '@/components/today/TodayHeader';
import { PartnerNowChip } from '@/components/today/PartnerNowChip';
import { Summary } from '@/components/today/Summary';
import { HabitsWidget } from '@/components/today/HabitsWidget';
import { TimelineList } from '@/components/today/TimelineList';
import { TimelineGrid } from '@/components/today/TimelineGrid';
import { DebtCard } from '@/components/today/DebtCard';
import { DayCloseCard } from '@/components/today/DayCloseCard';
import { TopThreeCard } from '@/components/today/TopThreeCard';
import { DueTasksCard } from '@/components/today/DueTasksCard';
import { PickTasksModal } from '@/components/modals/PickTasksModal';
import { CreateBlockModal } from '@/components/modals/CreateBlockModal';
import { LogTimeModal } from '@/components/modals/LogTimeModal';
import { SleepLogModal } from '@/components/modals/SleepLogModal';
import { ManageHabitsModal } from '@/components/modals/ManageHabitsModal';
import { CloseDayModal } from '@/components/modals/CloseDayModal';
import { SkipReasonModal } from '@/components/modals/SkipReasonModal';
import { DebtDrawer } from '@/components/modals/DebtDrawer';
import { WhatDidYouDoModal } from '@/components/modals/WhatDidYouDoModal';
import { ReminderPromptCard } from '@/components/today/ReminderPromptCard';
import { RemindersBrokenCard } from '@/components/today/RemindersBrokenCard';
import { WeekTargetsCard } from '@/components/today/WeekTargetsCard';
import { CountdownChips } from '@/components/CountdownChips';
import { ReplanModal } from '@/components/modals/ReplanModal';
import { isBehind, replanCandidates } from '@/lib/replan';
import { CheckInModal } from '@/components/modals/CheckInModal';
import { RoutineModal } from '@/components/modals/RoutineModal';
import { displayTitle } from '@/lib/privacy';
import { useOnSynced } from '@/components/OfflineStatus';

interface TodayViewReadyProps {
  viewDate: string;
  today: string;
  checkinParam?: string | null;
  routineParam?: string | null;
  onSetViewDate: (dateStr: string) => void;
}

function TodayViewReady({
  viewDate,
  today,
  checkinParam,
  routineParam,
  onSetViewDate,
}: TodayViewReadyProps) {
  const router = useRouter();
  const { categories, settings, debt, overdueTasks, now, isDesktop, refreshDebt } =
    useAppData();
  const { partner, view, isPartnerView, isDemo, partnerLabel, setView } = useView();
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();

  const [blocks, setBlocks] = useState<Block[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [sleepSummary, setSleepSummary] = useState<SleepSummary | null>(null);
  const [partnerSettings, setPartnerSettings] = useState<Settings | null>(null);
  const activeSettings =
    isPartnerView && partnerSettings ? partnerSettings : settings;
  const daySettings = useMemo(
    () => withActualWake(activeSettings, sleepSummary?.today_log, viewDate),
    [activeSettings, sleepSummary, viewDate]
  );
  const [todayReview, setTodayReview] = useState<DailyReview | null>(null);
  const [pinnedTasks, setPinnedTasks] = useState<Task[]>([]);
  const [openTasks, setOpenTasks] = useState<Task[]>([]);
  const [openBlockIds, setOpenBlockIds] = useState<Set<number>>(new Set());
  const [dataLoaded, setDataLoaded] = useState(false);
  const [weekTargets, setWeekTargets] = useState<WeekTargets | null>(null);
  const [devicesBroken, setDevicesBroken] = useState(false);
  const handledCheckinRef = useRef<string | null>(null);
  const handledRoutineRef = useRef<string | null>(null);
  const [morningDismissed, setMorningDismissed] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setMorningDismissed(
        localStorage.getItem(`cadence:morning-dismissed:${viewDate}`) === 'true'
      );
    }
  }, [viewDate]);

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

  // Check reminders health once on mount for own view
  useEffect(() => {
    if (isPartnerView) return;
    let active = true;
    api
      .getPushDevices()
      .then((devs) => {
        if (active && devs && remindersBroken(devs)) {
          setDevicesBroken(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isPartnerView]);

  // Fetch data for viewDate
  const loadDayData = useCallback(async () => {
    try {
      const [
        fetchedBlocks,
        fetchedHabits,
        fetchedSleep,
        fetchedReview,
        fetchedPinned,
        fetchedOpen,
        fetchedSettings,
        fetchedTargets,
      ] = await Promise.all([
        api.getBlocksForDate(viewDate, view),
        api.getHabits(viewDate, view).catch(() => []),
        api.getSleepSummary(viewDate, view).catch(() => null),
        api.getDayReview(viewDate, view).catch(() => null),
        api.getTasks({ focus_date: viewDate }, view).catch(() => []),
        api.getTasks({ status: 'open' }, view).catch(() => []),
        view === 'partner'
          ? api.getSettings('partner').catch(() => null)
          : Promise.resolve(null),
        api.getTargets(viewDate, view).catch(() => null),
      ]);
      setBlocks(fetchedBlocks || []);
      setHabits(fetchedHabits || []);
      setSleepSummary(fetchedSleep);
      setTodayReview(fetchedReview);
      setPinnedTasks(fetchedPinned || []);
      setOpenTasks(fetchedOpen || []);
      setPartnerSettings(fetchedSettings);
      setWeekTargets(fetchedTargets);
      setDataLoaded(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast('Failed to load today', 'error');
    }
  }, [viewDate, view, showToast]);
  useOnSynced(loadDayData);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getBlocksForDate(viewDate, view),
      api.getHabits(viewDate, view).catch(() => []),
      api.getSleepSummary(viewDate, view).catch(() => null),
      api.getDayReview(viewDate, view).catch(() => null),
      api.getTasks({ focus_date: viewDate }, view).catch(() => []),
      api.getTasks({ status: 'open' }, view).catch(() => []),
      view === 'partner'
        ? api.getSettings('partner').catch(() => null)
        : Promise.resolve(null),
      api.getTargets(viewDate, view).catch(() => null),
    ])
      .then(([b, h, s, r, p, o, setts, tgts]) => {
        if (!active) return;
        setBlocks(b || []);
        setHabits(h || []);
        setSleepSummary(s);
        setTodayReview(r);
        setPinnedTasks(p || []);
        setOpenTasks(o || []);
        setPartnerSettings(setts);
        setWeekTargets(tgts);
        setDataLoaded(true);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) return;
        if (active) showToast('Failed to load today', 'error');
      });

    return () => {
      active = false;
    };
  }, [viewDate, view, showToast]);

  const { handleBlockAction } = useBlockActions({
    onRefreshScreen: loadDayData,
  });

  useEffect(() => {
    if (
      isPartnerView ||
      !checkinParam ||
      handledCheckinRef.current === checkinParam ||
      !dataLoaded
    ) {
      return;
    }
    handledCheckinRef.current = checkinParam;

    const targetId = parseInt(checkinParam, 10);
    const block = blocks.find((b) => b.id === targetId);

    if (typeof window !== 'undefined') {
      const currentParams = new URLSearchParams(window.location.search);
      currentParams.delete('checkin');
      const qs = currentParams.toString();
      const newUrl = qs ? `/?${qs}` : '/';
      router.replace(newUrl);
    }

    if (block) {
      if (block.kind === 'planned' && block.status === 'planned') {
        openModal(
          <CheckInModal
            block={block}
            onClose={closeModal}
            onAction={handleBlockAction}
          />
        );
      } else {
        showToast('Already marked');
      }
    }
  }, [
    isPartnerView,
    checkinParam,
    dataLoaded,
    blocks,
    router,
    openModal,
    closeModal,
    handleBlockAction,
    showToast,
  ]);

  useEffect(() => {
    if (
      isPartnerView ||
      !routineParam ||
      handledRoutineRef.current === routineParam ||
      !dataLoaded
    ) {
      return;
    }
    handledRoutineRef.current = routineParam;

    if (typeof window !== 'undefined') {
      const currentParams = new URLSearchParams(window.location.search);
      currentParams.delete('routine');
      const qs = currentParams.toString();
      const newUrl = qs ? `/?${qs}` : '/';
      router.replace(newUrl);
    }

    if (routineParam === 'morning' || routineParam === 'evening') {
      openModal(
        <RoutineModal
          type={routineParam}
          date={routineParam === 'morning' ? today : viewDate}
          onClose={closeModal}
          onSuccess={loadDayData}
        />
      );
    }
  }, [
    isPartnerView,
    routineParam,
    dataLoaded,
    today,
    viewDate,
    router,
    openModal,
    closeModal,
    loadDayData,
  ]);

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

  const promptLogTime = useCallback(
    (defaults?: {
      date?: string;
      start?: string;
      end?: string;
      categoryId?: number | null;
      title?: string;
    }) => {
      openModal(
        <LogTimeModal
          defaultDate={defaults?.date || viewDate}
          defaultStart={defaults?.start}
          defaultEnd={defaults?.end}
          defaultCategoryId={defaults?.categoryId}
          defaultTitle={defaults?.title}
          onClose={closeModal}
          onSuccess={async () => {
            await refreshDebt();
            await loadDayData();
          }}
        />
      );
    },
    [viewDate, openModal, closeModal, refreshDebt, loadDayData]
  );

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
      } else if (!isPartnerView && (e.key === 'l' || e.key === 'L') && viewDate <= today) {
        e.preventDefault();
        promptLogTime();
      }
    };

    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, [viewDate, today, goToDay, promptLogTime, isPartnerView]);

  const handleLogUntrackedGap = useCallback(
    (gap: FreeGap, prefill?: { start: number; end: number }) => {
      const nowMin = nowMinutesIntoDay(viewDate, now);
      const computed = prefill || logPrefill(gap.start, gap.end, nowMin);
      promptLogTime({
        date: viewDate,
        start: minutesToHHMM(computed.start),
        end: minutesToHHMM(computed.end),
      });
    },
    [viewDate, now, promptLogTime]
  );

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

  const taskInFlight = useRef(createInFlight());

  const handleToggleTaskDone = useCallback(
    (task: Task) => taskInFlight.current(`task:${task.id}`, async () => {
      try {
        const nextStatus = task.status === 'done' ? 'open' : 'done';
        await api.setTaskStatus(task.id, nextStatus);
        showToast(
          nextStatus === 'done' ? 'Task marked done' : 'Task reopened',
          'success'
        );
        await refreshDebt();
        await loadDayData();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        const msg =
          err instanceof Error ? err.message : 'Failed to update task';
        showToast(msg, 'error');
      }
    }),
    [refreshDebt, loadDayData, showToast]
  );

  const handleTaskDueTomorrow = useCallback(
    async (task: Task) => {
      try {
        const tomorrow = tomorrowOf(today);
        await api.updateTask(task.id, {
          title: task.title,
          notes: task.notes,
          category_id: task.category_id,
          priority: task.priority,
          due_date: tomorrow,
          estimate_min: task.estimate_min,
        });
        showToast('Due date set to tomorrow', 'success');
        await refreshDebt();
        await loadDayData();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        const msg =
          err instanceof Error ? err.message : 'Failed to update due date';
        showToast(msg, 'error');
      }
    },
    [today, refreshDebt, loadDayData, showToast]
  );

  const handlePlanTask = useCallback(
    (task: Task) => {
      openModal(
        <CreateBlockModal
          categories={categories}
          defaultDate={viewDate}
          task={task}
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

  const handleOpenPickTasks = useCallback(() => {
    openModal(
      <PickTasksModal
        targetDate={viewDate}
        onClose={closeModal}
        onUpdated={async () => {
          await refreshDebt();
          await loadDayData();
        }}
      />
    );
  }, [viewDate, openModal, closeModal, refreshDebt, loadDayData]);

  const openSleepModal = useCallback(() => {
    openModal(
      <SleepLogModal
        defaultDate={viewDate}
        targetBedtime={settings.target_bedtime || '23:30'}
        targetWake={settings.target_wake || '06:30'}
        existingLog={sleepSummary?.today_log || null}
        readOnly={isPartnerView}
        ownerName={partnerLabel}
        onClose={closeModal}
        onSave={async (logData: LogSleepPayload) => {
          if (isPartnerView) return;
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
  }, [viewDate, settings, sleepSummary, openModal, closeModal, showToast, isPartnerView, partnerLabel]);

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
                onConfirm={async (reason, note) => {
                  await api.updateStatus(block.id, 'skipped', reason, note);
                  showToast('Block resolved', 'success');
                  await reopen();
                  if (Date.parse(block.start_at) < Date.now()) {
                    openModal(
                      <WhatDidYouDoModal
                        block={block}
                        onClose={closeModal}
                        onLogIt={() => {
                          const bDate = dateInKolkata(block.start_at);
                          const sMin = minutesIntoDay(bDate, block.start_at);
                          const eMin = minutesIntoDay(bDate, block.end_at);
                          const nMin = nowMinutesIntoDay(bDate, Date.now());
                          const prefill = logPrefill(sMin, eMin, nMin);
                          promptLogTime({
                            date: bDate,
                            start: minutesToHHMM(prefill.start),
                            end: minutesToHHMM(prefill.end),
                            categoryId: block.category_id,
                          });
                        }}
                      />
                    );
                  }
                }}
              />
            );
          } else {
            await api.updateStatus(block.id, action);
            showToast(`Marked ${action}: ${displayTitle(block)}`, 'success');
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
    promptLogTime,
  ]);

  const pinnedTaskIds = new Set(pinnedTasks.map((t) => t.id));
  const hasDueTasks =
    viewDate >= today &&
    openTasks.some((t) => {
      if (t.status !== 'open') return false;
      if (pinnedTaskIds.has(t.id)) return false;
      if (!t.due_date) return false;
      return t.due_date < today || t.due_date === viewDate;
    });

  const currentHourIST = istHour(now);
  const showMorningCard =
    !isPartnerView &&
    shouldShowMorningCard({
      viewDate,
      currentDate: today,
      currentHourIST,
      hasSleepLog: Boolean(sleepSummary?.today_log),
      top3Count: pinnedTasks.length,
      isDismissed: morningDismissed,
    });

  const handleDismissMorning = () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem(`cadence:morning-dismissed:${viewDate}`, 'true');
    }
    setMorningDismissed(true);
  };

  const handleOpenMorningRoutine = () => {
    openModal(
      <RoutineModal
        type="morning"
        date={today}
        onClose={closeModal}
        onSuccess={loadDayData}
      />
    );
  };

  const handleOpenEveningRoutine = () => {
    openModal(
      <RoutineModal
        type="evening"
        date={viewDate}
        onClose={closeModal}
        onSuccess={loadDayData}
      />
    );
  };

  const activeMobileBlock =
    viewDate === today
      ? blocks.find((b) => isRunning(b)) ||
        blocks.find(
          (b) =>
            b.kind === 'planned' &&
            b.status === 'planned' &&
            blockState(b, now) === 'current'
        )
      : null;


  const canReplan = !isPartnerView && viewDate === today;
  const replanLeft = canReplan ? replanCandidates(blocks).length : 0;
  const behind = canReplan && isBehind(blocks, now);
  const openReplan = () => {
    openModal(
      <ReplanModal
        blocks={blocks}
        date={viewDate}
        bedtime={settings.target_bedtime}
        onClose={closeModal}
        onApplied={async () => {
          await loadDayData();
          await refreshDebt();
        }}
      />
    );
  };

  return (
    <div id="today-view" className="sub-view today">
      {activeMobileBlock ? (
        <div className="today-now-banner" id="today-now-banner">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              minWidth: 0,
              overflow: 'hidden',
            }}
          >
            <span
              className="running-dot"
              style={{
                backgroundColor: isRunning(activeMobileBlock)
                  ? 'var(--accent)'
                  : 'var(--warning)',
              }}
              aria-hidden="true"
            />
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontSize: '13px',
                fontWeight: 500,
              }}
            >
              {activeMobileBlock.category_private
                ? activeMobileBlock.category_name || 'Private'
                : activeMobileBlock.title}{' '}
              ·{' '}
              {isRunning(activeMobileBlock)
                ? formatClock(elapsedMs(activeMobileBlock, now))
                : `${Math.max(
                    1,
                    Math.round(
                      (Date.parse(activeMobileBlock.end_at) - now) / 60000
                    )
                  )}m left`}
            </span>
          </div>
          <Link
            href="/now"
            className="action-btn btn-sm"
            style={{ flexShrink: 0, marginLeft: '8px' }}
          >
            Open
          </Link>
        </div>
      ) : null}

      <TodayHeader
        viewDate={viewDate}
        currentDate={today}
        clock={getCurrentISTClock()}
        onGoToDay={goToDay}
        onPlanBlock={() => promptCreateBlock()}
        onLogTime={() => promptLogTime()}
        readOnly={isPartnerView}
      />

      {behind ? (
        <div className="replan-banner" role="status" id="replan-banner">
          <span className="replan-banner-text">
            <Icon name="clock" size={14} /> Behind schedule
          </span>
          <button type="button" className="btn-primary btn-sm" id="btn-replan" onClick={openReplan}>
            Re-plan rest of day
          </button>
        </div>
      ) : null}

      <div className="today-chips-row">
        {partner && !isPartnerView && viewDate === today ? (
          <PartnerNowChip
            partnerLabel={partnerLabel}
            today={today}
            now={now}
            onOpenPartnerView={() => setView('partner')}
          />
        ) : null}
        <CountdownChips today={today} view={view} isPartnerView={isPartnerView} />
        {!behind && replanLeft > 0 ? (
          <button type="button" className="replan-chip" id="btn-replan-chip" onClick={openReplan}>
            Re-plan day
          </button>
        ) : null}
      </div>

      <div className="today-grid">
        {showMorningCard ? (
          <div className="side-card morning-card area-morning" id="start-day-card">
            <div className="close-body">
              <div className="side-card-title">
                <Icon name="sun" size={14} /> Start your day
              </div>
              <div className="side-card-sub">
                Log sleep, review today&apos;s plan, and pick top 3 priorities.
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
              <button
                type="button"
                className="btn-primary btn-sm"
                id="btn-start-morning-routine"
                onClick={handleOpenMorningRoutine}
              >
                Start routine
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                id="btn-dismiss-morning"
                onClick={handleDismissMorning}
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        <div className="area-top3" id="top-three-wrapper">
          <TopThreeCard
            viewDate={viewDate}
            tasks={pinnedTasks}
            readOnly={isPartnerView}
            onToggleDone={handleToggleTaskDone}
            onPlanTask={handlePlanTask}
            onOpenPickModal={handleOpenPickTasks}
          />
        </div>

        {!isPartnerView && !isDemo ? (
          <div className="area-reminder" id="reminder-prompt-wrapper">
            {devicesBroken ? <RemindersBrokenCard /> : null}
            <ReminderPromptCard />
          </div>
        ) : null}

        {hasDueTasks ? (
          <div className="area-due" id="due-tasks-wrapper">
            <DueTasksCard
              viewDate={viewDate}
              currentDate={today}
              tasks={openTasks}
              pinnedTaskIds={pinnedTaskIds}
              readOnly={isPartnerView}
              onToggleDone={handleToggleTaskDone}
              onPlanTask={handlePlanTask}
              onDueTomorrow={handleTaskDueTomorrow}
            />
          </div>
        ) : null}

        <div className="area-summary" id="summary-container">
          <Summary
            viewDate={viewDate}
            currentDate={today}
            now={now}
            blocks={blocks}
            habits={habits}
            settings={daySettings}
            sleepSummary={sleepSummary}
            readOnly={isPartnerView}
            onOpenSleepModal={openSleepModal}
          />
        </div>

        {weekTargets && (weekTargets.targets.length > 0 || !isPartnerView) ? (
          <div className="area-targets" id="week-targets-wrapper">
            <WeekTargetsCard
              weekTargets={weekTargets}
              isPartnerView={isPartnerView}
            />
          </div>
        ) : null}

        <div className="area-habits" id="habits-widget-container">
          <HabitsWidget
            habits={habits}
            viewIsFuture={viewDate > today}
            readOnly={isPartnerView}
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
                currentDate={today}
                now={now}
                blocks={blocks}
                settings={daySettings}
                openBlockIds={openBlockIds}
                readOnly={isPartnerView}
                onToggleBlockOpen={toggleBlockOpen}
                onBlockAction={handleBlockAction}
                onPlanInGap={(gap, atMin) => {
                  const slot = slotInGap(gap, atMin);
                  promptCreateBlock(
                    minutesToHHMM(slot.start),
                    minutesToHHMM(slot.end)
                  );
                }}
                onLogTimeInGap={handleLogUntrackedGap}
              />
            ) : (
              <TimelineList
                viewDate={viewDate}
                currentDate={today}
                now={now}
                blocks={blocks}
                settings={daySettings}
                openBlockIds={openBlockIds}
                readOnly={isPartnerView}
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
                onLogTimeInGap={handleLogUntrackedGap}
              />
            )}
          </div>
        </div>

        {!isPartnerView ? (
          <div className="area-debt" id="debt-container">
            <DebtCard
              viewDate={viewDate}
              debtBlocks={debt.blocks}
              onResolveEarlier={() => {
                openModal(
                  <DebtDrawer
                    debtBlocks={debt.blocks}
                    overdueTasks={overdueTasks}
                    onClose={closeModal}
                    onResolve={(block, action) => {
                      handleBlockAction(block, action);
                    }}
                    onTaskResolved={loadDayData}
                  />
                );
              }}
            />
          </div>
        ) : null}

        <div className="area-close" id="day-close-container">
          <DayCloseCard
            viewDate={viewDate}
            currentDate={today}
            blocks={blocks}
            settings={daySettings}
            review={todayReview}
            readOnly={isPartnerView}
            onOpenCloseDay={openCloseDayModal}
            onOpenEveningRoutine={handleOpenEveningRoutine}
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
  const checkinParam = searchParams.get('checkin');
  const routineParam = searchParams.get('routine');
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
      checkinParam={checkinParam}
      routineParam={routineParam}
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
