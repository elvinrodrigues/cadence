package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/models"
	"cadence/internal/timezone"
)

type ReviewRepository struct {
	pool *pgxpool.Pool
}

func NewReviewRepository(pool *pgxpool.Pool) *ReviewRepository {
	return &ReviewRepository{pool: pool}
}

// CloseDay records or re-submits a daily review.
// It counts remaining planned blocks for that day and records count_unresolved,
// leaving leftover planned blocks in place as visual red debt.
func (r *ReviewRepository) CloseDay(ctx context.Context, uid int64, review *models.DailyReview) error {
	now := time.Now().UTC()
	review.ClosedAt = now

	startUTC, endUTC, err := timezone.DayBoundsKolkata(review.Date)
	if err != nil {
		return fmt.Errorf("invalid date bounds: %w", err)
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin day close transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	// Count unresolved planned blocks for this day
	unresolvedQuery := `
		SELECT COUNT(*)
		FROM blocks
		WHERE start_at >= $1 AND start_at < $2 AND status = $3 AND user_id = $4
	`
	var unresolvedCount int
	err = tx.QueryRow(ctx, unresolvedQuery, startUTC, endUTC, models.StatusPlanned, uid).Scan(&unresolvedCount)
	if err != nil {
		return fmt.Errorf("failed to count unresolved blocks: %w", err)
	}
	review.CountUnresolved = unresolvedCount

	upsertQuery := `
		INSERT INTO daily_reviews (
			date, rating, wins, misses, count_unresolved, closed_at, created_at, updated_at, user_id
		) VALUES ($1, $2, $3, $4, $5, $6, $6, $6, $7)
		ON CONFLICT (user_id, date) DO UPDATE SET
			rating = EXCLUDED.rating,
			wins = EXCLUDED.wins,
			misses = EXCLUDED.misses,
			count_unresolved = EXCLUDED.count_unresolved,
			closed_at = EXCLUDED.closed_at,
			updated_at = EXCLUDED.updated_at
		RETURNING created_at, updated_at
	`
	err = tx.QueryRow(
		ctx, upsertQuery,
		review.Date, review.Rating, review.Wins, review.Misses,
		review.CountUnresolved, now, uid,
	).Scan(&review.CreatedAt, &review.UpdatedAt)

	if err != nil {
		return fmt.Errorf("failed to upsert daily review: %w", err)
	}

	return tx.Commit(ctx)
}

// GetByDate retrieves the daily review for a date.
func (r *ReviewRepository) GetByDate(ctx context.Context, uid int64, dateStr string) (*models.DailyReview, error) {
	query := `
		SELECT date::text, rating, wins, misses, count_unresolved, closed_at, created_at, updated_at
		FROM daily_reviews
		WHERE date = $1 AND user_id = $2
	`
	var rev models.DailyReview
	err := r.pool.QueryRow(ctx, query, dateStr, uid).Scan(
		&rev.Date, &rev.Rating, &rev.Wins, &rev.Misses,
		&rev.CountUnresolved, &rev.ClosedAt, &rev.CreatedAt, &rev.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to query daily review: %w", err)
	}
	return &rev, nil
}
