'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Block,
  CreateBlockPayload,
  CreateTemplatePayload,
  Task,
  Template,
  WeekResponse,
  WeekTargets,
} from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { addDays, formatDateFriendly, getMondayOfWeek } from '@/lib/timezone';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useView } from '@/components/providers/ViewProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { useModal } from '@/components/providers/ModalProvider';
import { useBlockActions } from '@/components/block-actions';
import { Icon } from '@/components/Icon';
import { WeekSummary } from '@/components/week/WeekSummary';
import { WeekTargetsRow } from '@/components/week/WeekTargetsRow';
import { CountdownChips } from '@/components/CountdownChips';
import { DayColumn } from '@/components/week/DayColumn';
import { CreateBlockModal } from '@/components/modals/CreateBlockModal';
import { ManageTemplatesModal } from '@/components/modals/ManageTemplatesModal';
import { CreateTemplateModal } from '@/components/modals/CreateTemplateModal';
import { WeekLookback } from '@/components/review/WeekLookback';
import { useOnSynced } from '@/components/OfflineStatus';

interface WeekViewReadyProps {
  initialWeekStart: string;
  today: string;
}

function WeekViewReady({ initialWeekStart, today }: WeekViewReadyProps) {
  const router = useRouter();
  const { categories, now, refreshDebt } = useAppData();
  const { partner, view, isPartnerView, partnerLabel } = useView();
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();

  const [weekStartDate, setWeekStartDate] = useState<string>(initialWeekStart);
  const [weekData, setWeekData] = useState<WeekResponse | null>(null);
  const [partnerWeekData, setPartnerWeekData] = useState<WeekResponse | null>(null);
  const [bothMode, setBothMode] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('cadence.weekBoth') === 'true';
    } catch {
      return false;
    }
  });
  const [tasks, setTasks] = useState<Task[]>([]);
  const [openBlockIds, setOpenBlockIds] = useState<Set<number>>(new Set());
  const [weekTargets, setWeekTargets] = useState<WeekTargets | null>(null);

  const handleToggleBoth = () => {
    setBothMode((prev) => {
      const next = !prev;
      try {
        sessionStorage.setItem('cadence.weekBoth', String(next));
      } catch {}
      return next;
    });
  };

  const loadWeekData = useCallback(async () => {
    try {
      const isBoth = Boolean(bothMode && partner && view === 'me');
      const [data, tasksData, pData, targetsData] = await Promise.all([
        api.getWeekBlocks(weekStartDate, view),
        api.getTasks({ status: 'all' }, view).catch(() => []),
        isBoth
          ? api.getWeekBlocks(weekStartDate, 'partner').catch(() => null)
          : Promise.resolve(null),
        api.getTargets(weekStartDate, view).catch(() => null),
      ]);
      setWeekData(data);
      setTasks(tasksData || []);
      setPartnerWeekData(pData);
      setWeekTargets(targetsData);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load week view';
      showToast('Failed to load week view: ' + message, 'error');
    }
  }, [weekStartDate, view, bothMode, partner, showToast]);
  useOnSynced(loadWeekData);

  useEffect(() => {
    let active = true;
    const isBoth = Boolean(bothMode && partner && view === 'me');
    Promise.all([
      api.getWeekBlocks(weekStartDate, view),
      api.getTasks({ status: 'all' }, view).catch(() => []),
      isBoth
        ? api.getWeekBlocks(weekStartDate, 'partner').catch(() => null)
        : Promise.resolve(null),
      api.getTargets(weekStartDate, view).catch(() => null),
    ])
      .then(([data, tasksData, pData, targetsData]) => {
        if (active) {
          setWeekData(data);
          setTasks(tasksData || []);
          setPartnerWeekData(pData);
          setWeekTargets(targetsData);
        }
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) return;
        if (active) {
          const message =
            err instanceof Error ? err.message : 'Failed to load week view';
          showToast('Failed to load week view: ' + message, 'error');
        }
      });

    return () => {
      active = false;
    };
  }, [weekStartDate, view, bothMode, partner, showToast]);

  const { handleBlockAction } = useBlockActions({
    onRefreshScreen: loadWeekData,
  });

  const toggleBlockOpen = useCallback((id: number) => {
    setOpenBlockIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const promptCreateBlock = useCallback(
    (defaultDate?: string) => {
      openModal(
        <CreateBlockModal
          categories={categories}
          defaultDate={defaultDate || weekStartDate}
          onClose={closeModal}
          onSubmit={async (blockData: CreateBlockPayload) => {
            try {
              await api.createBlock(blockData);
              showToast('Block planned', 'success');
              await refreshDebt();
              await loadWeekData();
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
      weekStartDate,
      openModal,
      closeModal,
      showToast,
      refreshDebt,
      loadWeekData,
    ]
  );

  const openTemplatesModal = useCallback(async () => {
    try {
      const tmpls = await api.getTemplates();
      const reload = async () => {
        openTemplatesModal();
      };

      openModal(
        <ManageTemplatesModal
          templates={tmpls || []}
          onClose={closeModal}
          onAdd={() => {
            openModal(
              <CreateTemplateModal
                categories={categories}
                onClose={closeModal}
                onSubmit={async (tmplData: CreateTemplatePayload) => {
                  try {
                    await api.createTemplate(tmplData);
                    showToast('Template created', 'success');
                    openTemplatesModal();
                  } catch (err) {
                    const message =
                      err instanceof Error
                        ? err.message
                        : 'Failed to create template';
                    showToast(message, 'error');
                  }
                }}
              />
            );
          }}
          onToggle={async (tmpl: Template) => {
            try {
              await api.updateTemplate(tmpl.id, {
                ...tmpl,
                active: !tmpl.active,
              });
              showToast(`Template ${!tmpl.active ? 'activated' : 'paused'}`);
              await reload();
            } catch (err) {
              const message =
                err instanceof Error
                  ? err.message
                  : 'Failed to update template';
              showToast(message, 'error');
            }
          }}
          onDelete={async (tmpl: Template) => {
            try {
              await api.deleteTemplate(tmpl.id);
              showToast('Template deleted');
              await reload();
              await refreshDebt();
              await loadWeekData();
            } catch (err) {
              const message =
                err instanceof Error
                  ? err.message
                  : 'Failed to delete template';
              showToast(message, 'error');
            }
          }}
          onApply={async () => {
            try {
              const res = await api.applyTemplates(weekStartDate);
              showToast(
                `Templates applied! Created ${res.created_count} blocks.`,
                'success'
              );
              await refreshDebt();
              await loadWeekData();
            } catch (err) {
              const message =
                err instanceof Error
                  ? err.message
                  : 'Failed to apply templates';
              showToast('Failed to apply templates: ' + message, 'error');
            }
          }}
        />
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load templates';
      showToast('Failed to load templates: ' + message, 'error');
    }
  }, [
    categories,
    weekStartDate,
    openModal,
    closeModal,
    showToast,
    refreshDebt,
    loadWeekData,
  ]);

  const openLookbackModal = useCallback(() => {
    openModal(
      <WeekLookback
        weekDate={weekStartDate}
        onClose={closeModal}
        view={view}
      />
    );
  }, [weekStartDate, view, openModal, closeModal]);

  const allBlocks: Block[] =
    weekData?.days.flatMap((d) => d.blocks || []) || [];

  return (
    <div id="week-view" className="sub-view">
      <div className="view-header">
        <h1 className="view-heading">Week</h1>
        <div className="view-actions">
          <button
            type="button"
            id="week-lookback-btn"
            className="action-btn"
            onClick={openLookbackModal}
          >
            <Icon name="chart" /> Look back
          </button>
          {!isPartnerView ? (
            <>
              <button
                type="button"
                id="week-templates-btn"
                className="action-btn"
                onClick={openTemplatesModal}
              >
                <Icon name="bolt" /> Templates
              </button>
              <button
                type="button"
                id="week-add-block-btn"
                className="btn-primary"
                onClick={() => promptCreateBlock(weekStartDate)}
              >
                <Icon name="plus" /> Block
              </button>
            </>
          ) : null}
        </div>
      </div>

      <div className="week-nav-bar">
        <div className="week-nav-controls">
          <button
            type="button"
            id="week-prev-btn"
            className="btn-icon"
            aria-label="Previous week"
            onClick={() => setWeekStartDate(addDays(weekStartDate, -7))}
          >
            ‹
          </button>
          <span id="week-range-label" className="week-label">
            {weekData
              ? `${formatDateFriendly(
                  weekData.week_start
                )} – ${formatDateFriendly(addDays(weekData.week_start, 6))}`
              : `Week of ${formatDateFriendly(weekStartDate)}`}
          </span>
          <button
            type="button"
            id="week-next-btn"
            className="btn-icon"
            aria-label="Next week"
            onClick={() => setWeekStartDate(addDays(weekStartDate, 7))}
          >
            ›
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {partner && view === 'me' ? (
            <button
              type="button"
              id="week-both-btn"
              className={`action-btn ${bothMode ? 'active' : ''}`}
              aria-pressed={bothMode}
              onClick={handleToggleBoth}
            >
              Both
            </button>
          ) : null}
          <button
            type="button"
            id="week-today-btn"
            className="action-btn"
            onClick={() => setWeekStartDate(getMondayOfWeek(today))}
          >
            This week
          </button>
        </div>
      </div>

      <WeekSummary blocks={allBlocks} now={now} />

      <WeekTargetsRow weekTargets={weekTargets} />

      <CountdownChips today={today} view={view} isPartnerView={isPartnerView} />

      <div id="week-grid-container" className="week-grid">
        {(weekData?.days || []).map((day) => {
          const tasksDueThisDay = tasks.filter(
            (t) => t.due_date === day.date && t.status !== 'dropped'
          );
          const partnerDay =
            bothMode && partner && view === 'me'
              ? partnerWeekData?.days.find((d) => d.date === day.date) || null
              : null;

          return (
            <DayColumn
              key={day.date}
              day={day}
              currentDate={today}
              tasksDue={tasksDueThisDay}
              now={now}
              openBlockIds={openBlockIds}
              partnerDay={partnerDay}
              partnerLabel={partnerLabel}
              readOnly={isPartnerView}
              onOpenDay={(d) => router.push(`/?date=${d}`)}
              onAddBlock={isPartnerView ? undefined : (d) => promptCreateBlock(d)}
              onToggleBlockOpen={toggleBlockOpen}
              onBlockAction={isPartnerView ? undefined : handleBlockAction}
            />
          );
        })}
      </div>
    </div>
  );
}

export default function WeekPage() {
  const { today } = useAppData();

  if (!today) {
    return (
      <div className="app-shell-loading">
        <span>Loading week...</span>
      </div>
    );
  }

  const initialWeekStart = getMondayOfWeek(today);

  return <WeekViewReady initialWeekStart={initialWeekStart} today={today} />;
}
