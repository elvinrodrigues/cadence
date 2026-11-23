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

type TargetRepository struct {
	pool *pgxpool.Pool
}

func NewTargetRepository(pool *pgxpool.Pool) *TargetRepository {
	return &TargetRepository{pool: pool}
}

// WeekTargets returns progress for each of the user's categories that has a weekly target,
// for the Mon–Sun (IST) week starting on monday.
func (r *TargetRepository) WeekTargets(ctx context.Context, uid int64, monday string, now time.Time) (*models.WeekTargets, error) {
	start, _, err := timezone.DayBoundsKolkata(monday)
	if err != nil {
		return nil, err
	}
	end := start.AddDate(0, 0, 7)
	wt := &models.WeekTargets{
		WeekStart: monday,
		WeekEnd:   start.AddDate(0, 0, 6).In(timezone.KolkataLocation).Format("2006-01-02"),
		Targets:   []models.TargetProgress{},
	}

	now = now.UTC()
	elapsed := now.Sub(start).Hours() / (7 * 24)
	switch {
	case now.Before(start):
		wt.DaysLeft = 7
	case !now.Before(end):
		wt.DaysLeft = 0
	default:
		today, _ := time.ParseInLocation("2006-01-02", timezone.FormatInKolkata(now, "2006-01-02"), timezone.KolkataLocation)
		wt.DaysLeft = 7 - int(today.Sub(start.In(timezone.KolkataLocation)).Hours()/24)
	}

	rows, err := r.pool.Query(ctx, `
		SELECT c.id, c.name, c.color, c.private, c.weekly_target_min,
		       ROUND(COALESCE(SUM(CASE
		           WHEN b.kind = 'logged' THEN `+minutesExpr+`
		           WHEN b.status = 'done' THEN `+minutesExpr+`
		           WHEN b.status = 'partial' THEN `+minutesExpr+` / 2
		           ELSE 0 END), 0))::int,
		       ROUND(COALESCE(SUM(`+minutesExpr+`) FILTER (WHERE b.kind = 'planned' AND b.status = 'planned'), 0))::int
		FROM categories c
		LEFT JOIN blocks b
		       ON b.category_id = c.id AND b.user_id = c.user_id
		      AND b.start_at >= $2 AND b.start_at < $3
		WHERE c.user_id = $1 AND c.weekly_target_min IS NOT NULL AND NOT c.archived
		GROUP BY c.id, c.name, c.color, c.private, c.weekly_target_min, c.sort_order
		ORDER BY c.sort_order, c.name`, uid, start, end)
	if err != nil {
		return nil, fmt.Errorf("failed to load targets: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var t models.TargetProgress
		if err := rows.Scan(&t.CategoryID, &t.Name, &t.Color, &t.Private, &t.TargetMin, &t.DoneMin, &t.PlannedMin); err != nil {
			return nil, fmt.Errorf("failed to scan target: %w", err)
		}
		t.Pace(elapsed)
		wt.Targets = append(wt.Targets, t)
	}
	return wt, rows.Err()
}

type DeadlineRepository struct {
	pool *pgxpool.Pool
}

func NewDeadlineRepository(pool *pgxpool.Pool) *DeadlineRepository {
	return &DeadlineRepository{pool: pool}
}

const deadlineSelect = `
	SELECT d.id, d.title, d.date::text, d.category_id, c.name, c.color, d.created_at
	FROM deadlines d
	LEFT JOIN categories c ON c.id = d.category_id`

func scanDeadline(row pgx.Row) (*models.Deadline, error) {
	var d models.Deadline
	if err := row.Scan(&d.ID, &d.Title, &d.Date, &d.CategoryID, &d.CategoryName, &d.CategoryColor, &d.CreatedAt); err != nil {
		return nil, err
	}
	return &d, nil
}

// List returns the user's deadlines on or after fromDate (all of them when fromDate is empty), soonest first.
func (r *DeadlineRepository) List(ctx context.Context, uid int64, fromDate string) ([]models.Deadline, error) {
	query := deadlineSelect + ` WHERE d.user_id = $1 AND ($2 = '' OR d.date >= NULLIF($2, '')::date) ORDER BY d.date, d.id`
	rows, err := r.pool.Query(ctx, query, uid, fromDate)
	if err != nil {
		return nil, fmt.Errorf("failed to list deadlines: %w", err)
	}
	defer rows.Close()
	out := []models.Deadline{}
	for rows.Next() {
		d, err := scanDeadline(rows)
		if err != nil {
			return nil, fmt.Errorf("failed to scan deadline: %w", err)
		}
		out = append(out, *d)
	}
	return out, rows.Err()
}

func (r *DeadlineRepository) get(ctx context.Context, uid, id int64) (*models.Deadline, error) {
	d, err := scanDeadline(r.pool.QueryRow(ctx, deadlineSelect+` WHERE d.id = $1 AND d.user_id = $2`, id, uid))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, models.ErrDeadlineNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("failed to get deadline: %w", err)
	}
	return d, nil
}

// Create adds a deadline for the user.
func (r *DeadlineRepository) Create(ctx context.Context, uid int64, d *models.Deadline) (*models.Deadline, error) {
	if err := checkOwnedRefs(ctx, r.pool, uid, d.CategoryID, nil); err != nil {
		return nil, err
	}
	var id int64
	if err := r.pool.QueryRow(ctx,
		`INSERT INTO deadlines (user_id, title, date, category_id) VALUES ($1, $2, $3::date, $4) RETURNING id`,
		uid, d.Title, d.Date, d.CategoryID,
	).Scan(&id); err != nil {
		return nil, fmt.Errorf("failed to create deadline: %w", err)
	}
	return r.get(ctx, uid, id)
}

// Update changes one of the user's deadlines.
func (r *DeadlineRepository) Update(ctx context.Context, uid int64, d *models.Deadline) (*models.Deadline, error) {
	if err := checkOwnedRefs(ctx, r.pool, uid, d.CategoryID, nil); err != nil {
		return nil, err
	}
	tag, err := r.pool.Exec(ctx,
		`UPDATE deadlines SET title = $1, date = $2::date, category_id = $3, updated_at = NOW() WHERE id = $4 AND user_id = $5`,
		d.Title, d.Date, d.CategoryID, d.ID, uid)
	if err != nil {
		return nil, fmt.Errorf("failed to update deadline: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, models.ErrDeadlineNotFound
	}
	return r.get(ctx, uid, d.ID)
}

// Delete removes one of the user's deadlines.
func (r *DeadlineRepository) Delete(ctx context.Context, uid, id int64) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM deadlines WHERE id = $1 AND user_id = $2`, id, uid)
	if err != nil {
		return fmt.Errorf("failed to delete deadline: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return models.ErrDeadlineNotFound
	}
	return nil
}
