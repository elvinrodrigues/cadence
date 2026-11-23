'use client';

import React, { useEffect, useState } from 'react';
import { Block, Reaction, ReactionKey } from '@/lib/types';
import { api, ApiError } from '@/lib/api';
import { REACTIONS, canReactTo, reactionEmoji } from '@/lib/reactions';
import { useView } from '@/components/providers/ViewProvider';
import { useToast } from '@/components/providers/ToastProvider';

/** Compact display of the reactions on a block, e.g. "🔥" (shown in both views). */
export function ReactionBadges({ reactions }: { reactions?: Reaction[] | null }) {
  if (!reactions || reactions.length === 0) return null;
  return (
    <span className="reaction-badges" aria-label={`Reactions: ${reactions.map((r) => reactionEmoji(r.emoji)).join(' ')}`}>
      {reactions.map((r) => (
        <span key={`${r.user_id}-${r.emoji}`} aria-hidden="true">
          {reactionEmoji(r.emoji)}
        </span>
      ))}
    </span>
  );
}

/**
 * Emoji picker on the partner's finished blocks (partner view only). Tapping your current
 * reaction removes it. Updates locally, so the card doesn't need a reload.
 */
export function ReactionPicker({ block, onChange }: { block: Block; onChange?: (b: Block) => void }) {
  const { me, isPartnerView } = useView();
  const { showToast } = useToast();
  const mine = (block.reactions ?? []).find((r) => r.user_id === me?.id)?.emoji ?? null;
  const [current, setCurrent] = useState<ReactionKey | null>(mine);
  const [busy, setBusy] = useState(false);

  useEffect(() => setCurrent(mine), [mine]);

  if (!isPartnerView || !me || !canReactTo(block)) return null;

  const choose = async (e: React.MouseEvent, key: ReactionKey) => {
    e.stopPropagation();
    if (busy) return;
    const previous = current;
    const next = previous === key ? null : key;
    setCurrent(next);
    setBusy(true);
    try {
      const updated = next ? await api.setReaction(block.id, next) : await api.removeReaction(block.id);
      onChange?.(updated);
    } catch (err) {
      setCurrent(previous);
      if (err instanceof ApiError && err.status === 401) return;
      showToast(err instanceof Error ? err.message : 'Failed to react', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="reaction-picker" role="group" aria-label="React" onClick={(e) => e.stopPropagation()}>
      {REACTIONS.map((r) => (
        <button
          key={r.key}
          type="button"
          className={`reaction-btn ${current === r.key ? 'active' : ''}`}
          aria-pressed={current === r.key}
          aria-label={r.label}
          title={r.label}
          disabled={busy}
          onClick={(e) => choose(e, r.key)}
        >
          {r.emoji}
        </button>
      ))}
    </div>
  );
}
