'use client';

import React from 'react';
import { AIReview, HabitWeek } from '@/lib/types';
import { SKIP_REASON_LABELS } from '@/components/modals/SkipReasonModal';
import { WEEKDAY_SHORT, barPercent, inlineRuns, parseReviewMarkdown } from '@/lib/review';
import { addDays } from '@/lib/timezone';

/** Every skip reason this week as a horizontal bar, most common first. */
export function SkipReasons({ reasons }: { reasons: Record<string, number> }) {
  const rows = Object.entries(reasons)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((s, [, n]) => s + n, 0);
  return (
    <section className="review-card" aria-labelledby="review-skips-title">
      <h2 className="review-card-title" id="review-skips-title">
        Why blocks were skipped
      </h2>
      {rows.length === 0 ? (
        <p className="review-empty">Nothing was skipped this week.</p>
      ) : (
        <ul className="hbar-list">
          {rows.map(([reason, n]) => (
            <li key={reason} className="hbar-row" title={`${n} of ${total} skips`}>
              <span className="hbar-label">{SKIP_REASON_LABELS[reason] ?? reason}</span>
              <span className="hbar-track" aria-hidden="true">
                <span className="hbar-fill" style={{ width: `${barPercent(n, rows[0][1])}%` }} />
              </span>
              <span className="hbar-value">{n}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Habits as a week grid: a filled dot for each day done. */
export function HabitsWeek({ habits, monday }: { habits: HabitWeek[]; monday: string }) {
  if (habits.length === 0) return null;
  const dates = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  return (
    <section className="review-card" aria-labelledby="review-habits-title">
      <h2 className="review-card-title" id="review-habits-title">
        Habits
      </h2>
      <div className="review-table-wrap">
        <table className="habit-grid">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Habit</span>
              </th>
              {WEEKDAY_SHORT.map((d) => (
                <th key={d} scope="col">
                  {d.slice(0, 2)}
                </th>
              ))}
              <th scope="col">Days</th>
            </tr>
          </thead>
          <tbody>
            {habits.map((h) => {
              const done = new Set(h.done_days);
              return (
                <tr key={h.id}>
                  <th scope="row">{h.name}</th>
                  {dates.map((d, i) => (
                    <td key={d}>
                      <span
                        className={`habit-dot ${done.has(d) ? 'is-done' : ''}`}
                        role="img"
                        aria-label={`${WEEKDAY_SHORT[i]}: ${done.has(d) ? 'done' : 'not done'}`}
                      />
                    </td>
                  ))}
                  <td className="habit-count">{done.size}/7</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Inline({ text }: { text: string }) {
  return (
    <>
      {inlineRuns(text).map((r, i) =>
        r.style === 'bold' ? (
          <strong key={i}>{r.text}</strong>
        ) : r.style === 'italic' ? (
          <em key={i}>{r.text}</em>
        ) : (
          <React.Fragment key={i}>{r.text}</React.Fragment>
        )
      )}
    </>
  );
}

/** The weekly review written in Claude Code, or how to get one. */
export function AIReviewCard({ review, readOnly }: { review: AIReview | null | undefined; readOnly: boolean }) {
  return (
    <section className="review-card ai-review" aria-labelledby="review-ai-title">
      <h2 className="review-card-title" id="review-ai-title">
        Weekly review
      </h2>
      {review ? (
        <div className="ai-review-body">
          {parseReviewMarkdown(review.content).map((b, i) => {
            if (b.kind === 'heading') return <h3 key={i}>{b.text}</h3>;
            if (b.kind === 'paragraph')
              return (
                <p key={i}>
                  <Inline text={b.text} />
                </p>
              );
            const items = b.items.map((it, j) => (
              <li key={j}>
                <Inline text={it} />
              </li>
            ));
            return b.ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
          })}
        </div>
      ) : (
        <p className="review-empty">
          {readOnly
            ? 'No review written for this week yet.'
            : 'No review yet. On Sunday, run /weekly-review in Claude Code to write one from this week’s data; it appears here.'}
        </p>
      )}
    </section>
  );
}
