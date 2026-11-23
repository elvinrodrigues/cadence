import React from 'react';
import { Icon } from '@/components/Icon';
import { Category, Task } from '@/lib/types';
import { TIMEZONE, getTodayDateString } from '@/lib/timezone';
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
  readOnly?: boolean;
}

export function StarRating({ id, value, label, onChange, readOnly = false }: StarRatingProps) {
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
          disabled={readOnly}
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
  onChange: (id: number | null) => void;
  /** Offer a "None" chip (for things where no category is allowed, like tasks). */
  allowNone?: boolean;
}

export function CategoryChips({
  categories,
  prefix,
  selectedId,
  onChange,
  allowNone = false,
}: CategoryChipsProps) {
  const active = activeCategories(categories);
  const groups = groupByType(active).filter((g) => g.categories.length > 0);

  return (
    <div className="category-picker">
      {allowNone ? (
        <div className="category-chips">
          <input
            type="radio"
            id={`${prefix}-none`}
            name={`${prefix}-category_id`}
            value=""
            className="chip-radio"
            checked={selectedId === null}
            onChange={() => onChange(null)}
          />
          <label htmlFor={`${prefix}-none`} className="chip-label">
            <span>None</span>
          </label>
        </div>
      ) : null}
      {groups.map((group) => (
        <div key={group.type} className="cat-picker-group">
          <div className="cat-group-label">{group.label}</div>
          <div className="category-chips">
            {group.categories.map((cat, idx) => {
              // Only the real selection is shown; nothing is checked when there is none.
              const isChecked = selectedId === cat.id;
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

interface TaskSelectProps {
  selectedTaskId: number | null;
  selectedTaskTitle?: string | null;
  onSelect: (task: Task | null) => void;
  today?: string | null;
}

export function TaskSelect({
  selectedTaskId,
  selectedTaskTitle,
  onSelect,
  today,
}: TaskSelectProps) {
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [isOpen, setIsOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');

  React.useEffect(() => {
    let active = true;
    import('@/lib/api').then(({ api }) => {
      api.getTasks({ status: 'open' }).then((res) => {
        if (active) setTasks(res || []);
      });
    });
    return () => {
      active = false;
    };
  }, []);

  const selected = tasks.find((t) => t.id === selectedTaskId);
  const displayTitle = selected?.title || selectedTaskTitle;

  if (selectedTaskId && displayTitle) {
    return (
      <div
        className="list-row"
        style={{
          background: 'var(--surface-2)',
          padding: '6px 10px',
          borderRadius: 'var(--radius-sm)',
        }}
      >
        <Icon name="checklist" size={14} />
        <span
          style={{
            fontSize: '13px',
            fontWeight: 500,
            flex: 1,
            marginLeft: '6px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {displayTitle}
        </span>
        <button
          type="button"
          className="btn-ghost btn-sm"
          style={{ padding: '0 6px', height: '24px' }}
          onClick={() => onSelect(null)}
        >
          Clear
        </button>
      </div>
    );
  }

  const currentDate = today || getTodayDateString();
  const filtered = tasks.filter((t) => {
    if (!search.trim()) return true;
    return t.title.toLowerCase().includes(search.toLowerCase());
  });

  return (
    <div style={{ position: 'relative' }}>
      {!isOpen ? (
        <button
          type="button"
          className="action-btn btn-sm"
          onClick={() => setIsOpen(true)}
        >
          <Icon name="plus" size={12} /> Link to task
        </button>
      ) : (
        <div
          style={{
            border: '1px solid var(--border-strong)',
            borderRadius: 'var(--radius-sm)',
            padding: '8px',
            background: 'var(--surface)',
          }}
        >
          <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
            <input
              type="search"
              className="form-input"
              style={{ height: '30px', padding: '4px 8px', fontSize: '12px' }}
              placeholder="Search open tasks…"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => {
                setIsOpen(false);
                setSearch('');
              }}
            >
              Cancel
            </button>
          </div>
          <div style={{ maxHeight: '160px', overflowY: 'auto' }}>
            {filtered.length === 0 ? (
              <div
                className="empty-desc"
                style={{ fontSize: '12px', padding: '6px 0' }}
              >
                No open tasks
              </div>
            ) : (
              filtered.map((t) => {
                return (
                  <div
                    key={t.id}
                    className="list-row"
                    style={{
                      padding: '6px 8px',
                      cursor: 'pointer',
                      borderRadius: '4px',
                    }}
                    onClick={() => {
                      onSelect(t);
                      setIsOpen(false);
                      setSearch('');
                    }}
                  >
                    <span
                      style={{
                        fontSize: '13px',
                        flex: 1,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {t.title}
                    </span>
                    {t.due_date ? (
                      <span
                        className="duration-pill"
                        style={{ fontSize: '10px', marginLeft: '6px' }}
                      >
                        {t.due_date === currentDate ? 'Today' : t.due_date}
                      </span>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
