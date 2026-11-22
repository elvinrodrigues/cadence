import { describe, expect, it } from 'vitest';
import { canDeleteBlock } from './blocks';

const now = Date.parse('2026-11-22T12:00:00Z');
const iso = (offsetMin: number) => new Date(now + offsetMin * 60_000).toISOString();
const old = iso(-60);

describe('canDeleteBlock', () => {
  it('always allows logged blocks', () => {
    expect(canDeleteBlock({ kind: 'logged', start_at: iso(-120), created_at: old }, now)).toBe(true);
  });

  it('allows planned blocks more than 24h away', () => {
    expect(canDeleteBlock({ kind: 'planned', start_at: iso(24 * 60 + 1), created_at: old }, now)).toBe(true);
  });

  it('protects near or past planned blocks once the grace window passed', () => {
    expect(canDeleteBlock({ kind: 'planned', start_at: iso(60), created_at: old }, now)).toBe(false);
    expect(canDeleteBlock({ kind: 'planned', start_at: iso(-60), created_at: old }, now)).toBe(false);
  });

  it('allows a just-created block within 15 minutes', () => {
    expect(canDeleteBlock({ kind: 'planned', start_at: iso(-60), created_at: iso(-14) }, now)).toBe(true);
    expect(canDeleteBlock({ kind: 'planned', start_at: iso(-60), created_at: iso(-16) }, now)).toBe(false);
  });

  it('gives template blocks no grace window', () => {
    expect(
      canDeleteBlock({ kind: 'planned', start_at: iso(60), created_at: iso(-1), template_id: 3 }, now)
    ).toBe(false);
  });
});
