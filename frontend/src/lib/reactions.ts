import { Block, Reaction, ReactionKey } from './types';

export const REACTIONS: Array<{ key: ReactionKey; emoji: string; label: string }> = [
  { key: 'clap', emoji: '👏', label: 'Clap' },
  { key: 'fire', emoji: '🔥', label: 'Fire' },
  { key: 'muscle', emoji: '💪', label: 'Strong' },
  { key: 'heart', emoji: '❤️', label: 'Love' },
];

export function reactionEmoji(key: string): string {
  return REACTIONS.find((r) => r.key === key)?.emoji ?? '';
}

/** Only finished work can be reacted to (logged blocks are always done). */
export function canReactTo(block: Block): boolean {
  return block.status === 'done' || block.status === 'partial';
}

/** The given user's reaction on a block, if any. */
export function reactionBy(block: Block, userId: number | null | undefined): Reaction | null {
  if (userId == null) return null;
  return (block.reactions ?? []).find((r) => r.user_id === userId) ?? null;
}
