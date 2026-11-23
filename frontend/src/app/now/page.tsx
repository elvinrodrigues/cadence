'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { Block, CreateBlockPayload, Task } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { formatTimeRange } from '@/lib/timezone';
import { blockMinutes, formatSpan } from '@/lib/today-layout';
import { isRunning, elapsedMs, formatClock } from '@/lib/actual';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useView } from '@/components/providers/ViewProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { useModal } from '@/components/providers/ModalProvider';
import { useBlockActions } from '@/components/block-actions';
import { createInFlight } from '@/lib/inflight';
import { Icon } from '@/components/Icon';
import { displayTitle } from '@/lib/privacy';
import { CreateBlockModal } from '@/components/modals/CreateBlockModal';
import { LogTimeModal } from '@/components/modals/LogTimeModal';
import { PickTasksModal } from '@/components/modals/PickTasksModal';
import { useOnSynced } from '@/components/OfflineStatus';

export default function NowPage() {
  const { today, now, runningBlock, categories, refreshDebt, refreshRunning } =
    useAppData();
  const { view, isPartnerView } = useView();
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();

  const [blocks, setBlocks] = useState<Block[]>([]);
  const [pinnedTasks, setPinnedTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [liveElapsed, setLiveElapsed] = useState('');

  const loadData = useCallback(async () => {
    if (!today) return;
    try {
      const [b, p] = await Promise.all([
        api.getBlocksForDate(today, view),
        api.getTasks({ focus_date: today }, view).catch(() => []),
      ]);
      setBlocks(b || []);
      setPinnedTasks(p || []);
      setLoading(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      console.warn('Failed to load now data:', err);
      setLoading(false);
    }
  }, [today, view]);
  useOnSynced(loadData);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const { handleBlockAction } = useBlockActions({
    onRefreshScreen: loadData,
  });

  // Focus block selection:
  // 1. running block
  // 2. else current planned block today
  // 3. else next planned block today
  let focusBlock: Block | null = null;
  if (!isPartnerView && runningBlock) {
    focusBlock =
      blocks.find((b) => b.id === runningBlock.id) || runningBlock;
  } else {
    const running = blocks.find((b) => isRunning(b));
    if (running) {
      focusBlock = running;
    } else {
      const current = blocks.find(
        (b) =>
          b.kind === 'planned' &&
          b.status === 'planned' &&
          Date.parse(b.start_at) <= now &&
          now < Date.parse(b.end_at)
      );
      if (current) {
        focusBlock = current;
      } else {
        const upcoming = blocks
          .filter(
            (b) =>
              b.kind === 'planned' &&
              b.status === 'planned' &&
              Date.parse(b.start_at) > now
          )
          .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
        focusBlock = upcoming[0] || null;
      }
    }
  }

  const focusIsRunning = isRunning(focusBlock);

  // Live timer for running focus block
  useEffect(() => {
    if (!focusIsRunning || !focusBlock) {
      setLiveElapsed('');
      return;
    }

    setLiveElapsed(formatClock(elapsedMs(focusBlock, Date.now())));

    const tick = () => {
      if (document.visibilityState === 'visible') {
        setLiveElapsed(formatClock(elapsedMs(focusBlock, Date.now())));
      }
    };

    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [focusIsRunning, focusBlock]);

  // Up next blocks: next 3 blocks today after focus block
  const upNextBlocks = focusBlock
    ? blocks
        .filter(
          (b) =>
            b.id !== focusBlock?.id &&
            b.kind === 'planned' &&
            b.status === 'planned' &&
            Date.parse(b.start_at) >= Date.parse(focusBlock.start_at)
        )
        .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))
        .slice(0, 3)
    : [];

  const taskInFlight = useRef(createInFlight());

  const handleToggleTask = (task: Task) =>
    taskInFlight.current(`task:${task.id}`, async () => {
      try {
        const nextStatus = task.status === 'done' ? 'open' : 'done';
        await api.setTaskStatus(task.id, nextStatus);
        await Promise.all([refreshDebt(), loadData()]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update task';
        showToast(msg, 'error');
      }
    });

  const promptCreateBlock = () => {
    if (!today) return;
    openModal(
      <CreateBlockModal
        categories={categories}
        defaultDate={today}
        onClose={closeModal}
        onSubmit={async (payload: CreateBlockPayload) => {
          try {
            await api.createBlock(payload);
            showToast('Block planned', 'success');
            await Promise.all([refreshDebt(), refreshRunning(), loadData()]);
          } catch (err) {
            const msg =
              err instanceof Error ? err.message : 'Failed to create block';
            showToast(msg, 'error');
          }
        }}
      />
    );
  };

  const promptLogTime = () => {
    if (!today) return;
    openModal(
      <LogTimeModal
        defaultDate={today}
        onClose={closeModal}
        onSuccess={async () => {
          await Promise.all([refreshDebt(), refreshRunning(), loadData()]);
        }}
      />
    );
  };

  const promptPickTasks = () => {
    if (!today) return;
    openModal(
      <PickTasksModal
        targetDate={today}
        onClose={closeModal}
        onUpdated={loadData}
      />
    );
  };

  if (!today || loading) {
    return (
      <div className="app-shell-loading">
        <span>Loading now…</span>
      </div>
    );
  }

  // Large clock text and progress calculation for focus block
  let clockText = '';
  let progressPct = 0;

  if (focusBlock) {
    const startMs = Date.parse(focusBlock.start_at);
    const endMs = Date.parse(focusBlock.end_at);
    const totalMs = Math.max(1, endMs - startMs);

    if (focusIsRunning) {
      clockText = liveElapsed || formatClock(elapsedMs(focusBlock, now));
      progressPct = Math.min(100, Math.max(0, ((now - startMs) / totalMs) * 100));
    } else if (startMs <= now && now < endMs) {
      const leftMin = Math.max(1, Math.round((endMs - now) / 60000));
      clockText = `ends in ${leftMin}m`;
      progressPct = Math.min(100, Math.max(0, ((now - startMs) / totalMs) * 100));
    } else if (startMs > now) {
      const startInMin = Math.max(1, Math.round((startMs - now) / 60000));
      clockText = `starts in ${startInMin}m`;
      progressPct = 0;
    } else {
      clockText = formatTimeRange(focusBlock.start_at, focusBlock.end_at);
      progressPct = 100;
    }
  }

  const focusTitle = focusBlock ? displayTitle(focusBlock) : '';

  return (
    <div className="sub-view now-view" style={{ maxWidth: '640px', margin: '0 auto', padding: '16px 0 40px' }}>
      <div className="view-header" style={{ marginBottom: '16px' }}>
        <h1 className="view-heading">Now</h1>
        <Link href="/" className="action-btn btn-sm">
          Go to today
        </Link>
      </div>

      {/* FOCUS CARD OR EMPTY STATE */}
      {focusBlock ? (
        <div
          className={`now-focus-card ${focusIsRunning ? 'is-running' : ''}`}
          style={{
            background: 'var(--surface)',
            border: `1.5px solid ${focusIsRunning ? 'var(--accent)' : 'var(--border-strong)'}`,
            borderRadius: 'var(--radius-lg)',
            padding: '24px 20px',
            boxShadow: 'var(--shadow-pop)',
            marginBottom: '24px',
          }}
        >
          {/* Category & Status tag */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '13px',
                fontWeight: 500,
                color: 'var(--text-2)',
              }}
            >
              <span
                className="cat-dot"
                style={{
                  backgroundColor: focusBlock.category_color || '#3a63d8',
                  width: '9px',
                  height: '9px',
                }}
              />
              {focusBlock.category_name || 'General'}
            </span>
            {focusIsRunning ? (
              <span
                className="chip"
                style={{
                  background: 'var(--accent-bg)',
                  color: 'var(--accent-text)',
                  borderColor: 'var(--accent)',
                  fontWeight: 600,
                }}
              >
                <span className="running-dot" aria-hidden="true" /> Running
              </span>
            ) : null}
          </div>

          {/* Title */}
          <h2
            style={{
              fontSize: '22px',
              fontWeight: 600,
              lineHeight: 1.25,
              marginBottom: '4px',
              overflowWrap: 'anywhere',
            }}
          >
            {focusTitle}
          </h2>

          {/* Planned range */}
          <div style={{ fontSize: '13px', color: 'var(--text-3)', marginBottom: '18px' }}>
            {formatTimeRange(focusBlock.start_at, focusBlock.end_at)} · {formatSpan(blockMinutes(focusBlock))}
          </div>

          {/* Large Clock */}
          <div
            style={{
              fontSize: '38px',
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              letterSpacing: '-0.02em',
              color: focusIsRunning ? 'var(--accent)' : 'var(--text)',
              marginBottom: '16px',
            }}
          >
            {clockText}
          </div>

          {/* Progress bar for planned window */}
          <div
            style={{
              height: '6px',
              borderRadius: '3px',
              background: 'var(--surface-2)',
              overflow: 'hidden',
              marginBottom: '22px',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${progressPct.toFixed(1)}%`,
                background: 'var(--accent)',
                borderRadius: '3px',
                transition: 'width 0.3s ease',
              }}
            />
          </div>

          {/* Actions */}
          {!isPartnerView ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {focusIsRunning ? (
                <button
                  type="button"
                  className="btn-primary"
                  style={{ height: '38px', minWidth: '90px' }}
                  onClick={() => handleBlockAction(focusBlock, 'stop')}
                >
                  <Icon name="stop" size={16} /> Stop
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary"
                  style={{ height: '38px', minWidth: '90px' }}
                  onClick={() => handleBlockAction(focusBlock, 'start')}
                >
                  <Icon name="play" size={16} /> Start
                </button>
              )}

              <button
                type="button"
                className="action-btn"
                style={{ height: '38px' }}
                onClick={() => handleBlockAction(focusBlock, 'done')}
              >
                <Icon name="check" size={16} /> Done
              </button>
              <button
                type="button"
                className="action-btn"
                style={{ height: '38px' }}
                onClick={() => handleBlockAction(focusBlock, 'partial')}
              >
                Partial
              </button>
              <button
                type="button"
                className="action-btn"
                style={{ height: '38px' }}
                onClick={() => handleBlockAction(focusBlock, 'skip')}
              >
                Skip
              </button>
              {!focusIsRunning ? (
                <button
                  type="button"
                  className="action-btn"
                  style={{ height: '38px' }}
                  onClick={() => handleBlockAction(focusBlock, 'push-tomorrow')}
                >
                  Push to tomorrow
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div
          className="empty-state"
          style={{
            background: 'var(--surface)',
            padding: '36px 20px',
            marginBottom: '24px',
          }}
        >
          <h2 className="empty-title" style={{ fontSize: '18px', marginBottom: '6px' }}>
            Nothing planned right now
          </h2>
          <p className="empty-desc" style={{ marginBottom: '18px' }}>
            Plan a focus block for today or record time you already worked.
          </p>
          {!isPartnerView ? (
            <div style={{ display: 'flex', justifyContent: 'center', gap: '8px' }}>
              <button type="button" className="btn-primary" onClick={promptCreateBlock}>
                <Icon name="plus" size={14} /> Plan block
              </button>
              <button type="button" className="action-btn" onClick={promptLogTime}>
                <Icon name="clock" size={14} /> Log time
              </button>
            </div>
          ) : null}
        </div>
      )}

      {/* UP NEXT */}
      <div className="now-section" style={{ marginBottom: '24px' }}>
        <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-2)', marginBottom: '8px' }}>
          Up next
        </h3>
        {upNextBlocks.length === 0 ? (
          <div style={{ fontSize: '13px', color: 'var(--text-3)', padding: '6px 0' }}>
            No upcoming blocks today.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {upNextBlocks.map((b) => (
              <div
                key={b.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '13px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <span
                    className="cat-dot"
                    style={{ backgroundColor: b.category_color || '#3a63d8' }}
                  />
                  <span
                    style={{
                      fontWeight: 500,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {displayTitle(b)}
                  </span>
                </div>
                <span
                  style={{
                    color: 'var(--text-3)',
                    fontSize: '12px',
                    fontVariantNumeric: 'tabular-nums',
                    flexShrink: 0,
                  }}
                >
                  {formatTimeRange(b.start_at, b.end_at)} ({formatSpan(blockMinutes(b))})
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* TOP 3 TODAY */}
      <div className="now-section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
          <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-2)' }}>
            Top 3 today
          </h3>
          {!isPartnerView && pinnedTasks.length < 3 ? (
            <button
              type="button"
              className="action-btn btn-sm"
              onClick={promptPickTasks}
            >
              <Icon name="plus" size={12} /> Pick
            </button>
          ) : null}
        </div>

        {pinnedTasks.length === 0 ? (
          <div style={{ fontSize: '13px', color: 'var(--text-3)', padding: '6px 0' }}>
            No top priorities picked for today.{' '}
            {!isPartnerView ? (
              <button
                type="button"
                className="btn-ghost"
                style={{ display: 'inline', padding: 0, color: 'var(--accent-text)', textDecoration: 'underline' }}
                onClick={promptPickTasks}
              >
                Pick a task
              </button>
            ) : null}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {pinnedTasks.map((task) => {
              const isDone = task.status === 'done';
              const title = displayTitle(task);

              return (
                <div
                  key={task.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '8px 12px',
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '13px',
                  }}
                >
                  <button
                    type="button"
                    className={`task-round-check ${isDone ? 'is-checked' : ''}`}
                    disabled={isPartnerView}
                    style={isPartnerView ? { cursor: 'default' } : undefined}
                    onClick={isPartnerView ? undefined : () => handleToggleTask(task)}
                  >
                    <Icon name={isDone ? 'check' : 'circle'} size={14} />
                  </button>
                  <span
                    style={{
                      flex: 1,
                      fontWeight: 500,
                      textDecoration: isDone ? 'line-through' : 'none',
                      color: isDone ? 'var(--text-3)' : 'var(--text)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {task.priority === 1 ? (
                      <span
                        title="High priority"
                        style={{
                          color: 'var(--danger)',
                          fontWeight: 700,
                          marginRight: '3px',
                        }}
                      >
                        !
                      </span>
                    ) : null}
                    {title}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
