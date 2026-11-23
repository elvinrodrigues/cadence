package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"cadence/internal/models"
)

// ReplanMove shifts one block to a new slot as part of a re-plan.
type ReplanMove struct {
	ID      int64     `json:"id"`
	StartAt time.Time `json:"start_at"`
	EndAt   time.Time `json:"end_at"`
}

// ReplanDrop marks one block skipped as part of a re-plan.
type ReplanDrop struct {
	ID     int64  `json:"id"`
	Reason string `json:"reason"`
	Note   string `json:"note"`
}

// MaxReplanItems bounds one re-plan request (a day never has this many blocks).
const MaxReplanItems = 60

// ErrReplanConflict means a block in the re-plan is not one of the user's open planned blocks
// (already resolved, running, logged, or not theirs). Nothing was changed.
type ErrReplanConflict struct{ BlockID int64 }

func (e *ErrReplanConflict) Error() string {
	return fmt.Sprintf("block %d can no longer be re-planned; refresh and try again", e.BlockID)
}

// ValidateReplan checks a re-plan request before touching the database.
func ValidateReplan(moves []ReplanMove, drops []ReplanDrop) error {
	if len(moves)+len(drops) == 0 {
		return errors.New("nothing to re-plan")
	}
	if len(moves)+len(drops) > MaxReplanItems {
		return fmt.Errorf("too many blocks in one re-plan (max %d)", MaxReplanItems)
	}
	seen := make(map[int64]bool, len(moves)+len(drops))
	for _, m := range moves {
		if seen[m.ID] {
			return fmt.Errorf("block %d appears twice", m.ID)
		}
		seen[m.ID] = true
		if !m.EndAt.After(m.StartAt) {
			return fmt.Errorf("block %d: end_at must be after start_at", m.ID)
		}
	}
	for _, d := range drops {
		if seen[d.ID] {
			return fmt.Errorf("block %d appears twice", d.ID)
		}
		seen[d.ID] = true
		if !models.ValidSkipReasons[d.Reason] {
			return fmt.Errorf("block %d: invalid skip reason", d.ID)
		}
		if len([]rune(d.Note)) > models.MaxSkipNoteLength {
			return fmt.Errorf("block %d: note is too long", d.ID)
		}
	}
	return nil
}

// Replan applies all moves and drops in one transaction: either every block changes or none.
// Only the user's own open (planned, not running) planned-kind blocks can be changed.
// Each move counts like a manual move (move_count rules are the same).
func (r *BlockRepository) Replan(ctx context.Context, uid int64, moves []ReplanMove, drops []ReplanDrop, now time.Time) error {
	if err := ValidateReplan(moves, drops); err != nil {
		return err
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin re-plan: %w", err)
	}
	defer tx.Rollback(ctx)

	for _, m := range moves {
		var id int64
		// Re-plan only touches unresolved blocks; a block finished meanwhile must not be reopened.
		err := tx.QueryRow(ctx,
			`SELECT id FROM blocks WHERE id = $1 AND user_id = $2 AND status = 'planned' FOR UPDATE`, m.ID, uid,
		).Scan(&id)
		if err == nil {
			err = tx.QueryRow(ctx, moveBlockSQL,
				m.StartAt.UTC(), m.EndAt.UTC(), now.UTC(), models.StatusPlanned, m.ID, uid,
			).Scan(&id)
		}
		if errors.Is(err, pgx.ErrNoRows) {
			return &ErrReplanConflict{BlockID: m.ID}
		}
		if err != nil {
			return fmt.Errorf("failed to move block %d: %w", m.ID, err)
		}
	}
	for _, d := range drops {
		var id int64
		err := tx.QueryRow(ctx, `
			UPDATE blocks
			SET status = $1, skip_reason = $2, skip_note = $3, updated_at = $4
			WHERE id = $5 AND user_id = $6 AND kind = 'planned' AND status = 'planned'
			  AND NOT (actual_start_at IS NOT NULL AND actual_end_at IS NULL)
			RETURNING id`,
			models.StatusSkipped, d.Reason, d.Note, now.UTC(), d.ID, uid,
		).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return &ErrReplanConflict{BlockID: d.ID}
		}
		if err != nil {
			return fmt.Errorf("failed to drop block %d: %w", d.ID, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("failed to commit re-plan: %w", err)
	}
	return nil
}
