'use client';

import React, { useState } from 'react';
import { DayStats } from '@/lib/types';
import { WEEKDAY_SHORT, barPercent, formatCompact, formatMinutes } from '@/lib/review';

interface Column {
  value: number | null;
  /** Optional lighter bar behind the value (e.g. planned behind done). */
  track?: number;
  label: string;
  /** Short value printed above the bar. */
  top: string;
  /** Small line under the bar (e.g. completion %). */
  sub?: string;
}

/**
 * Seven vertical bars, Mon..Sun, one metric. Values are labelled on top (only when there is
 * something), the weekday below; hovering or focusing a bar shows its full description.
 */
function DayColumns({
  title,
  hint,
  columns,
  max,
  fill,
  today,
  dates,
}: {
  title: string;
  hint?: string;
  columns: Column[];
  max: number;
  fill: string;
  today: string;
  dates: string[];
}) {
  return (
    <figure className="review-chart">
      <figcaption className="review-chart-title">
        {title}
        {hint ? <span className="review-chart-hint">{hint}</span> : null}
      </figcaption>
      <div className="day-cols" role="list">
        {columns.map((c, i) => {
          const h = barPercent(c.value ?? 0, max);
          const track = c.track != null ? barPercent(c.track, max) : 0;
          const isToday = dates[i] === today;
          return (
            <div
              key={dates[i]}
              className={`day-col ${isToday ? 'is-today' : ''}`}
              role="listitem"
              tabIndex={0}
              title={`${WEEKDAY_SHORT[i]} · ${c.label}`}
              aria-label={`${WEEKDAY_SHORT[i]}: ${c.label}`}
            >
              <div className="day-col-plot">
                {track > 0 ? <div className="day-col-track" style={{ height: `${track}%` }} /> : null}
                {h > 0 ? <div className="day-col-bar" style={{ height: `${h}%`, background: fill }} /> : null}
              </div>
              <div className="day-col-value">{c.value != null && c.value > 0 ? c.top : ''}</div>
              <div className="day-col-day">{WEEKDAY_SHORT[i]}</div>
              {c.sub ? <div className="day-col-sub">{c.sub}</div> : null}
            </div>
          );
        })}
      </div>
    </figure>
  );
}

export function DayCharts({ days, today }: { days: DayStats[]; today: string }) {
  const [asTable, setAsTable] = useState(false);
  if (days.length !== 7) return null;
  const dates = days.map((d) => d.date);
  const maxPlanned = Math.max(...days.map((d) => Math.max(d.planned_min, d.done_min + d.logged_min)), 60);
  const maxUntracked = Math.max(...days.map((d) => d.untracked_min ?? 0), 60);
  const maxSleep = Math.max(...days.map((d) => d.sleep_hours ?? 0), 8);

  return (
    <section className="review-card" aria-labelledby="review-days-title">
      <div className="review-card-head">
        <h2 className="review-card-title" id="review-days-title">
          Day by day
        </h2>
        <button type="button" className="action-btn btn-sm" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? 'Show charts' : 'Show as table'}
        </button>
      </div>

      {asTable ? (
        <div className="review-table-wrap">
          <table className="review-table">
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col">Done / planned</th>
                <th scope="col">Logged</th>
                <th scope="col">Completed</th>
                <th scope="col">Untracked</th>
                <th scope="col">Sleep</th>
                <th scope="col">Rating</th>
                <th scope="col">Moves</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d, i) => (
                <tr key={d.date}>
                  <th scope="row">{WEEKDAY_SHORT[i]}</th>
                  <td>
                    {formatMinutes(d.done_min)} / {formatMinutes(d.planned_min)}
                  </td>
                  <td>{formatMinutes(d.logged_min)}</td>
                  <td>{d.completion_pct != null ? `${d.completion_pct}%` : '–'}</td>
                  <td>{d.untracked_min != null ? formatMinutes(d.untracked_min) : '–'}</td>
                  <td>{d.sleep_hours != null ? `${d.sleep_hours}h` : '–'}</td>
                  <td>{d.rating != null ? `${d.rating}/5` : '–'}</td>
                  <td>{d.moves}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="review-charts">
          <DayColumns
            title="Done vs planned"
            hint="dark = done (+ logged), light = planned"
            dates={dates}
            today={today}
            max={maxPlanned}
            fill="var(--accent)"
            columns={days.map((d) => ({
              value: d.done_min + d.logged_min,
              track: d.planned_min,
              label: `${formatMinutes(d.done_min + d.logged_min)} done of ${formatMinutes(d.planned_min)} planned`,
              top: formatCompact(d.done_min + d.logged_min),
              sub: d.completion_pct != null ? `${d.completion_pct}%` : undefined,
            }))}
          />
          <DayColumns
            title="Untracked"
            hint="awake time with nothing planned or logged"
            dates={dates}
            today={today}
            max={maxUntracked}
            fill="var(--warning)"
            columns={days.map((d) => ({
              value: d.untracked_min,
              label: d.untracked_min != null ? `${formatMinutes(d.untracked_min)} untracked` : 'not yet',
              top: formatCompact(d.untracked_min ?? 0),
            }))}
          />
          <DayColumns
            title="Sleep"
            hint="hours, by wake-up day"
            dates={dates}
            today={today}
            max={maxSleep}
            fill="var(--text-3)"
            columns={days.map((d) => ({
              value: d.sleep_hours,
              label: d.sleep_hours != null ? `${d.sleep_hours}h sleep${d.wake_at ? `, up at ${d.wake_at}` : ''}` : 'sleep not logged',
              top: d.sleep_hours != null ? `${d.sleep_hours}h` : '',
            }))}
          />
        </div>
      )}
    </section>
  );
}
