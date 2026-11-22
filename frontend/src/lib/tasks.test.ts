import { describe, it, expect } from 'vitest';
import {
  dueBucket,
  dueLabel,
  taskProgressLabel,
  groupTasks,
} from './tasks';
import { Task } from './types';

describe('tasks helpers', () => {
  const today = '2026-11-20'; // Friday

  describe('dueBucket boundaries', () => {
    it('handles yesterday (-1)', () => {
      expect(dueBucket({ due_date: '2026-11-19' }, today)).toBe('overdue');
    });

    it('handles several days overdue (-5)', () => {
      expect(dueBucket({ due_date: '2026-11-15' }, today)).toBe('overdue');
    });

    it('handles today (0)', () => {
      expect(dueBucket({ due_date: '2026-11-20' }, today)).toBe('today');
    });

    it('handles tomorrow (+1)', () => {
      expect(dueBucket({ due_date: '2026-11-21' }, today)).toBe('tomorrow');
    });

    it('handles +2 to +6 days (within week)', () => {
      expect(dueBucket({ due_date: '2026-11-22' }, today)).toBe('week'); // +2
      expect(dueBucket({ due_date: '2026-11-26' }, today)).toBe('week'); // +6
    });

    it('handles boundary at +6 vs +7', () => {
      expect(dueBucket({ due_date: '2026-11-26' }, today)).toBe('week'); // +6
      expect(dueBucket({ due_date: '2026-11-27' }, today)).toBe('later'); // +7
    });

    it('handles far future (+30)', () => {
      expect(dueBucket({ due_date: '2026-12-20' }, today)).toBe('later');
    });

    it('handles none (null or empty)', () => {
      expect(dueBucket({ due_date: null }, today)).toBe('none');
      expect(dueBucket({ due_date: '' }, today)).toBe('none');
      expect(dueBucket({ due_date: '   ' }, today)).toBe('none');
    });
  });

  describe('dueLabel', () => {
    it('returns empty string for null or empty due date', () => {
      expect(dueLabel(null, today)).toBe('');
      expect(dueLabel('', today)).toBe('');
      expect(dueLabel(undefined, today)).toBe('');
    });

    it('formats overdue tasks', () => {
      expect(dueLabel('2026-11-19', today)).toBe('Yesterday');
      expect(dueLabel('2026-11-17', today)).toBe('3 days late');
      expect(dueLabel('2026-11-10', today)).toBe('10 days late');
    });

    it('formats today and tomorrow', () => {
      expect(dueLabel('2026-11-20', today)).toBe('Today');
      expect(dueLabel('2026-11-21', today)).toBe('Tomorrow');
    });

    it('formats weekday within 6 days', () => {
      // 2026-11-20 is Friday
      // 2026-11-22 is Sunday (+2)
      expect(dueLabel('2026-11-22', today)).toBe('Sun');
      // 2026-11-26 is Thursday (+6)
      expect(dueLabel('2026-11-26', today)).toBe('Thu');
    });

    it('formats as "day month" for 7 or more days out', () => {
      // 2026-11-27 (+7) -> "27 Nov"
      expect(dueLabel('2026-11-27', today)).toBe('27 Nov');
      // 2026-12-03 (+13) -> "3 Dec"
      expect(dueLabel('2026-12-03', today)).toBe('3 Dec');
    });
  });

  describe('taskProgressLabel', () => {
    it('returns empty string when no progress and no estimate', () => {
      expect(
        taskProgressLabel({
          done_minutes: 0,
          planned_minutes: 0,
          estimate_min: null,
        })
      ).toBe('');
    });

    it('formats done only', () => {
      expect(
        taskProgressLabel({
          done_minutes: 60,
          planned_minutes: 0,
          estimate_min: null,
        })
      ).toBe('1h done');
    });

    it('formats planned only', () => {
      expect(
        taskProgressLabel({
          done_minutes: 0,
          planned_minutes: 120,
          estimate_min: null,
        })
      ).toBe('2h planned');
    });

    it('formats estimate only', () => {
      expect(
        taskProgressLabel({
          done_minutes: 0,
          planned_minutes: 0,
          estimate_min: 240,
        })
      ).toBe('est 4h');
    });

    it('formats full combination with formatSpan', () => {
      expect(
        taskProgressLabel({
          done_minutes: 60,
          planned_minutes: 120,
          estimate_min: 240,
        })
      ).toBe('1h done · 2h planned · est 4h');

      expect(
        taskProgressLabel({
          done_minutes: 30,
          planned_minutes: 90,
          estimate_min: 150,
        })
      ).toBe('30m done · 1h 30m planned · est 2h 30m');
    });

    it('omits parts with 0 minutes', () => {
      expect(
        taskProgressLabel({
          done_minutes: 45,
          planned_minutes: 0,
          estimate_min: 60,
        })
      ).toBe('45m done · est 1h');
    });
  });

  describe('groupTasks', () => {
    const makeTask = (id: number, title: string, due_date: string | null): Task => ({
      id,
      title,
      notes: '',
      category_id: null,
      status: 'open',
      priority: 2,
      due_date,
      estimate_min: null,
      focus_date: null,
      created_at: '2026-11-20T00:00:00Z',
      updated_at: '2026-11-20T00:00:00Z',
      block_count: 0,
      planned_minutes: 0,
      done_minutes: 0,
    });

    it('groups tasks in correct order and omits empty sections', () => {
      const tasks: Task[] = [
        makeTask(1, 'Overdue task', '2026-11-18'),
        makeTask(2, 'Today task', '2026-11-20'),
        makeTask(3, 'Tomorrow task', '2026-11-21'),
        makeTask(4, 'This week task', '2026-11-24'),
        makeTask(5, 'Later task', '2026-12-03'),
        makeTask(6, 'No date task', null),
      ];

      const groups = groupTasks(tasks, today);
      expect(groups.map((g) => g.key)).toEqual([
        'overdue',
        'today',
        'tomorrow',
        'week',
        'later',
        'none',
      ]);
      expect(groups.map((g) => g.label)).toEqual([
        'Overdue',
        'Today',
        'Tomorrow',
        'This week',
        'Later',
        'No date',
      ]);
      expect(groups[0].tasks.map((t) => t.id)).toEqual([1]);
      expect(groups[1].tasks.map((t) => t.id)).toEqual([2]);
      expect(groups[2].tasks.map((t) => t.id)).toEqual([3]);
      expect(groups[3].tasks.map((t) => t.id)).toEqual([4]);
      expect(groups[4].tasks.map((t) => t.id)).toEqual([5]);
      expect(groups[5].tasks.map((t) => t.id)).toEqual([6]);
    });

    it('omits sections with zero tasks', () => {
      const tasks: Task[] = [
        makeTask(1, 'Today task', '2026-11-20'),
        makeTask(2, 'Undated task', null),
      ];

      const groups = groupTasks(tasks, today);
      expect(groups.map((g) => g.key)).toEqual(['today', 'none']);
      expect(groups.map((g) => g.label)).toEqual(['Today', 'No date']);
    });

    it('returns empty array when given empty tasks list', () => {
      expect(groupTasks([], today)).toEqual([]);
    });
  });
});
