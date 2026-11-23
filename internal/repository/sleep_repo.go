package repository

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/models"
)

type SleepRepository struct {
	pool *pgxpool.Pool
}

func NewSleepRepository(pool *pgxpool.Pool) *SleepRepository {
	return &SleepRepository{pool: pool}
}

type SleepSummary struct {
	AverageHoursLast7Days float64          `json:"average_hours_last_7_days"`
	UnderSixHoursCount    int              `json:"under_six_hours_count"`
	TargetGapHours        float64          `json:"target_gap_hours"`
	TodayLog              *models.SleepLog `json:"today_log,omitempty"`
}

// Upsert records or updates a sleep log for a wake date.
func (r *SleepRepository) Upsert(ctx context.Context, uid int64, log *models.SleepLog) error {
	now := time.Now().UTC()
	query := `
		INSERT INTO sleep_logs (date, sleep_at, wake_at, quality, created_at, updated_at, user_id)
		VALUES ($1, $2, $3, $4, $5, $5, $6)
		ON CONFLICT (user_id, date) DO UPDATE SET
			sleep_at = EXCLUDED.sleep_at,
			wake_at = EXCLUDED.wake_at,
			quality = EXCLUDED.quality,
			updated_at = $5
		RETURNING created_at, updated_at
	`
	err := r.pool.QueryRow(
		ctx, query,
		log.Date, log.SleepAt.UTC(), log.WakeAt.UTC(), log.Quality, now, uid,
	).Scan(&log.CreatedAt, &log.UpdatedAt)

	if err != nil {
		return fmt.Errorf("failed to upsert sleep log: %w", err)
	}
	return nil
}

// GetByDate retrieves the sleep log for a wake date.
func (r *SleepRepository) GetByDate(ctx context.Context, uid int64, dateStr string) (*models.SleepLog, error) {
	query := `
		SELECT date::text, sleep_at, wake_at, quality, created_at, updated_at
		FROM sleep_logs
		WHERE date = $1 AND user_id = $2
	`
	var log models.SleepLog
	err := r.pool.QueryRow(ctx, query, dateStr, uid).Scan(
		&log.Date, &log.SleepAt, &log.WakeAt, &log.Quality, &log.CreatedAt, &log.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to query sleep log: %w", err)
	}
	return &log, nil
}

// GetSummary calculates rolling sleep stats over the 7 days ending on asOfDateStr.
func (r *SleepRepository) GetSummary(ctx context.Context, uid int64, asOfDateStr string, targetSleepHours float64) (*SleepSummary, error) {
	asOfDate, err := time.Parse("2006-01-02", asOfDateStr)
	if err != nil {
		return nil, fmt.Errorf("invalid asOfDate: %w", err)
	}

	startDateStr := asOfDate.AddDate(0, 0, -6).Format("2006-01-02")
	query := `
		SELECT date::text, sleep_at, wake_at, quality, created_at, updated_at
		FROM sleep_logs
		WHERE date >= $1 AND date <= $2 AND user_id = $3
		ORDER BY date ASC
	`
	rows, err := r.pool.Query(ctx, query, startDateStr, asOfDateStr, uid)
	if err != nil {
		return nil, fmt.Errorf("failed to query sleep summary: %w", err)
	}
	defer rows.Close()

	var logs []models.SleepLog
	var totalMinutes float64
	underSixCount := 0

	for rows.Next() {
		var l models.SleepLog
		if err := rows.Scan(&l.Date, &l.SleepAt, &l.WakeAt, &l.Quality, &l.CreatedAt, &l.UpdatedAt); err != nil {
			return nil, fmt.Errorf("failed scanning sleep log: %w", err)
		}
		l.ComputeMetrics(targetSleepHours)
		logs = append(logs, l)

		totalMinutes += float64(l.DurationMinutes)
		if l.IsUnderSixHours {
			underSixCount++
		}
	}

	summary := &SleepSummary{
		UnderSixHoursCount: underSixCount,
	}

	if len(logs) > 0 {
		avgHours := (totalMinutes / float64(len(logs))) / 60.0
		summary.AverageHoursLast7Days = math.Round(avgHours*10) / 10.0
		if targetSleepHours > 0 {
			gap := summary.AverageHoursLast7Days - targetSleepHours
			summary.TargetGapHours = math.Round(gap*10) / 10.0
		}
	}

	// Check if today's log exists
	for _, l := range logs {
		if l.Date == asOfDateStr {
			todayLog := l
			summary.TodayLog = &todayLog
			break
		}
	}

	return summary, nil
}
