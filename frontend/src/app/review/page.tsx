'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { WeekSummary, WeekTargets } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { getMondayOfWeek, getTodayDateString } from '@/lib/timezone';
import { shiftWeek, weekRangeLabel, formatMinutes } from '@/lib/review';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useView } from '@/components/providers/ViewProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { useOnSynced } from '@/components/OfflineStatus';
import { Icon } from '@/components/Icon';
import { WeekLookback } from '@/components/review/WeekLookback';
import { DayCharts } from '@/components/review/DayCharts';
import { AIReviewCard, HabitsWeek, SkipReasons } from '@/components/review/ReviewSections';
import { WeekTargetsRow } from '@/components/week/WeekTargetsRow';

export default function ReviewPage() {
  const { today: appToday } = useAppData();
  const today = appToday || getTodayDateString();
  const { view, isPartnerView, partnerLabel } = useView();
  const { showToast } = useToast();
  const thisMonday = getMondayOfWeek(today);
  const [monday, setMonday] = useState(thisMonday);
  const [summary, setSummary] = useState<WeekSummary | null>(null);
  const [targets, setTargets] = useState<WeekTargets | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, t] = await Promise.all([
        api.getWeekSummary(monday, view),
        api.getTargets(monday, view).catch(() => null),
      ]);
      setSummary(s);
      setTargets(t);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(err instanceof Error ? err.message : 'Failed to load the review', 'error');
    } finally {
      setLoading(false);
    }
  }, [monday, view, showToast]);

  useEffect(() => {
    void load();
  }, [load]);
  useOnSynced(load);

  const isThisWeek = monday === thisMonday;
  const days = summary?.day_stats ?? [];
  const untracked = days.reduce((s, d) => s + (d.untracked_min ?? 0), 0);
  const resolved = summary
    ? summary.blocks.done + summary.blocks.partial + summary.blocks.skipped + summary.blocks.unresolved
    : 0;
  const completion = summary && resolved > 0
    ? Math.round(((summary.blocks.done + summary.blocks.partial / 2) / resolved) * 100)
    : null;

  return (
    <div className="review-view">
      <div className="review-head">
        <div>
          <h1 className="view-heading">
            {isPartnerView ? `${partnerLabel}'s week` : 'Review'}
          </h1>
          <p className="review-sub">{weekRangeLabel(monday)}{isThisWeek ? ' · this week' : ''}</p>
        </div>
        <div className="day-nav" role="group" aria-label="Change week">
          <button type="button" className="btn-icon" aria-label="Previous week" onClick={() => setMonday(shiftWeek(monday, -1))}>
            <Icon name="chevronLeft" />
          </button>
          {!isThisWeek ? (
            <button type="button" className="action-btn btn-sm" onClick={() => setMonday(thisMonday)}>
              This week
            </button>
          ) : null}
          <button
            type="button"
            className="btn-icon"
            aria-label="Next week"
            disabled={isThisWeek}
            onClick={() => setMonday(shiftWeek(monday, 1))}
          >
            <Icon name="chevronRight" />
          </button>
        </div>
      </div>

      {loading && !summary ? (
        <div className="app-shell-loading">
          <span>Loading the week…</span>
        </div>
      ) : summary ? (
        <>
          <div className="review-tiles" role="list">
            <div className="stat" role="listitem">
              <div className="stat-label">Completed</div>
              <div className="stat-value">{completion != null ? `${completion}%` : '–'}</div>
              <div className="stat-sub">
                {summary.blocks.done} done · {summary.blocks.partial} partial · {summary.blocks.skipped} skipped
              </div>
            </div>
            <div className="stat" role="listitem">
              <div className="stat-label">Untracked</div>
              <div className="stat-value">{formatMinutes(untracked)}</div>
              <div className="stat-sub">awake, nothing planned or logged</div>
            </div>
            <div className="stat" role="listitem">
              <div className="stat-label">Moves</div>
              <div className="stat-value">{summary.moves ?? 0}</div>
              <div className="stat-sub">within 24h of a block</div>
            </div>
            <div className="stat" role="listitem">
              <div className="stat-label">Unresolved</div>
              <div className={`stat-value ${summary.blocks.unresolved > 0 ? 'is-warn' : ''}`}>{summary.blocks.unresolved}</div>
              <div className="stat-sub">ended, never marked</div>
            </div>
          </div>

          <AIReviewCard review={summary.ai_review} readOnly={isPartnerView} />

          {days.length === 7 ? <DayCharts days={days} today={today} /> : null}

          {targets && targets.targets.length > 0 ? (
            <section className="review-card" aria-labelledby="review-targets-title">
              <h2 className="review-card-title" id="review-targets-title">
                Weekly targets
              </h2>
              <WeekTargetsRow weekTargets={targets} />
            </section>
          ) : null}

          <div className="review-grid-2">
            <SkipReasons reasons={summary.skip_reasons} />
            <HabitsWeek habits={summary.habits ?? []} monday={monday} />
          </div>

          <section className="review-card">
            <WeekLookback weekDate={monday} view={view} preloaded={summary} />
          </section>
        </>
      ) : null}
    </div>
  );
}
