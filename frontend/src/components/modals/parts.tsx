import React from 'react';
import { Icon } from '@/components/Icon';
import { Category } from '@/lib/types';
import { TIMEZONE } from '@/lib/timezone';
import { activeCategories, groupByType } from '@/lib/categories';

export function friendlyDate(dateStr: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${dateStr}T12:00:00+05:30`));
}

export { dateInKolkata } from '@/lib/timezone';

export function minutesBetween(startHHMM: string, endHHMM: string): number {
  if (!startHHMM || !endHHMM) return 0;
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  let diff = eh * 60 + em - (sh * 60 + sm);
  if (diff <= 0) diff += 24 * 60;
  return diff;
}

export function spanLabel(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m} min`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

interface ModalHeaderProps {
  title: string;
  sub?: string;
  onClose: () => void;
}

export function ModalHeader({ title, sub, onClose }: ModalHeaderProps) {
  return (
    <div className="modal-header">
      <div>
        <h3 className="modal-title" id="modal-title">
          {title}
        </h3>
        {sub ? <p className="modal-sub">{sub}</p> : null}
      </div>
      <button
        type="button"
        className="btn-icon"
        data-close
        onClick={onClose}
        aria-label="Close"
      >
        <Icon name="x" size={18} />
      </button>
    </div>
  );
}

interface ModalFooterProps {
  primaryLabel: React.ReactNode;
  cancelLabel?: string;
  onCancel?: () => void;
  variant?: string;
  type?: 'submit' | 'button';
  id?: string;
  onClickPrimary?: () => void;
  disabled?: boolean;
}

export function ModalFooter({
  primaryLabel,
  cancelLabel = 'Cancel',
  onCancel,
  variant = 'btn-primary',
  type = 'submit',
  id,
  onClickPrimary,
  disabled,
}: ModalFooterProps) {
  return (
    <div className="modal-footer">
      {cancelLabel && onCancel ? (
        <button
          type="button"
          className="action-btn"
          data-close
          onClick={onCancel}
        >
          {cancelLabel}
        </button>
      ) : null}
      <button
        type={type}
        className={variant}
        id={id}
        onClick={onClickPrimary}
        disabled={disabled}
      >
        {primaryLabel}
      </button>
    </div>
  );
}

interface StarRatingProps {
  id: string;
  value: number;
  label: string;
  onChange: (val: number) => void;
}

export function StarRating({ id, value, label, onChange }: StarRatingProps) {
  const stars = [1, 2, 3, 4, 5];
  return (
    <div className="star-rating" id={id} role="radiogroup" aria-label={label}>
      {stars.map((v) => (
        <button
          key={v}
          type="button"
          className={`star-item ${v <= value ? 'active' : ''}`}
          data-val={v}
          role="radio"
          aria-checked={v === value}
          aria-label={`${v} of 5`}
          onClick={() => onChange(v)}
        >
          ★
        </button>
      ))}
    </div>
  );
}

interface CategoryChipsProps {
  categories: Category[];
  prefix: string;
  selectedId: number | null;
  onChange: (id: number) => void;
}

export function CategoryChips({
  categories,
  prefix,
  selectedId,
  onChange,
}: CategoryChipsProps) {
  const active = activeCategories(categories);
  const groups = groupByType(active).filter((g) => g.categories.length > 0);

  return (
    <div className="category-picker">
      {groups.map((group) => (
        <div key={group.type} className="cat-picker-group">
          <div className="cat-group-label">{group.label}</div>
          <div className="category-chips">
            {group.categories.map((cat, idx) => {
              const isChecked =
                selectedId !== null
                  ? selectedId === cat.id
                  : active.length > 0 && active[0].id === cat.id;
              return (
                <React.Fragment key={cat.id}>
                  <input
                    type="radio"
                    id={`${prefix}-${cat.id}`}
                    name={`${prefix}-category_id`}
                    value={cat.id}
                    className="chip-radio"
                    checked={isChecked}
                    onChange={() => onChange(cat.id)}
                  />
                  <label htmlFor={`${prefix}-${cat.id}`} className="chip-label">
                    <span
                      className="cat-dot"
                      style={{ backgroundColor: cat.color }}
                    />
                    <span>{cat.name}</span>
                    {cat.private ? (
                      <Icon name="lock" size={12} className="cat-lock-icon" />
                    ) : null}
                  </label>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

interface DurationHintProps {
  startTime: string;
  endTime: string;
  id?: string;
}

export function DurationHint({ startTime, endTime, id }: DurationHintProps) {
  if (!startTime || !endTime) {
    return <div id={id} className="duration-hint"></div>;
  }
  const mins = minutesBetween(startTime, endTime);
  let text = spanLabel(mins);
  let cls = 'duration-hint';
  if (mins < 45) {
    text += ' · shorter than the usual 45 min';
    cls += ' is-warn';
  } else if (mins > 120) {
    text += ' · over 2 hours, consider splitting it';
    cls += ' is-warn';
  }
  return (
    <div id={id} className={cls}>
      {text}
    </div>
  );
}
