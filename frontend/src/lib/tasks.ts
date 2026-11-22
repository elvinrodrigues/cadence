import { Task } from './types';
import { formatSpan } from './today-layout';

export type DueBucket =
  | 'overdue'
  | 'today'
  | 'tomorrow'
  | 'week'
  | 'later'
  | 'none';

export interface TaskGroup {
  key: DueBucket;
  label: string;
  tasks: Task[];
}

function parseDateDaysDiff(dateStr: string, todayStr: string): number {
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const [dy, dm, dd] = dateStr.split('-').map(Number);
  const tUtc = Date.UTC(ty, tm - 1, td, 12, 0, 0);
  const dUtc = Date.UTC(dy, dm - 1, dd, 12, 0, 0);
  return Math.round((dUtc - tUtc) / 86400000);
}

export function dueBucket(
  task: { due_date: string | null },
  today: string
): DueBucket {
  if (!task.due_date || task.due_date.trim() === '') {
    return 'none';
  }
  const diffDays = parseDateDaysDiff(task.due_date, today);
  if (diffDays < 0) return 'overdue';
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'tomorrow';
  if (diffDays >= 2 && diffDays <= 6) return 'week';
  return 'later';
}

export function dueLabel(due: string | null | undefined, today: string): string {
  if (!due || due.trim() === '') {
    return '';
  }
  const diffDays = parseDateDaysDiff(due, today);
  if (diffDays < 0) {
    if (diffDays === -1) return 'Yesterday';
    return `${Math.abs(diffDays)} days late`;
  }
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';

  const [dy, dm, dd] = due.split('-').map(Number);
  const dUtc = new Date(Date.UTC(dy, dm - 1, dd, 12, 0, 0));

  if (diffDays >= 2 && diffDays <= 6) {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'UTC',
      weekday: 'short',
    }).format(dUtc);
  }

  const month = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'UTC',
      month: 'short',
  }).format(dUtc);
  return `${dd} ${month}`;
}

export function taskProgressLabel(task: {
  done_minutes: number;
  planned_minutes: number;
  estimate_min: number | null;
}): string {
  const parts: string[] = [];
  if (task.done_minutes > 0) {
    parts.push(`${formatSpan(task.done_minutes)} done`);
  }
  if (task.planned_minutes > 0) {
    parts.push(`${formatSpan(task.planned_minutes)} planned`);
  }
  if (task.estimate_min !== null && task.estimate_min > 0) {
    parts.push(`est ${formatSpan(task.estimate_min)}`);
  }
  return parts.join(' · ');
}

const BUCKET_ORDER: Array<{ key: DueBucket; label: string }> = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'week', label: 'This week' },
  { key: 'later', label: 'Later' },
  { key: 'none', label: 'No date' },
];

export function groupTasks(tasks: Task[], today: string): TaskGroup[] {
  const buckets: Record<DueBucket, Task[]> = {
    overdue: [],
    today: [],
    tomorrow: [],
    week: [],
    later: [],
    none: [],
  };

  for (const task of tasks) {
    const bucket = dueBucket(task, today);
    buckets[bucket].push(task);
  }

  const groups: TaskGroup[] = [];
  for (const item of BUCKET_ORDER) {
    const list = buckets[item.key];
    if (list.length > 0) {
      groups.push({
        key: item.key,
        label: item.label,
        tasks: list,
      });
    }
  }

  return groups;
}
