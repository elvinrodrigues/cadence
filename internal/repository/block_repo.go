package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/models"
)

type BlockRepository struct {
	pool *pgxpool.Pool
}

func NewBlockRepository(pool *pgxpool.Pool) *BlockRepository {
	return &BlockRepository{pool: pool}
}

// GetDebtCount returns the total number of unresolved past blocks (debt).
// Defined as: end_at in the past AND status = 'planned'.
func (r *BlockRepository) GetDebtCount(ctx context.Context, uid int64, asOf time.Time) (int, error) {
	query := `
		SELECT COUNT(*)
		FROM blocks
		WHERE status = $1 AND end_at < $2 AND user_id = $3
	`
	var count int
	err := r.pool.QueryRow(ctx, query, models.StatusPlanned, asOf.UTC(), uid).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("failed to count debt blocks: %w", err)
	}
	return count, nil
}

// GetDebtBlocks returns unresolved past blocks with category info.
func (r *BlockRepository) GetDebtBlocks(ctx context.Context, uid int64, asOf time.Time) ([]models.Block, error) {
	query := `
		SELECT b.id, b.title, b.category_id, c.name, c.color,
		       b.start_at, b.end_at, b.status, b.skip_reason, b.skip_note,
		       b.move_count, b.note, b.template_id, b.template_date::text, b.created_at, b.updated_at,
		       b.kind, c.type, c.private, b.task_id, tk.title, b.actual_start_at, b.actual_end_at,
		       COALESCE((SELECT json_agg(json_build_object('user_id', r.user_id, 'emoji', r.emoji, 'created_at', r.created_at) ORDER BY r.created_at)
		                 FROM block_reactions r WHERE r.block_id = b.id), '[]'::json)
		FROM blocks b
		LEFT JOIN categories c ON b.category_id = c.id
		LEFT JOIN tasks tk ON b.task_id = tk.id
		WHERE b.status = $1 AND b.end_at < $2 AND b.user_id = $3
		ORDER BY b.start_at ASC
	`
	rows, err := r.pool.Query(ctx, query, models.StatusPlanned, asOf.UTC(), uid)
	if err != nil {
		return nil, fmt.Errorf("failed to query debt blocks: %w", err)
	}
	defer rows.Close()

	return scanBlocks(rows)
}

// ListByRange retrieves blocks whose start_at falls between startUTC and endUTC.
func (r *BlockRepository) ListByRange(ctx context.Context, uid int64, startUTC, endUTC time.Time) ([]models.Block, error) {
	query := `
		SELECT b.id, b.title, b.category_id, c.name, c.color,
		       b.start_at, b.end_at, b.status, b.skip_reason, b.skip_note,
		       b.move_count, b.note, b.template_id, b.template_date::text, b.created_at, b.updated_at,
		       b.kind, c.type, c.private, b.task_id, tk.title, b.actual_start_at, b.actual_end_at,
		       COALESCE((SELECT json_agg(json_build_object('user_id', r.user_id, 'emoji', r.emoji, 'created_at', r.created_at) ORDER BY r.created_at)
		                 FROM block_reactions r WHERE r.block_id = b.id), '[]'::json)
		FROM blocks b
		LEFT JOIN categories c ON b.category_id = c.id
		LEFT JOIN tasks tk ON b.task_id = tk.id
		WHERE b.start_at >= $1 AND b.start_at < $2 AND b.user_id = $3
		ORDER BY b.start_at ASC
	`
	rows, err := r.pool.Query(ctx, query, startUTC.UTC(), endUTC.UTC(), uid)
	if err != nil {
		return nil, fmt.Errorf("failed to query blocks by range: %w", err)
	}
	defer rows.Close()

	return scanBlocks(rows)
}

// GetByID retrieves a single block by ID with category info.
func (r *BlockRepository) GetByID(ctx context.Context, uid, id int64) (*models.Block, error) {
	query := `
		SELECT b.id, b.title, b.category_id, c.name, c.color,
		       b.start_at, b.end_at, b.status, b.skip_reason, b.skip_note,
		       b.move_count, b.note, b.template_id, b.template_date::text, b.created_at, b.updated_at,
		       b.kind, c.type, c.private, b.task_id, tk.title, b.actual_start_at, b.actual_end_at,
		       COALESCE((SELECT json_agg(json_build_object('user_id', r.user_id, 'emoji', r.emoji, 'created_at', r.created_at) ORDER BY r.created_at)
		                 FROM block_reactions r WHERE r.block_id = b.id), '[]'::json)
		FROM blocks b
		LEFT JOIN categories c ON b.category_id = c.id
		LEFT JOIN tasks tk ON b.task_id = tk.id
		WHERE b.id = $1 AND b.user_id = $2
	`
	var b models.Block
	err := r.pool.QueryRow(ctx, query, id, uid).Scan(
		&b.ID, &b.Title, &b.CategoryID, &b.CategoryName, &b.CategoryColor,
		&b.StartAt, &b.EndAt, &b.Status, &b.SkipReason, &b.SkipNote,
		&b.MoveCount, &b.Note, &b.TemplateID, &b.TemplateDate, &b.CreatedAt, &b.UpdatedAt,
		&b.Kind, &b.CategoryType, &b.CategoryPrivate, &b.TaskID, &b.TaskTitle, &b.ActualStartAt, &b.ActualEndAt, &b.Reactions,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to get block: %w", err)
	}
	b.Warnings = b.CheckDurationWarnings()
	return &b, nil
}

// Create inserts a new block.
func (r *BlockRepository) Create(ctx context.Context, uid int64, b *models.Block) error {
	now := time.Now().UTC()
	if b.Kind == "" {
		b.Kind = models.KindPlanned
	}
	if err := checkOwnedRefs(ctx, r.pool, uid, b.CategoryID, b.TaskID); err != nil {
		return err
	}
	query := `
		INSERT INTO blocks (
			title, category_id, start_at, end_at, status,
			skip_reason, move_count, note, template_id, template_date, created_at, updated_at, kind, task_id, user_id
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12, $13, $14)
		RETURNING id, created_at, updated_at
	`
	err := r.pool.QueryRow(
		ctx, query,
		b.Title, b.CategoryID, b.StartAt.UTC(), b.EndAt.UTC(), b.Status,
		b.SkipReason, b.MoveCount, b.Note, b.TemplateID, b.TemplateDate, now, b.Kind, b.TaskID, uid,
	).Scan(&b.ID, &b.CreatedAt, &b.UpdatedAt)
	if err != nil {
		if isForeignKeyViolation(err) {
			return models.ErrTaskNotFound
		}
		return fmt.Errorf("failed to insert block: %w", err)
	}

	b.Warnings = b.CheckDurationWarnings()
	return nil
}

// Update modifies block details. The kind is immutable. For planned blocks start and end
// times are immutable here (rescheduling goes through Move so the move limit is enforced);
// logged blocks are records of past time, so their times can be corrected freely.
func (r *BlockRepository) Update(ctx context.Context, uid int64, b *models.Block) error {
	now := time.Now().UTC()

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin update transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	var curStart, curEnd time.Time
	var kind string
	err = tx.QueryRow(ctx, `SELECT start_at, end_at, kind FROM blocks WHERE id = $1 AND user_id = $2 FOR UPDATE`, b.ID, uid).Scan(&curStart, &curEnd, &kind)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("failed to load block for update: %w", err)
	}

	b.Kind = kind
	if kind == models.KindLogged {
		b.Status = models.StatusDone
		b.SkipReason = nil
		if err := b.CheckLoggedTiming(now); err != nil {
			return err
		}
	} else if !curStart.Equal(b.StartAt) || !curEnd.Equal(b.EndAt) {
		return models.ErrTimeChangeRequiresMove
	}
	if err := checkOwnedRefs(ctx, tx, uid, b.CategoryID, b.TaskID); err != nil {
		return err
	}

	query := `
		UPDATE blocks
		SET title = $1, category_id = $2, status = $3, skip_reason = $4, note = $5, updated_at = $6,
		    skip_note = CASE WHEN $11 THEN skip_note ELSE '' END,
		    start_at = $7, end_at = $8, task_id = $9
		WHERE id = $10 AND user_id = $12
		RETURNING updated_at
	`
	err = tx.QueryRow(
		ctx, query,
		b.Title, b.CategoryID, b.Status, b.SkipReason, b.Note, now, b.StartAt.UTC(), b.EndAt.UTC(), b.TaskID, b.ID,
		b.Status == models.StatusSkipped, uid,
	).Scan(&b.UpdatedAt)
	if err != nil {
		if isForeignKeyViolation(err) {
			return models.ErrTaskNotFound
		}
		return fmt.Errorf("failed to update block: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("failed to commit block update: %w", err)
	}
	b.Warnings = b.CheckDurationWarnings()
	return nil
}

// UpdateStatus sets the block's status, skip_reason and optional skip_note.
func (r *BlockRepository) UpdateStatus(ctx context.Context, uid, id int64, status string, skipReason *string, skipNote string) (*models.Block, error) {
	if !models.ValidStatuses[status] {
		return nil, fmt.Errorf("%w: %s", models.ErrInvalidStatus, status)
	}
	if status == models.StatusSkipped {
		if skipReason == nil || !models.ValidSkipReasons[*skipReason] {
			return nil, errors.New("a valid skip_reason is required when marking a block as skipped")
		}
	} else {
		skipReason = nil
		skipNote = ""
	}

	now := time.Now().UTC()
	query := `
		UPDATE blocks
		SET status = $1, skip_reason = $2, skip_note = $3, updated_at = $4
		WHERE id = $5 AND kind = 'planned' AND user_id = $6
		RETURNING id
	`
	var updatedID int64
	err := r.pool.QueryRow(ctx, query, status, skipReason, skipNote, now, id, uid).Scan(&updatedID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, r.notFoundOrLogged(ctx, uid, id)
		}
		return nil, fmt.Errorf("failed to update status: %w", err)
	}

	return r.GetByID(ctx, uid, id)
}

// moveBlockSQL moves one own, planned, non-running block. Moves within 24h of the
// block's current start increment move_count.
const moveBlockSQL = `
	UPDATE blocks
	SET start_at = $1,
	    end_at = $2,
	    move_count = CASE
	        WHEN $3 >= (start_at - INTERVAL '24 hours') THEN move_count + 1
	        ELSE move_count
	    END,
	    status = $4,
	    skip_reason = NULL,
	    skip_note = '',
	    updated_at = $3
	WHERE id = $5 AND user_id = $6 AND kind = 'planned' AND NOT (actual_start_at IS NOT NULL AND actual_end_at IS NULL)
	RETURNING id
`

// Move atomically moves a block to a new time slot.
// Moves within 24 hours of start_at (or past start) increment move_count; there is no maximum.
// Earlier rescheduling (more than 24h prior) is free and does not increment move_count.
func (r *BlockRepository) Move(ctx context.Context, uid, id int64, newStart, newEnd time.Time) (*models.Block, error) {
	if !newEnd.After(newStart) {
		return nil, errors.New("end_at must be strictly after start_at")
	}

	now := time.Now().UTC()
	var updatedID int64
	err := r.pool.QueryRow(
		ctx, moveBlockSQL,
		newStart.UTC(), newEnd.UTC(), now, models.StatusPlanned, id, uid,
	).Scan(&updatedID)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// Check if block exists to distinguish between not found and move limit exceeded
			var kind string
			var running bool
			checkErr := r.pool.QueryRow(ctx,
				"SELECT kind, (actual_start_at IS NOT NULL AND actual_end_at IS NULL) FROM blocks WHERE id = $1 AND user_id = $2", id, uid,
			).Scan(&kind, &running)
			if checkErr != nil {
				if errors.Is(checkErr, pgx.ErrNoRows) {
					return nil, ErrNotFound
				}
				return nil, fmt.Errorf("failed checking block existence: %w", checkErr)
			}
			if kind == models.KindLogged {
				return nil, models.ErrLoggedBlock
			}
			if running {
				return nil, models.ErrBlockRunning
			}
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to move block: %w", err)
	}

	return r.GetByID(ctx, uid, id)
}

// DeleteGraceWindow is how long after creating a block by hand it can still be deleted
// regardless of its start time, so mistakes can be removed.
const DeleteGraceWindow = 15 * time.Minute

// Delete removes a block by ID and inserts a tombstone in template_skips in ONE atomic transaction.
// A block whose start_at is within 24h from now or already in the past cannot be hard-deleted,
// unless it was created by hand within DeleteGraceWindow.
func (r *BlockRepository) Delete(ctx context.Context, uid, id int64) error {
	now := time.Now().UTC()

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin delete transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	var startAt, createdAt time.Time
	var templateID *int64
	var templateDate *string

	queryCheck := `
		SELECT start_at, created_at, template_id, template_date::text, kind
		FROM blocks
		WHERE id = $1 AND user_id = $2
		FOR UPDATE
	`
	var kind string
	err = tx.QueryRow(ctx, queryCheck, id, uid).Scan(&startAt, &createdAt, &templateID, &templateDate, &kind)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("failed to check block for deletion: %w", err)
	}

	// 24-hour boundary rule:
	// A block whose start_at is within 24h from now or already in the past cannot be hard-deleted.
	// Logged blocks are records, not plans, so they can always be removed.
	// Blocks created by hand moments ago are treated as mistakes and can be removed too;
	// template blocks are created automatically, so they get no grace window.
	cutoff := now.Add(24 * time.Hour)
	justCreated := templateID == nil && now.Sub(createdAt) <= DeleteGraceWindow
	if kind == models.KindPlanned && !startAt.After(cutoff) && !justCreated {
		return models.ErrCannotDeleteNearOrPastBlock
	}

	query := `DELETE FROM blocks WHERE id = $1 AND user_id = $2`
	if _, err := tx.Exec(ctx, query, id, uid); err != nil {
		return fmt.Errorf("failed to delete block: %w", err)
	}

	if templateID != nil && templateDate != nil {
		skipQuery := `
			INSERT INTO template_skips (template_id, template_date, created_at)
			VALUES ($1, $2, $3)
			ON CONFLICT (template_id, template_date) DO NOTHING
		`
		if _, err := tx.Exec(ctx, skipQuery, *templateID, *templateDate, now); err != nil {
			return fmt.Errorf("failed to insert template tombstone: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("failed to commit delete transaction: %w", err)
	}

	return nil
}

// Start records that work on a planned block began now. Any other running block is stopped first,
// so at most one block runs at a time. Starting an already started block keeps its first start time.
func (r *BlockRepository) Start(ctx context.Context, uid, id int64, now time.Time) (*models.Block, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to begin start transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	var kind string
	var started, stopped bool
	err = tx.QueryRow(ctx, `
		SELECT kind, actual_start_at IS NOT NULL, actual_end_at IS NOT NULL
		FROM blocks WHERE id = $1 AND user_id = $2 FOR UPDATE`, id, uid).Scan(&kind, &started, &stopped)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to load block: %w", err)
	}
	if kind != models.KindPlanned {
		return nil, models.ErrLoggedBlock
	}

	now = now.UTC()
	if _, err := tx.Exec(ctx, `
		UPDATE blocks
		SET actual_end_at = GREATEST($1::timestamptz, actual_start_at + INTERVAL '1 second'), updated_at = $1
		WHERE actual_start_at IS NOT NULL AND actual_end_at IS NULL AND id <> $2 AND user_id = $3`, now, id, uid); err != nil {
		return nil, fmt.Errorf("failed to stop running block: %w", err)
	}
	// Resume: a stopped block that is started again keeps its first start and runs until the next stop.
	if _, err := tx.Exec(ctx, `
		UPDATE blocks
		SET actual_start_at = COALESCE(actual_start_at, $1), actual_end_at = NULL, updated_at = $1
		WHERE id = $2 AND user_id = $3`, now, id, uid); err != nil {
		return nil, fmt.Errorf("failed to start block: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("failed to commit start: %w", err)
	}
	return r.GetByID(ctx, uid, id)
}

// Stop records that work on a running block ended now.
func (r *BlockRepository) Stop(ctx context.Context, uid, id int64, now time.Time) (*models.Block, error) {
	tag, err := r.pool.Exec(ctx, `
		UPDATE blocks
		SET actual_end_at = GREATEST($1::timestamptz, actual_start_at + INTERVAL '1 second'), updated_at = $1
		WHERE id = $2 AND user_id = $3 AND actual_start_at IS NOT NULL AND actual_end_at IS NULL`, now.UTC(), id, uid)
	if err != nil {
		return nil, fmt.Errorf("failed to stop block: %w", err)
	}
	if tag.RowsAffected() == 0 {
		b, err := r.GetByID(ctx, uid, id)
		if err != nil {
			return nil, err
		}
		if b.ActualStartAt == nil {
			return nil, models.ErrNotStarted
		}
		return b, nil // already stopped: idempotent
	}
	return r.GetByID(ctx, uid, id)
}

// SetActual corrects the recorded actual times (both nil clears them).
func (r *BlockRepository) SetActual(ctx context.Context, uid, id int64, start, end *time.Time, now time.Time) (*models.Block, error) {
	if end != nil && start == nil {
		return nil, models.ErrInvalidActualTimes
	}
	limit := now.UTC().Add(models.LoggedFutureTolerance)
	if (start != nil && start.After(limit)) || (end != nil && (end.After(limit) || !end.After(*start))) {
		return nil, models.ErrInvalidActualTimes
	}
	var startArg, endArg any
	if start != nil {
		startArg = start.UTC()
	}
	if end != nil {
		endArg = end.UTC()
	}
	tag, err := r.pool.Exec(ctx, `
		UPDATE blocks SET actual_start_at = $1, actual_end_at = $2, updated_at = $3
		WHERE id = $4 AND kind = 'planned' AND user_id = $5`, startArg, endArg, now.UTC(), id, uid)
	if err != nil {
		if isUniqueViolation(err) {
			return nil, models.ErrAnotherRunning
		}
		return nil, fmt.Errorf("failed to set actual times: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, r.notFoundOrLogged(ctx, uid, id)
	}
	return r.GetByID(ctx, uid, id)
}

// Running returns the block currently being worked on, or nil.
func (r *BlockRepository) Running(ctx context.Context, uid int64) (*models.Block, error) {
	var id int64
	err := r.pool.QueryRow(ctx, `SELECT id FROM blocks WHERE actual_start_at IS NOT NULL AND actual_end_at IS NULL AND user_id = $1`, uid).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("failed to find running block: %w", err)
	}
	return r.GetByID(ctx, uid, id)
}

// notFoundOrLogged distinguishes a missing block from a logged one after a planned-only update matched no row.
func (r *BlockRepository) notFoundOrLogged(ctx context.Context, uid, id int64) error {
	var kind string
	err := r.pool.QueryRow(ctx, "SELECT kind FROM blocks WHERE id = $1 AND user_id = $2", id, uid).Scan(&kind)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("failed checking block: %w", err)
	}
	return models.ErrLoggedBlock
}

func scanBlocks(rows pgx.Rows) ([]models.Block, error) {
	var blocks []models.Block
	for rows.Next() {
		var b models.Block
		err := rows.Scan(
			&b.ID, &b.Title, &b.CategoryID, &b.CategoryName, &b.CategoryColor,
			&b.StartAt, &b.EndAt, &b.Status, &b.SkipReason, &b.SkipNote,
			&b.MoveCount, &b.Note, &b.TemplateID, &b.TemplateDate, &b.CreatedAt, &b.UpdatedAt,
			&b.Kind, &b.CategoryType, &b.CategoryPrivate, &b.TaskID, &b.TaskTitle, &b.ActualStartAt, &b.ActualEndAt, &b.Reactions,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan block row: %w", err)
		}
		b.Warnings = b.CheckDurationWarnings()
		blocks = append(blocks, b)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("row error reading blocks: %w", err)
	}
	if blocks == nil {
		blocks = []models.Block{}
	}
	return blocks, nil
}
