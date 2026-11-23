'use client';

import React, { useState, useEffect } from 'react';
import { WeekSummary, Settings } from '@/lib/types';
import { api, ApiError, ViewAs } from '@/lib/api';
import { formatHours, formatSpan } from '@/lib/today-layout';
import { formatDateFriendly, TIMEZONE } from '@/lib/timezone';
import { Icon } from '@/components/Icon';

interface WeekLookbackProps {
  weekDate: string;
  onClose?: () => void;
  view?: ViewAs;
  /** Already loaded by the page (the Review page): skips fetching it again. */
  preloaded?: WeekSummary | null;
}

const TYPE_COLORS: Record<string, string> = {
  focus: '#3a63d8',
  essential: '#38a169',
  leisure: '#805ad5',
  waste: '#e53e3e',
  social: '#dd6b20',
  rest: '#319795',
};

const TYPE_LABELS: Record<string, string> = {
  focus: 'Focus',
  essential: 'Essential',
  leisure: 'Leisure',
  waste: 'Waste',
  social: 'Social',
  rest: 'Rest',
};

export function WeekLookback({ weekDate, onClose, view = 'me', preloaded }: WeekLookbackProps) {
  const [summary, setSummary] = useState<WeekSummary | null>(null);
  const [settings, setSettings] = useState<Settings>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    Promise.all([
      preloaded ? Promise.resolve(preloaded) : api.getWeekSummary(weekDate, view),
      api.getSettings(view).catch(() => ({})),
    ])
      .then(([sum, setts]) => {
        if (!active) return;
        setSummary(sum);
        setSettings(setts);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) return;
        setError(
          err instanceof Error ? err.message : 'Failed to load week summary'
        );
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [weekDate, view, preloaded]);

  if (loading) {
    return (
      <div className="lookback-loading" style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-3)' }}>
        Loading week look-back…
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="error-box">
        {error || 'Unable to display week summary'}
      </div>
    );
  }

  // 1. Headline numbers
  const focusType = summary.by_type.find((t) => t.type === 'focus');
  const focusDoneMin = (focusType?.done_min || 0) + (focusType?.logged_min || 0);
  const focusPlanMin = focusType?.planned_min || 0;

  const blocksDone = summary.blocks.done;
  const blocksPlanned = summary.blocks.planned;
  const blockDonePct =
    blocksPlanned > 0 ? Math.round((blocksDone / blocksPlanned) * 100) : 0;

  const avgRatingText =
    summary.avg_rating !== null
      ? `${summary.avg_rating.toFixed(1)} / 5 rating`
      : 'No ratings';

  const avgSleepText =
    summary.sleep.avg_hours !== null
      ? `${summary.sleep.avg_hours.toFixed(1)}h avg sleep`
      : 'No sleep logs';

  // 2. Horizontal stacked bar by category type (done + logged)
  const typeMinutesList = ['focus', 'essential', 'leisure', 'waste', 'social', 'rest'].map(
    (typeKey) => {
      const match = summary.by_type.find((t) => t.type === typeKey);
      const totalMin = (match?.done_min || 0) + (match?.logged_min || 0);
      return {
        type: typeKey,
        label: TYPE_LABELS[typeKey] || typeKey,
        color: TYPE_COLORS[typeKey] || '#8a8984',
        minutes: totalMin,
      };
    }
  );

  const totalTypeMinutes = typeMinutesList.reduce((acc, it) => acc + it.minutes, 0);

  // 3. Top 3 categories by time
  const categoriesByTime = [...summary.by_category]
    .map((c) => ({
      ...c,
      totalMin: c.done_min + c.logged_min,
    }))
    .filter((c) => c.totalMin > 0)
    .sort((a, b) => b.totalMin - a.totalMin)
    .slice(0, 3);

  // 4. Most common skip reason
  let mostCommonReason: { reason: string; count: number } | null = null;
  for (const [reason, count] of Object.entries(summary.skip_reasons || {})) {
    if (count > 0 && (!mostCommonReason || count > mostCommonReason.count)) {
      mostCommonReason = { reason, count };
    }
  }

  // 5. Planned vs actual
  let plannedVsActualText: string | null = null;
  if (summary.actual && summary.actual.tracked_blocks >= 3) {
    const workedPct =
      summary.actual.planned_min > 0
        ? Math.round((summary.actual.actual_min / summary.actual.planned_min) * 100)
        : 0;

    let delayNote = '';
    if (summary.actual.avg_start_delay_min !== null) {
      const d = Math.round(summary.actual.avg_start_delay_min);
      if (d > 0) {
        delayNote = `, starting ${d} min late on average`;
      } else if (d < 0) {
        delayNote = `, starting ${Math.abs(d)} min early on average`;
      } else {
        delayNote = ', starting on time on average';
      }
    }
    plannedVsActualText = `You worked ${workedPct}% of tracked plans${delayNote}.`;
  }

  // 6. Week's wins
  const winsList = (summary.days || [])
    .filter((d) => d.wins && d.wins.trim())
    .map((d) => {
      const dateObj = new Date(`${d.date}T12:00:00+05:30`);
      const dayName = new Intl.DateTimeFormat('en-IN', {
        timeZone: TIMEZONE,
        weekday: 'short',
      }).format(dateObj);
      return {
        date: d.date,
        dayName,
        wins: d.wins.trim(),
      };
    });

  const autoApplyOn = settings.auto_apply_templates !== 'false';

  return (
    <div className="lookback-container" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div className="lookback-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ fontSize: '18px', fontWeight: 600 }}>Your week</h2>
          <div style={{ fontSize: '13px', color: 'var(--text-2)' }}>
            {formatDateFriendly(summary.week_start)} – {formatDateFriendly(summary.week_end)}
          </div>
        </div>
        {onClose ? (
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Close"
          >
            <Icon name="x" />
          </button>
        ) : null}
      </div>

      {/* Headline numbers */}
      <div
        className="stats"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
          gap: '8px',
        }}
      >
        <div className="stat">
          <div className="stat-label">Focus hours</div>
          <div className="stat-value">
            {formatHours(focusDoneMin)}h <small>/ {formatHours(focusPlanMin)}h</small>
          </div>
          <div className="stat-sub">Done vs planned</div>
        </div>
        <div className="stat">
          <div className="stat-label">Blocks completed</div>
          <div className="stat-value">
            {blockDonePct}%
          </div>
          <div className="stat-sub">
            {blocksDone} of {blocksPlanned} planned
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">Days closed</div>
          <div className="stat-value">
            {summary.days_closed} <small>/ 7</small>
          </div>
          <div className="stat-sub">{avgRatingText}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Sleep</div>
          <div className="stat-value">
            {summary.sleep.avg_hours !== null ? `${summary.sleep.avg_hours.toFixed(1)}h` : '--'}
          </div>
          <div className="stat-sub">
            {summary.sleep.under_six} night{summary.sleep.under_six === 1 ? '' : 's'} under 6h
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">Tasks completed</div>
          <div className="stat-value">{summary.tasks.completed}</div>
          <div className="stat-sub">{summary.tasks.created} created</div>
        </div>
      </div>

      {/* Category type stacked bar */}
      {totalTypeMinutes > 0 ? (
        <div className="lookback-section" style={{ background: 'var(--surface-2)', padding: '12px', borderRadius: 'var(--radius-md)' }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-2)', marginBottom: '8px' }}>
            Time by category type
          </div>
          <div
            className="lookback-stacked-bar"
            style={{
              display: 'flex',
              height: '12px',
              borderRadius: '6px',
              overflow: 'hidden',
              background: 'var(--surface-3)',
              marginBottom: '10px',
            }}
          >
            {typeMinutesList.map((item) => {
              if (item.minutes <= 0) return null;
              const widthPct = (item.minutes / totalTypeMinutes) * 100;
              return (
                <div
                  key={item.type}
                  style={{
                    width: `${widthPct}%`,
                    backgroundColor: item.color,
                  }}
                  title={`${item.label}: ${formatSpan(item.minutes)} (${Math.round(widthPct)}%)`}
                />
              );
            })}
          </div>
          <div
            className="lookback-legend"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '6px 14px',
              fontSize: '12px',
              color: 'var(--text-2)',
            }}
          >
            {typeMinutesList
              .filter((it) => it.minutes > 0)
              .map((item) => (
                <div key={item.type} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <span
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      backgroundColor: item.color,
                    }}
                  />
                  <span>
                    {item.label} · {formatSpan(item.minutes)}
                  </span>
                </div>
              ))}
          </div>
        </div>
      ) : null}

      {/* Top 3 categories */}
      {categoriesByTime.length > 0 ? (
        <div className="lookback-section">
          <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-2)', marginBottom: '6px' }}>
            Top categories by time
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {categoriesByTime.map((cat, idx) => (
              <div
                key={cat.category_id || idx}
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
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      backgroundColor: cat.color || '#3a63d8',
                    }}
                  />
                  <span style={{ fontWeight: 500 }}>{cat.name}</span>
                </div>
                <span style={{ color: 'var(--text-2)', fontVariantNumeric: 'tabular-nums' }}>
                  {formatSpan(cat.totalMin)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Most common skip reason */}
      <div
        className="lookback-section"
        style={{
          fontSize: '13px',
          color: 'var(--text-2)',
          padding: '8px 12px',
          background: 'var(--surface-2)',
          borderRadius: 'var(--radius-sm)',
        }}
      >
        <span style={{ fontWeight: 500, color: 'var(--text)' }}>Skip patterns: </span>
        {mostCommonReason
          ? `Most common skip reason was ${mostCommonReason.reason.replace(/_/g, ' ')} (${mostCommonReason.count} time${mostCommonReason.count === 1 ? '' : 's'}).`
          : 'No blocks were skipped this week.'}
      </div>

      {/* Planned vs actual */}
      {plannedVsActualText ? (
        <div
          className="lookback-section"
          style={{
            fontSize: '13px',
            color: 'var(--accent-text)',
            padding: '8px 12px',
            background: 'var(--accent-bg)',
            borderRadius: 'var(--radius-sm)',
            fontWeight: 500,
          }}
        >
          {plannedVsActualText}
        </div>
      ) : null}

      {/* Week's wins */}
      <div className="lookback-section">
        <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-2)', marginBottom: '6px' }}>
          Wins this week
        </div>
        {winsList.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {winsList.map((item, i) => (
              <div
                key={i}
                style={{
                  fontSize: '13px',
                  padding: '6px 10px',
                  background: 'var(--surface-2)',
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  gap: '8px',
                }}
              >
                <span style={{ fontWeight: 600, color: 'var(--text-2)', flexShrink: 0 }}>
                  {item.dayName}
                </span>
                <span style={{ color: 'var(--text)' }}>{item.wins}</span>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: '13px', color: 'var(--text-3)' }}>
            No wins recorded this week.
          </div>
        )}
      </div>

      {/* Templates note */}
      {autoApplyOn ? (
        <div
          style={{
            fontSize: '12px',
            color: 'var(--text-3)',
            borderTop: '1px solid var(--border)',
            paddingTop: '10px',
            marginTop: '4px',
          }}
        >
          Next week&apos;s templates are added automatically.
        </div>
      ) : null}
    </div>
  );
}
