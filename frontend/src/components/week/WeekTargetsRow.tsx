'use client';

import React from 'react';
import { WeekTargets } from '@/lib/types';
import {
  formatTargetMinutes,
  pacePercent,
  targetPercent,
  targetState,
} from '@/lib/targets';

interface WeekTargetsRowProps {
  weekTargets: WeekTargets | null;
}

export function WeekTargetsRow({ weekTargets }: WeekTargetsRowProps) {
  if (!weekTargets || weekTargets.targets.length === 0) {
    return null;
  }

  return (
    <div
      className="week-targets-row"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '8px',
        marginBottom: '14px',
      }}
    >
      {weekTargets.targets.map((t) => {
        const state = targetState(t);
        const barColor =
          state === 'done'
            ? 'var(--success)'
            : state === 'behind'
            ? 'var(--warning)'
            : 'var(--accent)';
        const pct = targetPercent(t);
        const pace = pacePercent(t);

        return (
          <div
            key={t.category_id}
            className="week-target-item"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              padding: '6px 10px',
              minWidth: '150px',
              flex: '1 1 160px',
              maxWidth: '240px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '6px',
                fontSize: '12px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  minWidth: 0,
                }}
              >
                <span
                  className="cat-dot"
                  style={{ backgroundColor: t.color, flexShrink: 0 }}
                />
                <span
                  style={{
                    fontWeight: 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {t.name}
                </span>
              </div>
              <span
                style={{
                  color: 'var(--text-2)',
                  fontVariantNumeric: 'tabular-nums',
                  flexShrink: 0,
                  fontSize: '11px',
                }}
              >
                {formatTargetMinutes(t.done_min)} /{' '}
                {formatTargetMinutes(t.target_min)}
              </span>
            </div>

            <div
              role="progressbar"
              aria-valuenow={t.done_min}
              aria-valuemin={0}
              aria-valuemax={t.target_min}
              aria-label={`${t.name}: ${formatTargetMinutes(t.done_min)} of ${formatTargetMinutes(t.target_min)}`}
              style={{
                position: 'relative',
                height: '4px',
                borderRadius: '2px',
                background: 'var(--surface-2)',
                overflow: 'hidden',
                margin: '5px 0 2px',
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
                  borderRadius: '2px',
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
                  fontSize: '10px',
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
  );
}
