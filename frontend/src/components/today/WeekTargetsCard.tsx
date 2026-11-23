'use client';

import React from 'react';
import Link from 'next/link';
import { WeekTargets } from '@/lib/types';
import {
  formatTargetMinutes,
  pacePercent,
  targetPercent,
  targetState,
} from '@/lib/targets';

interface WeekTargetsCardProps {
  weekTargets: WeekTargets | null;
  isPartnerView: boolean;
}

export function WeekTargetsCard({
  weekTargets,
  isPartnerView,
}: WeekTargetsCardProps) {
  const hasTargets = Boolean(weekTargets && weekTargets.targets.length > 0);

  if (!hasTargets) {
    if (isPartnerView) {
      return null;
    }
    return (
      <div className="side-card" id="week-targets-card">
        <div className="side-card-title">This week</div>
        <div className="side-card-sub" style={{ marginTop: '6px' }}>
          Set weekly targets in{' '}
          <Link
            href="/settings"
            style={{ color: 'var(--accent)', textDecoration: 'underline' }}
          >
            Settings → Categories
          </Link>
        </div>
      </div>
    );
  }

  const targets = weekTargets?.targets || [];
  const daysLeft = weekTargets?.days_left ?? 0;

  return (
    <div className="side-card" id="week-targets-card">
      <div className="side-card-title">This week</div>
      <div
        style={{
          marginTop: '8px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
        }}
      >
        {targets.map((t, idx) => {
          const state = targetState(t);
          const barColor =
            state === 'done'
              ? 'var(--success)'
              : state === 'behind'
              ? 'var(--warning)'
              : 'var(--accent)';
          const pct = targetPercent(t);
          const pace = pacePercent(t);
          const isLast = idx === targets.length - 1;

          return (
            <div
              key={t.category_id}
              className="target-row"
              style={{
                paddingBottom: isLast ? 0 : '8px',
                borderBottom: isLast ? 'none' : '1px solid var(--border)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    minWidth: 0,
                  }}
                >
                  <span
                    className="cat-dot"
                    style={{ backgroundColor: t.color, flexShrink: 0 }}
                  />
                  <span
                    style={{
                      fontSize: '13px',
                      fontWeight: 500,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {t.name}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: '12px',
                    color: 'var(--text-2)',
                    fontVariantNumeric: 'tabular-nums',
                    flexShrink: 0,
                  }}
                >
                  {formatTargetMinutes(t.done_min)} /{' '}
                  {formatTargetMinutes(t.target_min)}
                  {daysLeft > 0 ? ` · ${daysLeft} days left` : ''}
                </div>
              </div>

              <div
                role="progressbar"
                aria-valuenow={t.done_min}
                aria-valuemin={0}
                aria-valuemax={t.target_min}
                aria-label={`${t.name}: ${formatTargetMinutes(t.done_min)} of ${formatTargetMinutes(t.target_min)}`}
                style={{
                  position: 'relative',
                  height: '6px',
                  borderRadius: '3px',
                  background: 'var(--surface-2)',
                  overflow: 'hidden',
                  margin: '6px 0 2px',
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: 0,
                    width: `${pct}%`,
                    backgroundColor: barColor,
                    borderRadius: '3px',
                  }}
                />
                {pace > 0 && pace < 100 ? (
                  <div
                    style={{
                      position: 'absolute',
                      top: 0,
                      bottom: 0,
                      left: `calc(${pace}% - 1px)`,
                      width: '2px',
                      backgroundColor: 'var(--text-3)',
                      opacity: 0.8,
                      zIndex: 2,
                    }}
                  />
                ) : null}
              </div>

              {t.planned_min > 0 ? (
                <div
                  style={{
                    fontSize: '11px',
                    color: 'var(--text-3)',
                    textAlign: 'right',
                  }}
                >
                  +{formatTargetMinutes(t.planned_min)} planned
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
