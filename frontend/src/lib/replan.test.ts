import { describe, it, expect } from 'vitest';
import { Block, CategoryType } from './types';
import {
  dayEndMs,
  isBehind,
  makeItFit,
  planReplan,
  replanCandidates,
  replanRequest,
} from './replan';

// 2026-11-24 in IST; 10:00 IST = 04:30Z.
const at = (hhmm: string, date = '2026-11-24') => {
  const [h, m] = hhmm.split(':').map(Number);
  const ms = Date.parse(`${date}T00:00:00Z`) + ((h * 60 + m) - 330) * 60000;
  return new Date(ms).toISOString();
};

let nextId = 1;
function block(start: string, end: string, extra: Partial<Block> = {}): Block {
  return {
    id: nextId++,
    title: 'B',
    category_id: 1,
    start_at: at(start),
    end_at: at(end),
    status: 'planned',
    kind: 'planned',
    category_type: 'focus' as CategoryType,
    skip_reason: null,
    move_count: 0,
    note: '',
    created_at: at('06:00'),
    updated_at: at('06:00'),
    ...extra,
  };
}

const END = dayEndMs('2026-11-24', '23:30');

describe('dayEndMs', () => {
  it('uses bedtime on the same day, or the next day after midnight', () => {
    expect(new Date(END).toISOString()).toBe(at('23:30'));
    expect(new Date(dayEndMs('2026-11-24', '00:30')).toISOString()).toBe(at('00:30', '2026-11-25'));
    expect(new Date(dayEndMs('2026-11-24', 'bad')).toISOString()).toBe(at('23:30'));
  });
});

describe('replanCandidates / isBehind', () => {
  it('ignores done, logged and running blocks', () => {
    const blocks = [
      block('09:00', '10:00', { status: 'done' }),
      block('10:00', '11:00', { kind: 'logged', status: 'done' }),
      block('11:00', '12:00', { actual_start_at: at('11:00') }),
      block('13:00', '14:00'),
    ];
    expect(replanCandidates(blocks).map((b) => b.start_at)).toEqual([at('13:00')]);
  });

  it('is behind when a planned block started unresolved more than 5 min ago', () => {
    const blocks = [block('10:00', '11:00')];
    expect(isBehind(blocks, Date.parse(at('10:04')))).toBe(false);
    expect(isBehind(blocks, Date.parse(at('10:06')))).toBe(true);
  });

  it('is behind when the running block overran', () => {
    const blocks = [block('10:00', '11:00', { actual_start_at: at('10:00') })];
    expect(isBehind(blocks, Date.parse(at('11:03')))).toBe(false);
    expect(isBehind(blocks, Date.parse(at('11:10')))).toBe(true);
  });
});

describe('planReplan', () => {
  it('shifts missed and following blocks from now, keeping length and order', () => {
    const a = block('09:00', '10:00');
    const b = block('10:00', '11:30');
    const c = block('15:00', '16:00');
    const plan = planReplan([a, b, c], Date.parse(at('10:12')), END);
    expect(plan.items.map((i) => [i.startAt, i.endAt])).toEqual([
      [at('10:15'), at('11:15')],
      [at('11:15'), at('12:45')],
      [at('15:00'), at('16:00')], // already later than the cursor: unchanged
    ]);
    expect(plan.items.map((i) => i.changed)).toEqual([true, true, false]);
    expect(plan.overflow).toBe(0);
  });

  it('keeps a block that started within the 5-minute grace on time', () => {
    const current = block('10:00', '11:00');
    const next = block('11:00', '12:00');
    const missed = block('09:00', '09:30');
    const plan = planReplan([missed, current, next], Date.parse(at('10:03')), END);
    // The missed block takes 10:05–10:35, so the current block still has to move after it.
    expect(plan.items.map((i) => i.startAt)).toEqual([at('10:05'), at('10:35'), at('11:35')]);
    const alone = planReplan([current, next], Date.parse(at('10:03')), END);
    expect(alone.items.map((i) => i.changed)).toEqual([false, false]);
  });

  it('starts after a running block that is still within its slot', () => {
    const running = block('10:00', '11:00', { actual_start_at: at('10:00') });
    const next = block('10:30', '11:30');
    const plan = planReplan([running, next], Date.parse(at('10:40')), END);
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].startAt).toBe(at('11:00'));
  });

  it('keeps pinned blocks and jumps shifted blocks past them', () => {
    const a = block('09:00', '10:00');
    const lecture = block('11:00', '12:00');
    const b = block('12:00', '13:00');
    const plan = planReplan([a, lecture, b], Date.parse(at('10:30')), END, { [lecture.id]: 'pin' });
    expect(plan.items.map((i) => i.startAt)).toEqual([at('12:00'), at('11:00'), at('13:00')]);
    // a (10:30–11:30) would overlap the lecture, so it goes after it; b follows a.
    expect(plan.items[1].changed).toBe(false);
  });

  it('sends blocks that end after bedtime to tomorrow at the same time', () => {
    const a = block('21:00', '22:30');
    const b = block('22:30', '23:30');
    const plan = planReplan([a, b], Date.parse(at('22:00')), END);
    expect(plan.items[0].startAt).toBe(at('22:00'));
    expect(plan.items[1].fits).toBe(false);
    expect(plan.items[1].startAt).toBe(at('22:30', '2026-11-25'));
    expect(plan.overflow).toBe(1);
  });

  it('drop and tomorrow choices free their time for later blocks', () => {
    const a = block('09:00', '10:00');
    const b = block('10:00', '11:00');
    const c = block('11:00', '12:00');
    const plan = planReplan([a, b, c], Date.parse(at('10:00')), END, { [a.id]: 'drop', [b.id]: 'tomorrow' });
    expect(plan.items[0].startAt).toBeNull();
    expect(plan.items[1].startAt).toBe(at('10:00', '2026-11-25'));
    expect(plan.items[2].changed).toBe(false);
  });
});

describe('makeItFit', () => {
  it('drops the lowest-priority blocks first until the rest fits', () => {
    const study = block('20:00', '21:30');
    const games = block('21:30', '22:30', { category_type: 'leisure' });
    const meal = block('22:30', '23:00', { category_type: 'essential' });
    const now = Date.parse(at('21:00'));
    const choices = makeItFit([study, games, meal], now, END);
    expect(choices).toEqual({ [games.id]: 'drop' });
    expect(planReplan([study, games, meal], now, END, choices).overflow).toBe(0);
  });

  it('never drops pinned blocks', () => {
    const a = block('22:00', '23:20');
    const pinned = block('23:20', '23:30', { category_type: 'waste' });
    const choices = makeItFit([a, pinned], Date.parse(at('22:30')), END, { [pinned.id]: 'pin' });
    expect(choices[pinned.id]).toBe('pin');
    expect(choices[a.id]).toBe('drop');
  });
});

describe('replanRequest', () => {
  it('moves only changed blocks and drops with a reason and note', () => {
    const a = block('09:00', '10:00');
    const b = block('15:00', '16:00');
    const c = block('16:00', '17:00');
    const plan = planReplan([a, b, c], Date.parse(at('10:00')), END, { [c.id]: 'drop' });
    expect(replanRequest(plan)).toEqual({
      moves: [{ id: a.id, start_at: at('10:00'), end_at: at('11:00') }],
      drops: [{ id: c.id, reason: 'priorities_changed', note: 'Dropped in re-plan' }],
    });
  });
});
