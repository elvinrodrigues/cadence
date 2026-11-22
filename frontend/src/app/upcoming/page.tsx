'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Block, CreateBlockPayload, UpcomingResponse } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import {
  formatDateFriendly,
  formatDuration,
  formatTimeRange,
  TIMEZONE,
} from '@/lib/timezone';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { useModal } from '@/components/providers/ModalProvider';
import { useBlockActions } from '@/components/block-actions';
import { Icon } from '@/components/Icon';
import { CreateBlockModal } from '@/components/modals/CreateBlockModal';
import { DebtDrawer } from '@/components/modals/DebtDrawer';
import { SkipReasonModal } from '@/components/modals/SkipReasonModal';
import { WhatDidYouDoModal } from '@/components/modals/WhatDidYouDoModal';
import { LogTimeModal } from '@/components/modals/LogTimeModal';

interface UpcomingViewReadyProps {
  today: string;
}

function UpcomingViewReady({ today }: UpcomingViewReadyProps) {
  const { categories, debt, refreshDebt } = useAppData();
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();

  const [upcomingData, setUpcomingData] = useState<UpcomingResponse | null>(
    null
  );

  const loadUpcomingData = useCallback(async () => {
    try {
      const data = await api.getUpcomingBlocks(14);
      setUpcomingData(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load upcoming agenda';
      showToast('Failed to load upcoming agenda: ' + message, 'error');
    }
  }, [showToast]);

  useEffect(() => {
    let active = true;
    api
      .getUpcomingBlocks(14)
      .then((data) => {
        if (active) setUpcomingData(data);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) return;
        if (active) {
          const message =
            err instanceof Error
              ? err.message
              : 'Failed to load upcoming agenda';
          showToast('Failed to load upcoming agenda: ' + message, 'error');
        }
      });

    return () => {
      active = false;
    };
  }, [showToast]);

  const { handleBlockAction } = useBlockActions({
    onRefreshScreen: loadUpcomingData,
  });

  const promptCreateBlock = useCallback(
    (defaultDate?: string) => {
      openModal(
        <CreateBlockModal
          categories={categories}
          defaultDate={defaultDate || today}
          onClose={closeModal}
          onSubmit={async (blockData: CreateBlockPayload) => {
            try {
              await api.createBlock(blockData);
              showToast('Block planned', 'success');
              await refreshDebt();
              await loadUpcomingData();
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
      today,
      openModal,
      closeModal,
      showToast,
      refreshDebt,
      loadUpcomingData,
    ]
  );

  return (
    <div id="upcoming-view" className="sub-view">
      <div className="view-header">
        <h1 className="view-heading">Next 14 days</h1>
        <button
          type="button"
          id="upcoming-add-block-btn"
          className="btn-primary"
          onClick={() => promptCreateBlock(today)}
        >
          <Icon name="plus" /> Plan block
        </button>
      </div>

      {debt.count > 0 ? (
        <div id="upcoming-debt-banner" className="error-box">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div>
              <strong>
                {debt.count} unresolved past block
                {debt.count === 1 ? '' : 's'}
              </strong>
              <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>
                Past blocks must be resolved before day close.
              </div>
            </div>
            <button
              type="button"
              className="action-btn btn-sm"
              id="btn-resolve-debt-upcoming"
              onClick={() => {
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
                                await api.updateStatus(
                                  block.id,
                                  'skipped',
                                  reason
                                );
                                showToast(
                                  `Resolved: ${block.title}`,
                                  'success'
                                );
                                await refreshDebt();
                                await loadUpcomingData();
                                if (Date.parse(block.start_at) < Date.now()) {
                                  openModal(
                                    <WhatDidYouDoModal
                                      block={block}
                                      onClose={closeModal}
                                      onLogIt={() => {
                                        openModal(
                                          <LogTimeModal
                                            defaultDate={block.start_at.slice(0, 10)}
                                            defaultCategoryId={block.category_id}
                                            onClose={closeModal}
                                            onSuccess={async () => {
                                              await refreshDebt();
                                              await loadUpcomingData();
                                            }}
                                          />
                                        );
                                      }}
                                    />
                                  );
                                }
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
                          showToast(
                            `Marked ${action}: ${block.title}`,
                            'success'
                          );
                          await refreshDebt();
                          await loadUpcomingData();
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
            >
              Resolve
            </button>
          </div>
        </div>
      ) : null}

      <div id="upcoming-agenda-container">
        {(upcomingData?.days || []).map((day) => {
          const isToday = day.date === today;
          const focusHours = (day.focus_hours || 0).toFixed(1);
          const totalHours = (day.total_scheduled_hours || 0).toFixed(1);
          const noon = new Date(day.date + 'T12:00:00+05:30');
          const dayName = new Intl.DateTimeFormat('en-IN', {
            timeZone: TIMEZONE,
            weekday: 'short',
          }).format(noon);

          return (
            <div key={day.date} className="agenda-day-group">
              <div className="agenda-day-header">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: '8px',
                  }}
                >
                  <strong style={{ fontSize: '0.95rem' }}>{dayName}</strong>
                  <span
                    style={{
                      fontSize: '0.8rem',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {formatDateFriendly(day.date)}
                  </span>
                  {isToday ? (
                    <span className="today-badge">TODAY</span>
                  ) : null}
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <span
                    style={{
                      fontSize: '0.75rem',
                      color: 'var(--text-muted)',
                    }}
                  >
                    {focusHours}h focus · {totalHours}h total
                  </span>
                  <button
                    type="button"
                    className="action-btn btn-add-agenda-block"
                    data-date={day.date}
                    style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                    onClick={() => promptCreateBlock(day.date)}
                  >
                    + Plan
                  </button>
                </div>
              </div>

              <div
                className="agenda-blocks-container"
                style={{ marginTop: '8px' }}
              >
                {day.blocks && day.blocks.length > 0 ? (
                  day.blocks.map((b) => {
                    const timeRange = formatTimeRange(b.start_at, b.end_at);
                    const duration = formatDuration(b.start_at, b.end_at);
                    const displayTitle = b.category_private
                      ? b.category_name || 'Private'
                      : b.title;

                    return (
                      <div
                        key={b.id}
                        className={`agenda-block-row is-${b.status}`}
                      >
                        <div className="agenda-block-time">
                          <span>{timeRange}</span>
                          <span
                            className="duration-pill"
                            style={{ fontSize: '0.65rem' }}
                          >
                            {duration}
                          </span>
                        </div>
                        <div className="agenda-block-info">
                          <div className="agenda-block-title">{displayTitle}</div>
                          <div className="agenda-block-meta">
                            <span
                              className="cat-pill"
                              style={{ fontSize: '0.7rem' }}
                            >
                              <span
                                className="cat-dot"
                                style={{
                                  backgroundColor:
                                    b.category_color || '#6366f1',
                                }}
                              />
                              {b.category_name || 'General'}
                            </span>
                            {b.move_count > 0 ? (
                              <span
                                className="move-pill"
                                style={{ fontSize: '0.65rem' }}
                              >
                                Moved {b.move_count}/2
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className="agenda-block-actions">
                          <button
                            type="button"
                            className="action-btn btn-sm"
                            data-action="quick-move"
                            data-id={b.id}
                            onClick={() => handleBlockAction(b, 'move')}
                          >
                            Move
                          </button>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div
                    className="empty-desc"
                    style={{ padding: '8px 0', fontSize: '0.8rem' }}
                  >
                    No blocks planned
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function UpcomingPage() {
  const { today } = useAppData();

  if (!today) {
    return (
      <div className="app-shell-loading">
        <span>Loading upcoming...</span>
      </div>
    );
  }

  return <UpcomingViewReady today={today} />;
}
