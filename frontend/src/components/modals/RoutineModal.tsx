'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Block, DailyReview, Habit, SleepLog, SleepSummary, Task } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import {
  addDays,
  dateInKolkata,
  formatTimeKolkata,
  formatTimeRange,
  kolkataTimeToUTC,
  tomorrowOf,
} from '@/lib/timezone';
import {
  accountedMinutes,
  blockMinutes,
  elapsedAwakeWindow,
  formatSpan,
  minutesToHHMM,
  nowMinutesIntoDay,
  untrackedGaps,
} from '@/lib/today-layout';
import {
  getMorningSteps,
  getEveningSteps,
  isSundayInKolkata,
  formatAccountedPct,
  MorningStep,
  EveningStep,
} from '@/lib/routines';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { Icon } from '@/components/Icon';
import { ModalHeader, StarRating, friendlyDate, minutesBetween, spanLabel } from './parts';
import { WeekLookback } from '@/components/review/WeekLookback';
import { CreateBlockModal } from './CreateBlockModal';
import { LogTimeModal } from './LogTimeModal';
import { SkipReasonModal } from './SkipReasonModal';
import { displayTitle } from '@/lib/privacy';

interface RoutineModalProps {
  type: 'morning' | 'evening';
  date: string;
  onClose: () => void;
  onSuccess?: () => void;
}

export function RoutineModal({
  type,
  date,
  onClose,
  onSuccess,
}: RoutineModalProps) {
  const router = useRouter();
  const { categories, settings, today, now, refreshDebt, refreshRunning } =
    useAppData();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [sleepLog, setSleepLog] = useState<SleepLog | null>(null);
  const [pinnedTasks, setPinnedTasks] = useState<Task[]>([]);
  const [openTasks, setOpenTasks] = useState<Task[]>([]);
  const [tomorrowPinned, setTomorrowPinned] = useState<Task[]>([]);
  const [existingReview, setExistingReview] = useState<DailyReview | null>(null);

  // Sub-modal overlay inside routine to preserve stepper state
  const [subModal, setSubModal] = useState<React.ReactNode | null>(null);

  // Dismissed untracked gaps for evening routine
  const [ignoredGapStarts, setIgnoredGapStarts] = useState<Set<number>>(
    new Set()
  );

  // Evening review inputs
  const [rating, setRating] = useState(4);
  const [wins, setWins] = useState('');
  const [misses, setMisses] = useState('');
  const [dayClosed, setDayClosed] = useState(false);

  // Sleep form inputs for morning routine
  const [bedVal, setBedVal] = useState(
    () => settings.target_bedtime || '23:00'
  );
  const [wakeVal, setWakeVal] = useState(() => settings.target_wake || '07:00');
  const [sleepQuality, setSleepQuality] = useState(4);

  // Task search state for Top 3 step
  const [taskSearch, setTaskSearch] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');

  // Determine steps
  const isSunday = isSundayInKolkata(date);
  const morningSteps = getMorningSteps({ isSleepLogged: Boolean(sleepLog) });
  const eveningSteps = getEveningSteps({ isSunday });
  const steps: Array<MorningStep | EveningStep> =
    type === 'morning' ? morningSteps : eveningSteps;

  const [stepIndex, setStepIndex] = useState(0);

  const loadData = useCallback(async () => {
    try {
      const tomorrow = addDays(date, 1);
      const [b, h, sSummary, p, allOpen, tomP, rev] = await Promise.all([
        api.getBlocksForDate(date),
        api.getHabits(date).catch(() => []),
        api.getSleepSummary(date).catch(() => null),
        api.getTasks({ focus_date: date }).catch(() => []),
        api.getTasks({ status: 'open' }).catch(() => []),
        api.getTasks({ focus_date: tomorrow }).catch(() => []),
        api.getDayReview(date).catch(() => null),
      ]);
      setBlocks(b || []);
      setHabits(h || []);
      const currentLog = sSummary?.today_log || null;
      setSleepLog(currentLog);
      setPinnedTasks(p || []);
      setOpenTasks(allOpen || []);
      setTomorrowPinned(tomP || []);
      setExistingReview(rev);
      if (rev) {
        setRating(rev.rating);
        setWins(rev.wins);
        setMisses(rev.misses);
        setDayClosed(true);
      }
      setLoading(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      console.warn('Routine data load failed:', err);
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const currentStep = steps[stepIndex] || 'final';
  const isLastStep = stepIndex >= steps.length - 1;

  const handleNext = () => {
    if (stepIndex < steps.length - 1) {
      setStepIndex((prev) => prev + 1);
    } else {
      onSuccess?.();
      onClose();
    }
  };

  const handleBack = () => {
    if (stepIndex > 0) {
      setStepIndex((prev) => prev - 1);
    }
  };

  // Morning: Sleep - Log as planned one-tap
  const handleSleepAsPlanned = async () => {
    const targetBed = settings.target_bedtime || '23:00';
    const targetWk = settings.target_wake || '07:00';
    const sleepDate = targetBed > targetWk ? addDays(date, -1) : date;
    const sleepAt = kolkataTimeToUTC(sleepDate, targetBed);
    const wakeAt = kolkataTimeToUTC(date, targetWk);

    try {
      await api.logSleep({
        date,
        sleep_at: sleepAt,
        wake_at: wakeAt,
        quality: 4,
      });
      showToast('Sleep logged', 'success');
      await loadData();
      handleNext();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to log sleep';
      showToast(msg, 'error');
    }
  };

  // Morning: Sleep - Custom form submit
  const handleCustomSleepSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const sleepDate = bedVal > wakeVal ? addDays(date, -1) : date;
    const sleepAt = kolkataTimeToUTC(sleepDate, bedVal);
    const wakeAt = kolkataTimeToUTC(date, wakeVal);

    try {
      await api.logSleep({
        date,
        sleep_at: sleepAt,
        wake_at: wakeAt,
        quality: sleepQuality,
      });
      showToast('Sleep logged', 'success');
      await loadData();
      handleNext();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to log sleep';
      showToast(msg, 'error');
    }
  };

  // Morning: Start first upcoming block and go to /now
  const handleStartUpcomingAndGoNow = async (firstBlock: Block) => {
    try {
      await api.startBlock(firstBlock.id);
      await Promise.all([refreshDebt(), refreshRunning()]);
      showToast('Block started', 'success');
      onSuccess?.();
      onClose();
      router.push('/now');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start block';
      showToast(msg, 'error');
    }
  };

  // Evening: Close day submit
  const handleCloseDaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.closeDay({
        date,
        rating,
        wins: wins.trim(),
        misses: misses.trim(),
      });
      setDayClosed(true);
      showToast('Day closed', 'success');
      await Promise.all([refreshDebt(), loadData()]);
      handleNext();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to close day';
      showToast(msg, 'error');
    }
  };

  // Habit toggle
  const handleToggleHabit = async (habit: Habit) => {
    try {
      await api.setHabitDone(habit.id, date, !habit.done);
      const fresh = await api.getHabits(date);
      setHabits(fresh || []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update habit';
      showToast(msg, 'error');
    }
  };

  // Task actions for Top 3
  const handleToggleTaskDone = async (task: Task) => {
    try {
      const nextStatus = task.status === 'done' ? 'open' : 'done';
      await api.setTaskStatus(task.id, nextStatus);
      await Promise.all([refreshDebt(), loadData()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update task';
      showToast(msg, 'error');
    }
  };

  const handleTaskDueTomorrow = async (task: Task) => {
    try {
      const tomorrow = tomorrowOf(today || date);
      await api.updateTask(task.id, {
        title: task.title,
        notes: task.notes,
        category_id: task.category_id,
        priority: task.priority,
        due_date: tomorrow,
        estimate_min: task.estimate_min,
      });
      showToast('Due date set to tomorrow', 'success');
      await Promise.all([refreshDebt(), loadData()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update due date';
      showToast(msg, 'error');
    }
  };

  const handlePinTask = async (task: Task, targetDate: string) => {
    try {
      await api.setTaskFocus(task.id, targetDate);
      showToast(`Pinned "${displayTitle(task)}"`);
      await Promise.all([refreshDebt(), loadData()]);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TOP3_FULL') {
        showToast('Top 3 is already full for that day', 'warning');
      } else {
        const msg = err instanceof Error ? err.message : 'Failed to pin task';
        showToast(msg, 'error');
      }
    }
  };

  const handleUnpinTask = async (task: Task) => {
    try {
      await api.setTaskFocus(task.id, null);
      showToast(`Unpinned "${displayTitle(task)}"`);
      await Promise.all([refreshDebt(), loadData()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to unpin task';
      showToast(msg, 'error');
    }
  };

  const handleCreateAndPinTask = async (
    e: React.FormEvent,
    targetDate: string
  ) => {
    e.preventDefault();
    const cleanTitle = newTaskTitle.trim();
    if (!cleanTitle) return;

    try {
      const created = await api.createTask({
        title: cleanTitle,
        due_date: targetDate,
      });
      await api.setTaskFocus(created.id, targetDate);
      setNewTaskTitle('');
      showToast('Task added and pinned', 'success');
      await Promise.all([refreshDebt(), loadData()]);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TOP3_FULL') {
        showToast('Top 3 is already full for that day', 'warning');
      } else {
        const msg = err instanceof Error ? err.message : 'Failed to add task';
        showToast(msg, 'error');
      }
    }
  };

  // Block resolution for Evening Leftovers
  const handleResolveLeftover = async (
    block: Block,
    action: 'done' | 'partial' | 'skip' | 'push-tomorrow'
  ) => {
    try {
      if (action === 'skip') {
        setSubModal(
          <SkipReasonModal
            block={block}
            onClose={() => setSubModal(null)}
            onConfirm={async (reason, note) => {
              await api.updateStatus(block.id, 'skipped', reason, note);
              showToast('Block marked skipped', 'info');
              setSubModal(null);
              await Promise.all([refreshDebt(), loadData()]);
            }}
          />
        );
        return;
      }

      if (action === 'push-tomorrow') {
        const newStart = kolkataTimeToUTC(
          addDays(dateInKolkata(block.start_at), 1),
          formatTimeKolkata(block.start_at)
        );
        const newEnd = kolkataTimeToUTC(
          addDays(dateInKolkata(block.end_at), 1),
          formatTimeKolkata(block.end_at)
        );
        await api.moveBlock(block.id, newStart, newEnd);
        showToast('Moved to tomorrow', 'success');
      } else {
        await api.updateStatus(block.id, action);
        showToast(`Marked ${action}`, 'success');
      }
      await Promise.all([refreshDebt(), loadData()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to resolve block';
      showToast(msg, 'error');
    }
  };

  if (loading) {
    return (
      <div className="routine-modal">
        <ModalHeader
          title={type === 'morning' ? 'Morning routine' : 'Evening routine'}
          onClose={onClose}
        />
        <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-3)' }}>
          Loading routine…
        </div>
      </div>
    );
  }

  // Calculate untracked gaps and accounted percentage for Evening step 2
  const aw = elapsedAwakeWindow(
    date,
    today || date,
    nowMinutesIntoDay(date, now),
    settings
  );
  const allUntrackedGaps = aw
    ? untrackedGaps(date, blocks, aw.start, aw.end)
    : [];
  const activeUntrackedGaps = allUntrackedGaps.filter(
    (g) => !ignoredGapStarts.has(g.start)
  );
  const accountedMin = aw
    ? accountedMinutes(date, blocks, aw.start, aw.end)
    : 0;
  const awakeTotalMin = aw ? Math.max(1, aw.end - aw.start) : 1;
  const accountedPct = formatAccountedPct(accountedMin, awakeTotalMin);

  // Leftovers are planned blocks that have already ended without a status.
  const leftoverBlocks = blocks.filter(
    (b) =>
      b.kind === 'planned' &&
      b.status === 'planned' &&
      Date.parse(b.end_at) <= now
  );

  // Template filled indicator
  const templatesFilled = blocks.some((b) => b.template_id != null);

  // First upcoming block today for morning final screen
  const firstUpcomingBlock = blocks.find(
    (b) =>
      b.kind === 'planned' &&
      b.status === 'planned' &&
      Date.parse(b.end_at) > now
  );

  return (
    <div className="routine-modal">
      {/* Sub-modal rendering */}
      {subModal}

      <ModalHeader
        title={type === 'morning' ? 'Morning routine' : 'Evening routine'}
        sub={friendlyDate(date)}
        onClose={onClose}
      />

      {/* Progress dots */}
      <div
        className="routine-dots"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
          margin: '0 0 16px',
        }}
      >
        {steps.map((s, idx) => (
          <span
            key={s}
            className={`routine-dot ${
              idx === stepIndex ? 'active' : idx < stepIndex ? 'done' : ''
            }`}
            style={{
              width: idx === stepIndex ? '18px' : '8px',
              height: '8px',
              borderRadius: '4px',
              backgroundColor:
                idx === stepIndex
                  ? 'var(--accent)'
                  : idx < stepIndex
                  ? 'var(--success)'
                  : 'var(--surface-3)',
              transition: 'all 0.18s ease',
            }}
          />
        ))}
      </div>

      {/* STEP CONTENT */}
      <div className="routine-step-body" style={{ minHeight: '260px' }}>
        {/* SUNDAY LOOK-BACK */}
        {currentStep === 'lookback' ? (
          <div>
            <WeekLookback weekDate={date} />
          </div>
        ) : null}

        {/* MORNING STEP: SLEEP */}
        {currentStep === 'sleep' ? (
          <div>
            <h3 style={{ fontSize: '15px', marginBottom: '6px' }}>Sleep</h3>
            <p style={{ fontSize: '13px', color: 'var(--text-2)', marginBottom: '14px' }}>
              Record how you slept last night.
            </p>

            <button
              type="button"
              className="btn-primary"
              style={{ width: '100%', height: '40px', marginBottom: '16px' }}
              onClick={handleSleepAsPlanned}
            >
              As planned ({settings.target_bedtime || '23:00'}–{settings.target_wake || '07:00'})
            </button>

            <div style={{ textAlign: 'center', fontSize: '12px', color: 'var(--text-3)', marginBottom: '14px' }}>
              or enter custom hours
            </div>

            <form onSubmit={handleCustomSleepSubmit}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label" htmlFor="routine-sleep-bed">
                    Fell asleep
                  </label>
                  <input
                    type="time"
                    id="routine-sleep-bed"
                    className="form-input"
                    value={bedVal}
                    required
                    onChange={(e) => setBedVal(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="routine-sleep-wake">
                    Woke up
                  </label>
                  <input
                    type="time"
                    id="routine-sleep-wake"
                    className="form-input"
                    value={wakeVal}
                    required
                    onChange={(e) => setWakeVal(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-group">
                <span className="form-label">Quality</span>
                <StarRating
                  id="routine-sleep-stars"
                  value={sleepQuality}
                  label="Sleep quality"
                  onChange={setSleepQuality}
                />
              </div>

              <button type="submit" className="action-btn" style={{ width: '100%' }}>
                Log sleep
              </button>
            </form>
          </div>
        ) : null}

        {/* MORNING STEP: TODAY'S PLAN */}
        {currentStep === 'plan' ? (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <h3 style={{ fontSize: '15px' }}>Today&apos;s plan</h3>
              <button
                type="button"
                className="action-btn btn-sm"
                onClick={() =>
                  setSubModal(
                    <CreateBlockModal
                      categories={categories}
                      defaultDate={date}
                      onClose={() => setSubModal(null)}
                      onSubmit={async (payload) => {
                        await api.createBlock(payload);
                        showToast('Block planned', 'success');
                        setSubModal(null);
                        await Promise.all([refreshDebt(), loadData()]);
                      }}
                    />
                  )
                }
              >
                <Icon name="plus" size={14} /> Add block
              </button>
            </div>

            {templatesFilled ? (
              <div className="info-box" style={{ marginBottom: '12px' }}>
                Recurring templates have filled today&apos;s schedule.
              </div>
            ) : null}

            {blocks.length === 0 ? (
              <div className="empty-desc" style={{ padding: '18px 0', textAlign: 'center' }}>
                No blocks planned for today yet.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {blocks.map((b) => (
                  <div
                    key={b.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 10px',
                      background: 'var(--surface-2)',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '13px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                      <span
                        className="cat-dot"
                        style={{ backgroundColor: b.category_color || '#3a63d8' }}
                      />
                      <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {b.category_private ? b.category_name || 'Private' : b.title}
                      </span>
                    </div>
                    <span style={{ color: 'var(--text-3)', fontSize: '12px', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                      {formatTimeRange(b.start_at, b.end_at)} ({formatSpan(blockMinutes(b))})
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* MORNING / EVENING: TOP 3 STEP */}
        {currentStep === 'top3' || currentStep === 'tomorrow_top3' ? (
          <div>
            {(() => {
              const targetD = currentStep === 'tomorrow_top3' ? addDays(date, 1) : date;
              const isTomorrowStep = currentStep === 'tomorrow_top3';
              const currentPinned = isTomorrowStep ? tomorrowPinned : pinnedTasks;
              const pinnedIds = new Set(currentPinned.map((t) => t.id));

              // Relevant open tasks for this day
              const dueTasks = openTasks.filter((t) => {
                if (pinnedIds.has(t.id)) return false;
                if (!t.due_date) return false;
                return t.due_date <= targetD;
              });

              const otherOpen = openTasks.filter(
                (t) => !pinnedIds.has(t.id) && (!t.due_date || t.due_date > targetD)
              );

              return (
                <div>
                  <h3 style={{ fontSize: '15px', marginBottom: '4px' }}>
                    {isTomorrowStep ? "Tomorrow's top 3" : "Today's top 3"}
                  </h3>
                  <div style={{ fontSize: '12px', color: 'var(--text-2)', marginBottom: '12px' }}>
                    {currentPinned.length}/3 tasks picked
                  </div>

                  {/* Pinned list */}
                  {currentPinned.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '14px' }}>
                      {currentPinned.map((task) => (
                        <div
                          key={task.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '6px 10px',
                            background: 'var(--surface-2)',
                            borderRadius: 'var(--radius-sm)',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                            <button
                              type="button"
                              className={`task-round-check ${task.status === 'done' ? 'is-checked' : ''}`}
                              onClick={() => handleToggleTaskDone(task)}
                            >
                              <Icon name={task.status === 'done' ? 'check' : 'circle'} size={14} />
                            </button>
                            <span
                              style={{
                                fontSize: '13px',
                                fontWeight: 500,
                                textDecoration: task.status === 'done' ? 'line-through' : 'none',
                              }}
                            >
                              {displayTitle(task)}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn-icon"
                            style={{ width: '28px', height: '28px' }}
                            title="Unpin"
                            onClick={() => handleUnpinTask(task)}
                          >
                            <Icon name="x" size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {/* Quick add new task */}
                  {currentPinned.length < 3 ? (
                    <form
                      onSubmit={(e) => handleCreateAndPinTask(e, targetD)}
                      className="inline-form"
                      style={{ marginBottom: '14px' }}
                    >
                      <input
                        type="text"
                        className="form-input"
                        placeholder="Add and pin a task…"
                        value={newTaskTitle}
                        onChange={(e) => setNewTaskTitle(e.target.value)}
                      />
                      <button type="submit" className="btn-primary" disabled={!newTaskTitle.trim()}>
                        Add
                      </button>
                    </form>
                  ) : null}

                  {/* Due tasks list */}
                  {dueTasks.length > 0 && currentPinned.length < 3 ? (
                    <div style={{ marginBottom: '14px' }}>
                      <div className="cat-group-label" style={{ marginBottom: '6px' }}>
                        Due tasks
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {dueTasks.slice(0, 5).map((t) => (
                          <div
                            key={t.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '6px 10px',
                              background: 'var(--surface-2)',
                              borderRadius: 'var(--radius-sm)',
                              fontSize: '13px',
                            }}
                          >
                            <span style={{ fontWeight: 500 }}>{displayTitle(t)}</span>
                            <div style={{ display: 'flex', gap: '6px' }}>
                              <button
                                type="button"
                                className="action-btn btn-sm"
                                onClick={() => handlePinTask(t, targetD)}
                              >
                                Pick
                              </button>
                              {!isTomorrowStep ? (
                                <button
                                  type="button"
                                  className="action-btn btn-sm"
                                  onClick={() => handleTaskDueTomorrow(t)}
                                >
                                  Due tomorrow
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Other open tasks search */}
                  {currentPinned.length < 3 ? (
                    <div>
                      <input
                        type="search"
                        className="form-input"
                        placeholder="Search open tasks…"
                        value={taskSearch}
                        onChange={(e) => setTaskSearch(e.target.value)}
                        style={{ marginBottom: '8px' }}
                      />
                      <div style={{ maxHeight: '140px', overflowY: 'auto' }}>
                        {otherOpen
                          .filter((t) =>
                            taskSearch
                              ? t.title.toLowerCase().includes(taskSearch.toLowerCase())
                              : true
                          )
                          .slice(0, 6)
                          .map((t) => (
                            <div
                              key={t.id}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '5px 8px',
                                borderBottom: '1px solid var(--border)',
                                fontSize: '13px',
                              }}
                            >
                              <span>{displayTitle(t)}</span>
                              <button
                                type="button"
                                className="action-btn btn-sm"
                                onClick={() => handlePinTask(t, targetD)}
                              >
                                Pick
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })()}
          </div>
        ) : null}

        {/* HABITS STEP (Morning & Evening) */}
        {currentStep === 'habits' ? (
          <div>
            <h3 style={{ fontSize: '15px', marginBottom: '6px' }}>Habits</h3>
            <p style={{ fontSize: '13px', color: 'var(--text-2)', marginBottom: '14px' }}>
              Check off habits for today.
            </p>
            {habits.length === 0 ? (
              <div className="empty-desc" style={{ textAlign: 'center', padding: '16px 0' }}>
                No active habits configured.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {habits.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    className={`habit-chip ${h.done ? 'is-done' : ''}`}
                    style={{ width: '100%', height: '42px', padding: '0 14px' }}
                    onClick={() => handleToggleHabit(h)}
                  >
                    <span className="habit-check">
                      <Icon name={h.done ? 'circleCheck' : 'circle'} size={18} />
                    </span>
                    <span style={{ fontWeight: 500, flex: 1, textAlign: 'left' }}>
                      {h.name}
                    </span>
                    {h.streak && h.streak > 1 ? (
                      <span className="habit-meta">{h.streak} streak</span>
                    ) : null}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* EVENING STEP: LEFTOVERS */}
        {currentStep === 'leftovers' ? (
          <div>
            <h3 style={{ fontSize: '15px', marginBottom: '6px' }}>Leftovers</h3>
            <p style={{ fontSize: '13px', color: 'var(--text-2)', marginBottom: '14px' }}>
              Unresolved blocks planned for today.
            </p>

            {leftoverBlocks.length === 0 ? (
              <div className="empty-desc" style={{ textAlign: 'center', padding: '24px 0' }}>
                No leftover blocks today. All planned time is accounted for.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {leftoverBlocks.map((b) => (
                  <div
                    key={b.id}
                    className="resolve-item"
                    style={{
                      background: 'var(--surface-2)',
                      padding: '10px',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    <div className="resolve-info">
                      <div className="resolve-title">
                        {b.category_private ? b.category_name || 'Private' : b.title}
                      </div>
                      <div className="resolve-meta">
                        {formatTimeKolkata(b.start_at)}–{formatTimeKolkata(b.end_at)}
                      </div>
                    </div>
                    <div className="resolve-actions" style={{ flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="action-btn btn-sm"
                        onClick={() => handleResolveLeftover(b, 'done')}
                      >
                        <Icon name="check" size={14} /> Done
                      </button>
                      <button
                        type="button"
                        className="action-btn btn-sm"
                        onClick={() => handleResolveLeftover(b, 'partial')}
                      >
                        Partial
                      </button>
                      <button
                        type="button"
                        className="action-btn btn-sm"
                        onClick={() => handleResolveLeftover(b, 'skip')}
                      >
                        Skip
                      </button>
                      <button
                        type="button"
                        className="action-btn btn-sm"
                        onClick={() => handleResolveLeftover(b, 'push-tomorrow')}
                      >
                        Push
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* EVENING STEP: UNTRACKED TIME */}
        {currentStep === 'untracked' ? (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <h3 style={{ fontSize: '15px' }}>Untracked time</h3>
              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--accent-text)' }}>
                {accountedPct}% accounted
              </span>
            </div>
            <div
              style={{
                height: '6px',
                borderRadius: '3px',
                background: 'var(--surface-3)',
                overflow: 'hidden',
                marginBottom: '14px',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${accountedPct}%`,
                  background: 'var(--accent)',
                  borderRadius: '3px',
                  transition: 'width 0.2s ease',
                }}
              />
            </div>

            {activeUntrackedGaps.length === 0 ? (
              <div className="empty-desc" style={{ textAlign: 'center', padding: '24px 0' }}>
                All awake time is accounted for today.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {activeUntrackedGaps.map((gap) => {
                  const startStr = minutesToHHMM(gap.start);
                  const endStr = minutesToHHMM(gap.end);
                  const dur = gap.end - gap.start;
                  return (
                    <div
                      key={gap.start}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 12px',
                        background: 'var(--surface-2)',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: '13px',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600 }}>
                          {startStr}–{endStr}
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--text-3)' }}>
                          {formatSpan(dur)} untracked
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          onClick={() =>
                            setSubModal(
                              <LogTimeModal
                                defaultDate={date}
                                defaultStart={startStr}
                                defaultEnd={endStr}
                                onClose={() => setSubModal(null)}
                                onSuccess={async () => {
                                  setSubModal(null);
                                  await Promise.all([refreshDebt(), loadData()]);
                                }}
                              />
                            )
                          }
                        >
                          Log
                        </button>
                        <button
                          type="button"
                          className="action-btn btn-sm"
                          onClick={() => {
                            setIgnoredGapStarts((prev) => new Set(prev).add(gap.start));
                          }}
                        >
                          Leave it
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {/* EVENING STEP: REFLECT */}
        {currentStep === 'reflect' ? (
          <div>
            <h3 style={{ fontSize: '15px', marginBottom: '6px' }}>Reflect</h3>
            <p style={{ fontSize: '13px', color: 'var(--text-2)', marginBottom: '14px' }}>
              Rate the day and note your thoughts.
            </p>

            <form onSubmit={handleCloseDaySubmit}>
              <div className="form-group">
                <span className="form-label">How did today go?</span>
                <StarRating
                  id="routine-reflect-stars"
                  value={rating}
                  label="Day rating"
                  onChange={setRating}
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="routine-win">
                  A win
                </label>
                <textarea
                  id="routine-win"
                  className="form-textarea"
                  rows={2}
                  placeholder="Finished the project milestone on time"
                  value={wins}
                  onChange={(e) => setWins(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="routine-miss">
                  A miss, and what you&apos;d change
                </label>
                <textarea
                  id="routine-miss"
                  className="form-textarea"
                  rows={2}
                  placeholder="Distracted after lunch; phone goes in the drawer tomorrow"
                  value={misses}
                  onChange={(e) => setMisses(e.target.value)}
                />
              </div>

              <button type="submit" className="btn-primary" style={{ width: '100%' }}>
                {dayClosed ? 'Update review' : 'Close day'}
              </button>
            </form>
          </div>
        ) : null}

        {/* FINAL SCREEN */}
        {currentStep === 'final' ? (
          <div style={{ textAlign: 'center', padding: '16px 0' }}>
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '50%',
                background: 'var(--success-bg)',
                color: 'var(--success-text)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '12px',
              }}
            >
              <Icon name="circleCheck" size={28} />
            </div>
            <h3 style={{ fontSize: '17px', marginBottom: '6px' }}>
              {type === 'morning' ? 'Morning routine complete' : 'Day closed'}
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--text-2)', marginBottom: '20px' }}>
              {type === 'morning'
                ? 'Your day is set up. Ready to focus.'
                : 'Good night. See you tomorrow.'}
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxWidth: '300px', margin: '0 auto' }}>
              {type === 'morning' && firstUpcomingBlock ? (
                <button
                  type="button"
                  className="btn-primary"
                  style={{ height: '42px' }}
                  onClick={() => handleStartUpcomingAndGoNow(firstUpcomingBlock)}
                >
                  <Icon name="play" size={16} /> Start{' '}
                  {firstUpcomingBlock.category_private
                    ? firstUpcomingBlock.category_name || 'Private'
                    : firstUpcomingBlock.title}
                </button>
              ) : null}

              <button
                type="button"
                className="action-btn"
                style={{ height: '42px' }}
                onClick={() => {
                  onSuccess?.();
                  onClose();
                }}
              >
                Go to today
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* FOOTER CONTROLS */}
      {currentStep !== 'final' ? (
        <div
          className="routine-footer"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginTop: '20px',
            paddingTop: '12px',
            borderTop: '1px solid var(--border)',
          }}
        >
          <button
            type="button"
            className="action-btn btn-sm"
            disabled={stepIndex === 0}
            onClick={handleBack}
          >
            Back
          </button>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={handleNext}
            >
              Skip this step
            </button>
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={handleNext}
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
