'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { Deadline } from '@/lib/types';
import { api, ViewAs } from '@/lib/api';
import { countdownLabel, isUrgent } from '@/lib/targets';

interface CountdownChipsProps {
  today: string;
  view?: ViewAs;
  isPartnerView?: boolean;
}

export function CountdownChips({
  today,
  view = 'me',
  isPartnerView = false,
}: CountdownChipsProps) {
  const [deadlines, setDeadlines] = useState<Deadline[]>([]);

  useEffect(() => {
    let active = true;
    api
      .getDeadlines(false, view)
      .then((res) => {
        if (active) {
          setDeadlines(res || []);
        }
      })
      .catch(() => {
        if (active) setDeadlines([]);
      });
    return () => {
      active = false;
    };
  }, [view]);

  const upcoming = deadlines.slice(0, 3);
  if (upcoming.length === 0) return null;

  return (
    <div
      className="countdown-chips"
      style={{
        display: 'inline-flex',
        flexWrap: 'wrap',
        gap: '6px',
        alignItems: 'center',
        marginBottom: '14px',
      }}
    >
      {upcoming.map((d) => {
        const urgent = isUrgent(d, today);
        const label = `${d.title} · ${countdownLabel(d.date, today)}`;
        const chipClass = `chip ${urgent ? 'chip-danger' : ''}`;

        if (isPartnerView) {
          return (
            <span
              key={d.id}
              className={chipClass}
              style={{ cursor: 'default' }}
            >
              {d.category_color ? (
                <span
                  className="cat-dot"
                  style={{ backgroundColor: d.category_color }}
                />
              ) : null}
              <span>{label}</span>
            </span>
          );
        }

        return (
          <Link
            key={d.id}
            href="/settings#countdowns"
            className={chipClass}
            style={{ textDecoration: 'none' }}
          >
            {d.category_color ? (
              <span
                className="cat-dot"
                style={{ backgroundColor: d.category_color }}
              />
            ) : null}
            <span>{label}</span>
          </Link>
        );
      })}
    </div>
  );
}
