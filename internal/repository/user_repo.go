package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/models"
)

var ErrUsernameTaken = errors.New("username already exists")

type UserRepository struct {
	pool *pgxpool.Pool
}

func NewUserRepository(pool *pgxpool.Pool) *UserRepository {
	return &UserRepository{pool: pool}
}

const userColumns = `id, username, display_name, COALESCE(password_hash, ''), partner_id, created_at`

func scanUser(row pgx.Row) (*models.User, error) {
	var u models.User
	if err := row.Scan(&u.ID, &u.Username, &u.DisplayName, &u.PasswordHash, &u.PartnerID, &u.CreatedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to read user: %w", err)
	}
	return &u, nil
}

// GetByUsername finds a user by (normalized) username.
func (r *UserRepository) GetByUsername(ctx context.Context, username string) (*models.User, error) {
	return scanUser(r.pool.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE username = $1`, username))
}

// GetByID finds a user by id.
func (r *UserRepository) GetByID(ctx context.Context, id int64) (*models.User, error) {
	return scanUser(r.pool.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE id = $1`, id))
}

// Create adds a user. When copyFrom is non-zero, the new user starts with a copy of
// that user's categories and settings (their own rows, editable independently).
func (r *UserRepository) Create(ctx context.Context, username, displayName, passwordHash string, copyFrom int64) (*models.User, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	u, err := scanUser(tx.QueryRow(ctx,
		`INSERT INTO users (username, display_name, password_hash) VALUES ($1, $2, $3)
		 RETURNING `+userColumns,
		username, displayName, passwordHash,
	))
	if err != nil {
		if isUniqueViolation(err) {
			return nil, ErrUsernameTaken
		}
		return nil, err
	}

	if copyFrom != 0 {
		if _, err := tx.Exec(ctx, `
			INSERT INTO categories (user_id, name, color, type, private, sort_order)
			SELECT $1, name, color, type, private, sort_order FROM categories WHERE user_id = $2`,
			u.ID, copyFrom); err != nil {
			return nil, fmt.Errorf("failed to copy categories: %w", err)
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO settings (user_id, key, value)
			SELECT $1, key, value FROM settings WHERE user_id = $2`,
			u.ID, copyFrom); err != nil {
			return nil, fmt.Errorf("failed to copy settings: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("failed to commit user: %w", err)
	}
	return u, nil
}

// SetPassword replaces a user's password hash.
func (r *UserRepository) SetPassword(ctx context.Context, id int64, passwordHash string) error {
	tag, err := r.pool.Exec(ctx, `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`, passwordHash, id)
	if err != nil {
		return fmt.Errorf("failed to set password: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// LinkPartners makes two users each other's partner (each can view the other's schedule).
func (r *UserRepository) LinkPartners(ctx context.Context, a, b int64) error {
	if a == b {
		return errors.New("a user cannot be their own partner")
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)
	var found int
	if err := tx.QueryRow(ctx, `SELECT COUNT(*) FROM (SELECT id FROM users WHERE id IN ($1, $2) FOR UPDATE) u`, a, b).Scan(&found); err != nil {
		return fmt.Errorf("failed to check users: %w", err)
	}
	if found != 2 {
		return ErrNotFound
	}
	tag, err := tx.Exec(ctx, `
		UPDATE users SET partner_id = CASE id WHEN $1 THEN $2::bigint ELSE $1::bigint END, updated_at = NOW()
		WHERE id IN ($1, $2)`, a, b)
	if err != nil {
		return fmt.Errorf("failed to link partners: %w", err)
	}
	if tag.RowsAffected() != 2 {
		return ErrNotFound // both users must exist; nothing is changed otherwise
	}
	return tx.Commit(ctx)
}
