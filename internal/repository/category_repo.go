package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/models"
)

var (
	ErrNotFound      = errors.New("resource not found")
	ErrDuplicateName = errors.New("a category with this name already exists")
	ErrCategoryInUse = errors.New("category is used by blocks or templates; archive it instead")
)

type CategoryRepository struct {
	pool *pgxpool.Pool
}

func NewCategoryRepository(pool *pgxpool.Pool) *CategoryRepository {
	return &CategoryRepository{pool: pool}
}

func (r *CategoryRepository) List(ctx context.Context, uid int64) ([]models.Category, error) {
	query := `
		SELECT id, name, color, type, private, archived, sort_order, created_at, updated_at, weekly_target_min
		FROM categories
		WHERE user_id = $1
		ORDER BY archived ASC, sort_order ASC, name ASC
	`
	rows, err := r.pool.Query(ctx, query, uid)
	if err != nil {
		return nil, fmt.Errorf("failed to list categories: %w", err)
	}
	defer rows.Close()

	var categories []models.Category
	for rows.Next() {
		var c models.Category
		if err := rows.Scan(&c.ID, &c.Name, &c.Color, &c.Type, &c.Private, &c.Archived, &c.SortOrder, &c.CreatedAt, &c.UpdatedAt, &c.WeeklyTargetMin); err != nil {
			return nil, fmt.Errorf("failed to scan category: %w", err)
		}
		categories = append(categories, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("row error listing categories: %w", err)
	}

	return categories, nil
}

func (r *CategoryRepository) GetByID(ctx context.Context, uid, id int64) (*models.Category, error) {
	query := `
		SELECT id, name, color, type, private, archived, sort_order, created_at, updated_at, weekly_target_min
		FROM categories
		WHERE id = $1 AND user_id = $2
	`
	var c models.Category
	err := r.pool.QueryRow(ctx, query, id, uid).Scan(&c.ID, &c.Name, &c.Color, &c.Type, &c.Private, &c.Archived, &c.SortOrder, &c.CreatedAt, &c.UpdatedAt, &c.WeeklyTargetMin)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to get category: %w", err)
	}
	return &c, nil
}

func (r *CategoryRepository) Create(ctx context.Context, uid int64, c *models.Category) error {
	now := time.Now().UTC()
	query := `
		INSERT INTO categories (name, color, type, private, archived, sort_order, created_at, updated_at, user_id)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8)
		RETURNING id, created_at, updated_at
	`
	err := r.pool.QueryRow(ctx, query, c.Name, c.Color, c.Type, c.Private, c.Archived, c.SortOrder, now, uid).Scan(&c.ID, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		if isUniqueViolation(err) {
			return ErrDuplicateName
		}
		return fmt.Errorf("failed to insert category: %w", err)
	}
	return nil
}

func (r *CategoryRepository) Update(ctx context.Context, uid int64, c *models.Category) error {
	now := time.Now().UTC()
	query := `
		UPDATE categories
		SET name = $1, color = $2, type = $3, private = $4, archived = $5, sort_order = $6, updated_at = $7
		WHERE id = $8 AND user_id = $9
		RETURNING created_at, updated_at, weekly_target_min
	`
	err := r.pool.QueryRow(ctx, query, c.Name, c.Color, c.Type, c.Private, c.Archived, c.SortOrder, now, c.ID, uid).Scan(&c.CreatedAt, &c.UpdatedAt, &c.WeeklyTargetMin)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if isUniqueViolation(err) {
			return ErrDuplicateName
		}
		return fmt.Errorf("failed to update category: %w", err)
	}
	return nil
}

// Delete removes a category that no block or template uses. A category with history must be
// archived instead, so past time keeps its category and every metric stays correct.
func (r *CategoryRepository) Delete(ctx context.Context, uid, id int64) error {
	query := `
		DELETE FROM categories c
		WHERE c.id = $1 AND c.user_id = $2
		  AND NOT EXISTS (SELECT 1 FROM blocks WHERE category_id = c.id)
		  AND NOT EXISTS (SELECT 1 FROM block_templates WHERE category_id = c.id)
	`
	cmdTag, err := r.pool.Exec(ctx, query, id, uid)
	if err != nil {
		return fmt.Errorf("failed to delete category: %w", err)
	}
	if cmdTag.RowsAffected() == 0 {
		if _, err := r.GetByID(ctx, uid, id); err != nil {
			return err
		}
		return ErrCategoryInUse
	}
	return nil
}

// SetWeeklyTarget sets or clears (nil) a category's weekly target in minutes.
func (r *CategoryRepository) SetWeeklyTarget(ctx context.Context, uid, id int64, minutes *int) error {
	tag, err := r.pool.Exec(ctx,
		`UPDATE categories SET weekly_target_min = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3`,
		minutes, id, uid)
	if err != nil {
		return fmt.Errorf("failed to set weekly target: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}
