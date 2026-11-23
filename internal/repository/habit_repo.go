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

type HabitRepository struct {
	pool *pgxpool.Pool
}

func NewHabitRepository(pool *pgxpool.Pool) *HabitRepository {
	return &HabitRepository{pool: pool}
}

// Create inserts a new habit, enforcing the max 5 active limit inside a transaction with an advisory lock.
func (r *HabitRepository) Create(ctx context.Context, uid int64, name string) (*models.Habit, error) {
	h := &models.Habit{Name: name}
	if err := h.Validate(); err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	// Acquire advisory transaction lock to serialize active habit count
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", models.HabitMaxActiveAdvisoryLockID); err != nil {
		return nil, fmt.Errorf("failed to acquire habit lock: %w", err)
	}

	var activeCount int
	err = tx.QueryRow(ctx, "SELECT COUNT(*) FROM habits WHERE active = true AND user_id = $1", uid).Scan(&activeCount)
	if err != nil {
		return nil, fmt.Errorf("failed to count active habits: %w", err)
	}

	if activeCount >= models.MaxActiveHabits {
		return nil, models.ErrMaxActiveHabitsExceeded
	}

	query := `
		INSERT INTO habits (name, active, created_at, updated_at, user_id)
		VALUES ($1, true, $2, $2, $3)
		RETURNING id, active, created_at, updated_at
	`
	err = tx.QueryRow(ctx, query, h.Name, now, uid).Scan(&h.ID, &h.Active, &h.CreatedAt, &h.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("failed to insert habit: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("failed to commit habit creation: %w", err)
	}

	return h, nil
}

// Deactivate sets active = false (no hard DELETE, keeping logs history).
func (r *HabitRepository) Deactivate(ctx context.Context, uid, id int64) error {
	now := time.Now().UTC()
	query := `UPDATE habits SET active = false, updated_at = $1 WHERE id = $2 AND user_id = $3 RETURNING id`
	var updatedID int64
	err := r.pool.QueryRow(ctx, query, now, id, uid).Scan(&updatedID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("failed to deactivate habit: %w", err)
	}
	return nil
}

// Activate reactivates a habit, enforcing the max 5 active limit with an advisory lock.
func (r *HabitRepository) Activate(ctx context.Context, uid, id int64) error {
	now := time.Now().UTC()
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", models.HabitMaxActiveAdvisoryLockID); err != nil {
		return fmt.Errorf("failed to acquire habit lock: %w", err)
	}

	// Verify habit exists
	var currentlyActive bool
	err = tx.QueryRow(ctx, "SELECT active FROM habits WHERE id = $1 AND user_id = $2", id, uid).Scan(&currentlyActive)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("failed to check habit: %w", err)
	}
	if currentlyActive {
		return nil // already active
	}

	var activeCount int
	err = tx.QueryRow(ctx, "SELECT COUNT(*) FROM habits WHERE active = true AND id != $1 AND user_id = $2", id, uid).Scan(&activeCount)
	if err != nil {
		return fmt.Errorf("failed to count active habits: %w", err)
	}

	if activeCount >= models.MaxActiveHabits {
		return models.ErrMaxActiveHabitsExceeded
	}

	_, err = tx.Exec(ctx, "UPDATE habits SET active = true, updated_at = $1 WHERE id = $2 AND user_id = $3", now, id, uid)
	if err != nil {
		return fmt.Errorf("failed to activate habit: %w", err)
	}

	return tx.Commit(ctx)
}

// SetDone idempotently sets a habit's completion status for a local date string (YYYY-MM-DD).
// Rejects future dates and dates before the habit's created date in Asia/Kolkata IST.
func (r *HabitRepository) SetDone(ctx context.Context, uid, habitID int64, dateStr string, done bool) error {
	var createdAt time.Time
	err := r.pool.QueryRow(ctx, "SELECT created_at FROM habits WHERE id = $1 AND user_id = $2", habitID, uid).Scan(&createdAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("failed to query habit: %w", err)
	}

	now := time.Now().UTC()
	todayIST := timezone.FormatInKolkata(now, "2006-01-02")
	if dateStr > todayIST {
		return models.ErrHabitFutureDate
	}

	createdDateIST := timezone.FormatInKolkata(createdAt, "2006-01-02")
	if dateStr < createdDateIST {
		return models.ErrHabitDateBeforeCreation
	}

	query := `
		INSERT INTO habit_logs (habit_id, date, done, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $4)
		ON CONFLICT (habit_id, date) DO UPDATE SET done = $3, updated_at = $4
	`
	_, err = r.pool.Exec(ctx, query, habitID, dateStr, done, now)
	if err != nil {
		return fmt.Errorf("failed to set habit log: %w", err)
	}
	return nil
}

// ListWithStatus returns all active habits decorated with completion status for asOfDateStr, streak, and hit rate.
func (r *HabitRepository) ListWithStatus(ctx context.Context, uid int64, asOfDateStr string) ([]models.Habit, error) {
	query := `
		SELECT id, name, active, created_at, updated_at
		FROM habits
		WHERE active = true AND user_id = $1
		ORDER BY id ASC
	`
	rows, err := r.pool.Query(ctx, query, uid)
	if err != nil {
		return nil, fmt.Errorf("failed to list habits: %w", err)
	}
	defer rows.Close()

	var habits []models.Habit
	var habitIDs []int64
	for rows.Next() {
		var h models.Habit
		if err := rows.Scan(&h.ID, &h.Name, &h.Active, &h.CreatedAt, &h.UpdatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan habit: %w", err)
		}
		habits = append(habits, h)
		habitIDs = append(habitIDs, h.ID)
	}

	if len(habits) == 0 {
		return []models.Habit{}, nil
	}

	// Fetch all logs for these habits
	logQuery := `
		SELECT habit_id, date::text, done
		FROM habit_logs
		WHERE habit_id = ANY($1)
	`
	logRows, err := r.pool.Query(ctx, logQuery, habitIDs)
	if err != nil {
		return nil, fmt.Errorf("failed to query habit logs: %w", err)
	}
	defer logRows.Close()

	logsByHabit := make(map[int64]map[string]bool)
	for logRows.Next() {
		var hID int64
		var dStr string
		var done bool
		if err := logRows.Scan(&hID, &dStr, &done); err != nil {
			return nil, fmt.Errorf("failed to scan habit log: %w", err)
		}
		if logsByHabit[hID] == nil {
			logsByHabit[hID] = make(map[string]bool)
		}
		logsByHabit[hID][dStr] = done
	}

	for i := range habits {
		hLogs := logsByHabit[habits[i].ID]
		if hLogs == nil {
			hLogs = make(map[string]bool)
		}
		habits[i].Done = hLogs[asOfDateStr]
		habits[i].Streak, habits[i].HitRate = models.CalculateStreakAndHitRate(habits[i].CreatedAt, asOfDateStr, hLogs)
	}

	return habits, nil
}

// ListAll returns all habits (active and inactive) for habit management.
func (r *HabitRepository) ListAll(ctx context.Context, uid int64) ([]models.Habit, error) {
	query := `
		SELECT id, name, active, created_at, updated_at
		FROM habits
		WHERE user_id = $1
		ORDER BY active DESC, id ASC
	`
	rows, err := r.pool.Query(ctx, query, uid)
	if err != nil {
		return nil, fmt.Errorf("failed to list all habits: %w", err)
	}
	defer rows.Close()

	var habits []models.Habit
	for rows.Next() {
		var h models.Habit
		if err := rows.Scan(&h.ID, &h.Name, &h.Active, &h.CreatedAt, &h.UpdatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan habit: %w", err)
		}
		habits = append(habits, h)
	}
	return habits, nil
}
