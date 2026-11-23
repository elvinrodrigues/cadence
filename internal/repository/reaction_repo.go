package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/models"
)

// ErrNotReactable means the block isn't the owner's done or partial block.
var ErrNotReactable = errors.New("you can react only to your partner's done or partial blocks")

// ErrInvalidReaction means the emoji key is not one of the allowed reactions.
var ErrInvalidReaction = errors.New("invalid reaction")

type ReactionRepository struct {
	pool *pgxpool.Pool
}

func NewReactionRepository(pool *pgxpool.Pool) *ReactionRepository {
	return &ReactionRepository{pool: pool}
}

// Set records reactorID's reaction on ownerID's block (replacing an earlier one).
// It returns true when something changed (a new reaction or a different emoji).
func (r *ReactionRepository) Set(ctx context.Context, reactorID, ownerID, blockID int64, emoji string) (bool, error) {
	if _, ok := models.ReactionEmojis[emoji]; !ok {
		return false, ErrInvalidReaction
	}
	if reactorID == ownerID {
		return false, ErrNotReactable
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("failed to begin reaction: %w", err)
	}
	defer tx.Rollback(ctx)

	var id int64
	err = tx.QueryRow(ctx,
		`SELECT id FROM blocks WHERE id = $1 AND user_id = $2 AND status IN ('done', 'partial') FOR SHARE`,
		blockID, ownerID,
	).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, ErrNotReactable
	}
	if err != nil {
		return false, fmt.Errorf("failed to check block: %w", err)
	}

	var changed bool
	err = tx.QueryRow(ctx, `
		INSERT INTO block_reactions (block_id, user_id, emoji) VALUES ($1, $2, $3)
		ON CONFLICT (block_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = NOW()
		WHERE block_reactions.emoji <> EXCLUDED.emoji
		RETURNING true`,
		blockID, reactorID, emoji,
	).Scan(&changed)
	if errors.Is(err, pgx.ErrNoRows) {
		changed = false // same reaction again
	} else if err != nil {
		return false, fmt.Errorf("failed to save reaction: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("failed to commit reaction: %w", err)
	}
	return changed, nil
}

// Delete removes reactorID's own reaction from ownerID's block (no error if there was none).
func (r *ReactionRepository) Delete(ctx context.Context, reactorID, ownerID, blockID int64) error {
	_, err := r.pool.Exec(ctx, `
		DELETE FROM block_reactions br
		USING blocks b
		WHERE br.block_id = b.id AND br.block_id = $1 AND br.user_id = $2 AND b.user_id = $3`,
		blockID, reactorID, ownerID,
	)
	if err != nil {
		return fmt.Errorf("failed to delete reaction: %w", err)
	}
	return nil
}
