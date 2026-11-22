import { Block } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
// Mirrors the server's DeleteGraceWindow: a block created by hand moments ago can be deleted.
export const DELETE_GRACE_MS = 15 * 60 * 1000;

type DeletableBlock = Pick<Block, 'kind' | 'start_at' | 'created_at'> & {
  template_id?: number | null;
};

// Whether the server will allow deleting this block right now.
export function canDeleteBlock(block: DeletableBlock, now: number): boolean {
  if (block.kind === 'logged') return true;
  if (Date.parse(block.start_at) > now + DAY_MS) return true;
  return !block.template_id && now - Date.parse(block.created_at) <= DELETE_GRACE_MS;
}
