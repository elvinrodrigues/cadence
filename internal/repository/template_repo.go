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

type TemplateRepository struct {
	pool *pgxpool.Pool
}

func NewTemplateRepository(pool *pgxpool.Pool) *TemplateRepository {
	return &TemplateRepository{pool: pool}
}

func (r *TemplateRepository) List(ctx context.Context, uid int64) ([]models.Template, error) {
	query := `
		SELECT t.id, t.title, t.category_id, c.name, c.color,
		       t.weekdays, t.start_time::text, t.end_time::text, t.active,
		       t.created_at, t.updated_at
		FROM block_templates t
		LEFT JOIN categories c ON t.category_id = c.id
		WHERE t.user_id = $1
		ORDER BY t.start_time ASC, t.id ASC
	`
	rows, err := r.pool.Query(ctx, query, uid)
	if err != nil {
		return nil, fmt.Errorf("failed to query templates: %w", err)
	}
	defer rows.Close()

	var templates []models.Template
	for rows.Next() {
		var t models.Template
		err := rows.Scan(
			&t.ID, &t.Title, &t.CategoryID, &t.CategoryName, &t.CategoryColor,
			&t.Weekdays, &t.StartTime, &t.EndTime, &t.Active,
			&t.CreatedAt, &t.UpdatedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan template row: %w", err)
		}
		if len(t.StartTime) > 5 {
			t.StartTime = t.StartTime[:5]
		}
		if len(t.EndTime) > 5 {
			t.EndTime = t.EndTime[:5]
		}
		templates = append(templates, t)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("row error reading templates: %w", err)
	}
	if templates == nil {
		templates = []models.Template{}
	}
	return templates, nil
}

func (r *TemplateRepository) GetByID(ctx context.Context, uid, id int64) (*models.Template, error) {
	query := `
		SELECT t.id, t.title, t.category_id, c.name, c.color,
		       t.weekdays, t.start_time::text, t.end_time::text, t.active,
		       t.created_at, t.updated_at
		FROM block_templates t
		LEFT JOIN categories c ON t.category_id = c.id
		WHERE t.id = $1 AND t.user_id = $2
	`
	var t models.Template
	err := r.pool.QueryRow(ctx, query, id, uid).Scan(
		&t.ID, &t.Title, &t.CategoryID, &t.CategoryName, &t.CategoryColor,
		&t.Weekdays, &t.StartTime, &t.EndTime, &t.Active,
		&t.CreatedAt, &t.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to get template: %w", err)
	}
	if len(t.StartTime) > 5 {
		t.StartTime = t.StartTime[:5]
	}
	if len(t.EndTime) > 5 {
		t.EndTime = t.EndTime[:5]
	}
	return &t, nil
}

func (r *TemplateRepository) Create(ctx context.Context, uid int64, t *models.Template) error {
	now := time.Now().UTC()
	if err := checkOwnedRefs(ctx, r.pool, uid, t.CategoryID, nil); err != nil {
		return err
	}
	query := `
		INSERT INTO block_templates (
			title, category_id, weekdays, start_time, end_time, active, created_at, updated_at, user_id
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8)
		RETURNING id, created_at, updated_at
	`
	err := r.pool.QueryRow(
		ctx, query,
		t.Title, t.CategoryID, t.Weekdays, t.StartTime, t.EndTime, t.Active, now, uid,
	).Scan(&t.ID, &t.CreatedAt, &t.UpdatedAt)
	if err != nil {
		return fmt.Errorf("failed to insert template: %w", err)
	}
	return nil
}

func (r *TemplateRepository) Update(ctx context.Context, uid int64, t *models.Template) error {
	now := time.Now().UTC()
	if err := checkOwnedRefs(ctx, r.pool, uid, t.CategoryID, nil); err != nil {
		return err
	}
	query := `
		UPDATE block_templates
		SET title = $1, category_id = $2, weekdays = $3, start_time = $4,
		    end_time = $5, active = $6, updated_at = $7
		WHERE id = $8 AND user_id = $9
		RETURNING updated_at
	`
	err := r.pool.QueryRow(
		ctx, query,
		t.Title, t.CategoryID, t.Weekdays, t.StartTime, t.EndTime, t.Active, now, t.ID, uid,
	).Scan(&t.UpdatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("failed to update template: %w", err)
	}
	return nil
}

// Delete removes a template, deletes its future planned blocks, and preserves past/done/skipped blocks.
func (r *TemplateRepository) Delete(ctx context.Context, uid, id int64) error {
	now := time.Now().UTC()
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin template delete: %w", err)
	}
	defer tx.Rollback(ctx)

	// 1. Delete the owner's future planned blocks created from this template.
	if _, err := tx.Exec(ctx, `
		DELETE FROM blocks
		WHERE template_id = $1 AND user_id = $2 AND status = 'planned' AND start_at > $3`, id, uid, now); err != nil {
		return fmt.Errorf("failed to clean future planned blocks for template: %w", err)
	}

	// 2. Delete the template (only the owner's; otherwise nothing above is kept).
	// Historical/done blocks keep their data: template_id is set to NULL by ON DELETE SET NULL.
	cmdTag, err := tx.Exec(ctx, `DELETE FROM block_templates WHERE id = $1 AND user_id = $2`, id, uid)
	if err != nil {
		return fmt.Errorf("failed to delete template: %w", err)
	}
	if cmdTag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return tx.Commit(ctx)
}

// RestoreSkipped forgets this user's deleted template occurrences from today (IST) to the end
// of the week containing weekStartKolkata, so applying templates by hand recreates them.
// The automatic daily apply does not call this, so a deleted occurrence stays deleted there.
func (r *TemplateRepository) RestoreSkipped(ctx context.Context, uid int64, weekStartKolkata string, nowUTC time.Time) (int64, error) {
	parsedDate, err := time.ParseInLocation("2006-01-02", weekStartKolkata, timezone.KolkataLocation)
	if err != nil {
		return 0, fmt.Errorf("invalid week start date: %w", err)
	}
	monday := parsedDate.AddDate(0, 0, -(models.TimeWeekdayToCadenceDay(parsedDate.Weekday()) - 1))
	sunday := monday.AddDate(0, 0, 6).Format("2006-01-02")
	today := timezone.FormatInKolkata(nowUTC, "2006-01-02")
	tag, err := r.pool.Exec(ctx, `
		DELETE FROM template_skips ts
		USING block_templates t
		WHERE ts.template_id = t.id AND t.user_id = $1
		  AND ts.template_date >= GREATEST($2::date, $3::date) AND ts.template_date <= $4::date`,
		uid, monday.Format("2006-01-02"), today, sunday)
	if err != nil {
		return 0, fmt.Errorf("failed to restore skipped occurrences: %w", err)
	}
	return tag.RowsAffected(), nil
}

// ApplyTemplates generates blocks for the 7-day week starting from weekStartKolkata (YYYY-MM-DD).
// - Only creates blocks that start in the future (start_at > nowUTC).
// - Sets template_date and relies on UNIQUE (template_id, template_date) ON CONFLICT DO NOTHING for idempotency.
func (r *TemplateRepository) ApplyTemplates(ctx context.Context, uid int64, weekStartKolkata string, nowUTC time.Time) (int, error) {
	parsedDate, err := time.ParseInLocation("2006-01-02", weekStartKolkata, timezone.KolkataLocation)
	if err != nil {
		return 0, fmt.Errorf("invalid week start date: %w", err)
	}

	// Align to Monday of the week
	weekday := models.TimeWeekdayToCadenceDay(parsedDate.Weekday()) // 1=Mon..7=Sun
	monday := parsedDate.AddDate(0, 0, -(weekday - 1))

	// Fetch all active templates
	templates, err := r.List(ctx, uid)
	if err != nil {
		return 0, fmt.Errorf("failed to load templates for apply: %w", err)
	}

	var activeTemplates []models.Template
	for _, t := range templates {
		if t.Active {
			activeTemplates = append(activeTemplates, t)
		}
	}
	if len(activeTemplates) == 0 {
		return 0, nil
	}

	createdCount := 0
	insertQuery := `
		INSERT INTO blocks (
			title, category_id, start_at, end_at, status,
			template_id, template_date, note, user_id
		)
		SELECT $1, $2, $3, $4, 'planned', $5, $6, '', $7
		WHERE NOT EXISTS (
			SELECT 1 FROM template_skips
			WHERE template_id = $5 AND template_date = $6
		)
		ON CONFLICT (template_id, template_date) DO NOTHING
	`

	// Loop through Monday..Sunday (7 days)
	for i := 0; i < 7; i++ {
		day := monday.AddDate(0, 0, i)
		dayDateStr := day.Format("2006-01-02")
		cDay := models.TimeWeekdayToCadenceDay(day.Weekday())

		for _, t := range activeTemplates {
			// Check if template runs on this weekday
			runsOnDay := false
			for _, w := range t.Weekdays {
				if w == cDay {
					runsOnDay = true
					break
				}
			}
			if !runsOnDay {
				continue
			}

			// Parse local start and end in Asia/Kolkata
			stStr := t.StartTime
			if len(stStr) > 5 {
				stStr = stStr[:5]
			}
			etStr := t.EndTime
			if len(etStr) > 5 {
				etStr = etStr[:5]
			}

			startLocal, err := time.ParseInLocation("2006-01-02 15:04", fmt.Sprintf("%s %s", dayDateStr, stStr), timezone.KolkataLocation)
			if err != nil {
				continue
			}
			endLocal, err := time.ParseInLocation("2006-01-02 15:04", fmt.Sprintf("%s %s", dayDateStr, etStr), timezone.KolkataLocation)
			if err != nil {
				continue
			}

			// Handle blocks that cross midnight
			if !endLocal.After(startLocal) {
				endLocal = endLocal.AddDate(0, 0, 1)
			}

			startUTC := startLocal.UTC()
			endUTC := endLocal.UTC()

			// Requirement: ApplyTemplates only creates blocks that start in the future
			if !startUTC.After(nowUTC) {
				continue
			}

			cmdTag, err := r.pool.Exec(
				ctx, insertQuery,
				t.Title, t.CategoryID, startUTC, endUTC, t.ID, dayDateStr, uid,
			)
			if err != nil {
				return createdCount, fmt.Errorf("failed inserting template block: %w", err)
			}

			if cmdTag.RowsAffected() > 0 {
				createdCount++
			}
		}
	}

	return createdCount, nil
}
