import { describe, it, expect } from 'vitest';
import { Block } from './types';
import { canReactTo, reactionBy, reactionEmoji } from './reactions';

const base = { id: 1, status: 'done', reactions: [{ user_id: 2, emoji: 'fire', created_at: '' }] } as unknown as Block;

describe('reactions', () => {
  it('maps keys to emoji', () => {
    expect(reactionEmoji('fire')).toBe('🔥');
    expect(reactionEmoji('nope')).toBe('');
  });
  it('allows reactions only on done or partial blocks', () => {
    expect(canReactTo(base)).toBe(true);
    expect(canReactTo({ ...base, status: 'partial' })).toBe(true);
    expect(canReactTo({ ...base, status: 'planned' })).toBe(false);
    expect(canReactTo({ ...base, status: 'skipped' })).toBe(false);
  });
  it('finds a user’s own reaction', () => {
    expect(reactionBy(base, 2)?.emoji).toBe('fire');
    expect(reactionBy(base, 3)).toBeNull();
    expect(reactionBy({ ...base, reactions: null }, 2)).toBeNull();
    expect(reactionBy(base, null)).toBeNull();
  });
});
