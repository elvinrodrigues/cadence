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

var (
	ErrUsernameTaken       = errors.New("username already exists")
	ErrAlreadyHasPartner   = errors.New("account already has a partner")
	ErrNoPartner           = errors.New("no partner linked")
	ErrSelfLink            = errors.New("a user cannot be their own partner")
	ErrAlreadyBootstrapped = errors.New("database already has provisioned users")
	ErrPasswordMismatch    = errors.New("current password is incorrect")
)

type UserRepository struct {
	pool *pgxpool.Pool
}

func NewUserRepository(pool *pgxpool.Pool) *UserRepository {
	return &UserRepository{pool: pool}
}

const userColumns = `id, username, display_name, COALESCE(password_hash, ''), partner_id, is_demo, demo_expires_at, created_at`

func scanUser(row pgx.Row) (*models.User, error) {
	var u models.User
	if err := row.Scan(&u.ID, &u.Username, &u.DisplayName, &u.PasswordHash, &u.PartnerID, &u.IsDemo, &u.DemoExpiresAt, &u.CreatedAt); err != nil {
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
		if err := copyUserResources(ctx, tx, u.ID, copyFrom); err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("failed to commit user: %w", err)
	}
	return u, nil
}

// CreateWithDefaults adds an independent user seeded with standard starter categories and settings.
func (r *UserRepository) CreateWithDefaults(ctx context.Context, username, displayName, passwordHash string) (*models.User, error) {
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

	if err := seedDefaultUserResources(ctx, tx, u.ID); err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("failed to commit user: %w", err)
	}
	return u, nil
}

func copyUserResources(ctx context.Context, tx pgx.Tx, newUserID, copyFrom int64) error {
	if _, err := tx.Exec(ctx, `
		INSERT INTO categories (user_id, name, color, type, private, archived, sort_order)
		SELECT $1, name, color, type, private, archived, sort_order FROM categories WHERE user_id = $2`,
		newUserID, copyFrom); err != nil {
		return fmt.Errorf("failed to copy categories: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO settings (user_id, key, value)
		SELECT $1, key, value FROM settings WHERE user_id = $2`,
		newUserID, copyFrom); err != nil {
		return fmt.Errorf("failed to copy settings: %w", err)
	}
	return nil
}

func seedDefaultUserResources(ctx context.Context, tx pgx.Tx, userID int64) error {
	if _, err := tx.Exec(ctx, `
		INSERT INTO categories (user_id, name, color, type, private, archived, sort_order) VALUES
			($1, 'DSA',             '#6366f1', 'focus',     false, false, 10),
			($1, 'Projects',        '#3b82f6', 'focus',     false, false, 20),
			($1, 'CS fundamentals', '#0ea5e9', 'focus',     false, false, 30),
			($1, 'Courses',         '#14b8a6', 'focus',     false, false, 40),
			($1, 'College',         '#ec4899', 'focus',     false, false, 50),
			($1, 'Internship',      '#a855f7', 'focus',     false, false, 60),
			($1, 'Health',          '#10b981', 'essential', false, false, 110),
			($1, 'Meals',           '#84cc16', 'essential', false, false, 120),
			($1, 'Chores',          '#78716c', 'essential', false, false, 130),
			($1, 'Travel',          '#f97316', 'essential', false, false, 140),
			($1, 'Gaming',          '#f43f5e', 'leisure',   false, false, 200),
			($1, 'Shows',           '#e879f9', 'leisure',   false, false, 210),
			($1, 'Social media',    '#fb7185', 'waste',     false, false, 250),
			($1, 'Wasted',          '#b91c1c', 'waste',     false, false, 260),
			($1, 'Friends',         '#f59e0b', 'social',    false, false, 300),
			($1, 'Family',          '#eab308', 'social',    false, false, 310),
			($1, 'Private',         '#db2777', 'social',    true,  false, 320),
			($1, 'Rest',            '#94a3b8', 'rest',      false, false, 400),
			($1, 'Personal',        '#f59e0b', 'essential', false, true,  900)
		ON CONFLICT (user_id, name) DO NOTHING`, userID); err != nil {
		return fmt.Errorf("failed to seed categories: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO settings (user_id, key, value) VALUES
			($1, 'target_wake',        '06:30'),
			($1, 'target_bedtime',     '23:30'),
			($1, 'close_day_time',     '22:00'),
			($1, 'notify_block_start', 'true'),
			($1, 'notify_block_end',   'true'),
			($1, 'notify_morning',     'true'),
			($1, 'notify_close_day',   'true'),
			($1, 'notify_lead_min',    '5'),
			($1, 'quiet_start',        ''),
			($1, 'quiet_end',          '')
		ON CONFLICT (user_id, key) DO NOTHING`, userID); err != nil {
		return fmt.Errorf("failed to seed settings: %w", err)
	}
	return nil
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

// SetPasswordAndRevokeSessions atomically updates a user's password hash and revokes
// all active sessions for that user in a single PostgreSQL transaction.
func (r *UserRepository) SetPasswordAndRevokeSessions(ctx context.Context, id int64, passwordHash string) (int64, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	tag, err := tx.Exec(ctx, `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`, passwordHash, id)
	if err != nil {
		return 0, fmt.Errorf("failed to set password: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return 0, ErrNotFound
	}

	delTag, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, id)
	if err != nil {
		return 0, fmt.Errorf("failed to revoke sessions: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("failed to commit password reset: %w", err)
	}
	return delTag.RowsAffected(), nil
}

// ChangePasswordAtomic verifies expectedOldHash against the locked user row, updates the
// password hash, revokes all prior sessions, and creates one fresh rotated session in a
// single PostgreSQL transaction.
func (r *UserRepository) ChangePasswordAtomic(
	ctx context.Context,
	id int64,
	expectedOldHash, newHash, newSessionTokenHash, newCSRFHash string,
	ttl time.Duration,
) (int64, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	var currentHash string
	if err := tx.QueryRow(ctx, `SELECT COALESCE(password_hash, '') FROM users WHERE id = $1 FOR UPDATE`, id).Scan(&currentHash); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, ErrNotFound
		}
		return 0, fmt.Errorf("failed to lock user: %w", err)
	}
	if currentHash == "" || currentHash != expectedOldHash {
		return 0, ErrPasswordMismatch
	}

	if _, err := tx.Exec(ctx, `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`, newHash, id); err != nil {
		return 0, fmt.Errorf("failed to update password: %w", err)
	}

	delTag, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, id)
	if err != nil {
		return 0, fmt.Errorf("failed to revoke sessions: %w", err)
	}

	expiresAt := time.Now().UTC().Add(ttl)
	if _, err := tx.Exec(ctx, `
		INSERT INTO sessions (token_hash, csrf_token_hash, user_id, expires_at, rotated_at, prev_token_hash, prev_valid_until)
		VALUES ($1, NULLIF($2, ''), $3, $4, NOW(), NULL, NULL)
	`, newSessionTokenHash, newCSRFHash, id, expiresAt); err != nil {
		return 0, fmt.Errorf("failed to create replacement session: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("failed to commit password change: %w", err)
	}
	return delTag.RowsAffected(), nil
}

// SetPasswordIfMatch updates password_hash only if the current stored hash still matches expectedOldHash.
// This prevents background rehashing during login from overwriting a concurrent password change.
func (r *UserRepository) SetPasswordIfMatch(ctx context.Context, id int64, expectedOldHash, newHash string) (bool, error) {
	if expectedOldHash == "" {
		return false, nil
	}
	tag, err := r.pool.Exec(ctx,
		`UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2 AND password_hash = $3`,
		newHash, id, expectedOldHash,
	)
	if err != nil {
		return false, fmt.Errorf("failed to upgrade password hash: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

// UpdateProfile updates a user's display name.
func (r *UserRepository) UpdateProfile(ctx context.Context, id int64, displayName string) (*models.User, error) {
	return scanUser(r.pool.QueryRow(ctx,
		`UPDATE users SET display_name = $1, updated_at = NOW() WHERE id = $2 RETURNING `+userColumns,
		displayName, id,
	))
}

// LinkPartners makes two users each other's partner (each can view the other's schedule).
func (r *UserRepository) LinkPartners(ctx context.Context, a, b int64) error {
	if a == b {
		return ErrSelfLink
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)
	var found int
	if err := tx.QueryRow(ctx, `SELECT COUNT(*) FROM (SELECT id FROM users WHERE id IN ($1, $2) ORDER BY id FOR UPDATE) u`, a, b).Scan(&found); err != nil {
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

// UnlinkPartner removes the reciprocal partner link for userID and revokes any pending partner invitations.
func (r *UserRepository) UnlinkPartner(ctx context.Context, userID int64) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	var partnerID *int64
	if err := tx.QueryRow(ctx, `SELECT partner_id FROM users WHERE id = $1 FOR UPDATE`, userID).Scan(&partnerID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("failed to load user: %w", err)
	}
	if partnerID == nil {
		return ErrNoPartner
	}

	// Lock both rows in deterministic order to avoid deadlocks on concurrent disconnects.
	if _, err := tx.Exec(ctx, `SELECT id FROM users WHERE id IN ($1, $2) ORDER BY id FOR UPDATE`, userID, *partnerID); err != nil {
		return fmt.Errorf("failed to lock partners: %w", err)
	}

	if _, err := tx.Exec(ctx,
		`UPDATE users SET partner_id = NULL, updated_at = NOW() WHERE id = $1 OR (id = $2 AND partner_id = $1)`,
		userID, *partnerID,
	); err != nil {
		return fmt.Errorf("failed to unlink partners: %w", err)
	}

	if _, err := tx.Exec(ctx,
		`UPDATE partner_invitations SET revoked_at = NOW()
		 WHERE inviter_user_id IN ($1, $2) AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL`,
		userID, *partnerID,
	); err != nil {
		return fmt.Errorf("failed to clear partner invitations: %w", err)
	}

	return tx.Commit(ctx)
}

// AuthReadiness describes whether the database has provisioned password credentials.
type AuthReadiness struct {
	TotalUsers           int
	UsersWithPassword    int
	UsersWithoutPassword []string
	FreshSeededOnly      bool
}

// AuthReadiness inspects user credential status without reading or exposing any password hashes.
func (r *UserRepository) AuthReadiness(ctx context.Context) (*AuthReadiness, error) {
	rows, err := r.pool.Query(ctx, `SELECT id, username, (password_hash IS NOT NULL AND password_hash <> '') AS has_pw FROM users ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("failed to inspect users: %w", err)
	}
	defer rows.Close()

	res := &AuthReadiness{}
	var onlyUser1 bool
	for rows.Next() {
		var id int64
		var username string
		var hasPw bool
		if err := rows.Scan(&id, &username, &hasPw); err != nil {
			return nil, fmt.Errorf("failed to scan user readiness: %w", err)
		}
		res.TotalUsers++
		if hasPw {
			res.UsersWithPassword++
		} else {
			res.UsersWithoutPassword = append(res.UsersWithoutPassword, username)
		}
		if res.TotalUsers == 1 && id == 1 && !hasPw {
			onlyUser1 = true
		} else {
			onlyUser1 = false
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("failed to read users: %w", err)
	}

	if onlyUser1 {
		var activityCount int
		err := r.pool.QueryRow(ctx, `
			SELECT (
				(SELECT COUNT(*) FROM blocks) +
				(SELECT COUNT(*) FROM tasks) +
				(SELECT COUNT(*) FROM block_templates) +
				(SELECT COUNT(*) FROM habits) +
				(SELECT COUNT(*) FROM sleep_logs) +
				(SELECT COUNT(*) FROM daily_reviews) +
				(SELECT COUNT(*) FROM deadlines) +
				(SELECT COUNT(*) FROM push_subscriptions) +
				(SELECT COUNT(*) FROM sessions)
			)
		`).Scan(&activityCount)
		if err != nil {
			return nil, fmt.Errorf("failed to inspect activity: %w", err)
		}
		res.FreshSeededOnly = activityCount == 0
	}

	return res, nil
}

// BootstrapOwner provisions the initial account on a fresh installation without overwriting any
// existing password or user activity.
func (r *UserRepository) BootstrapOwner(ctx context.Context, username, displayName, passwordHash string) (*models.User, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	var totalUsers, usersWithPw int
	if err := tx.QueryRow(ctx, `
		SELECT COUNT(*), COUNT(*) FILTER (WHERE password_hash IS NOT NULL AND password_hash <> '')
		FROM users`).Scan(&totalUsers, &usersWithPw); err != nil {
		return nil, fmt.Errorf("failed to check users: %w", err)
	}
	if usersWithPw > 0 {
		return nil, ErrAlreadyBootstrapped
	}

	if totalUsers == 0 {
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
		if err := seedDefaultUserResources(ctx, tx, u.ID); err != nil {
			return nil, err
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, fmt.Errorf("failed to commit bootstrap user: %w", err)
		}
		return u, nil
	}

	if totalUsers == 1 {
		var id int64
		var existingHash string
		if err := tx.QueryRow(ctx, `SELECT id, COALESCE(password_hash, '') FROM users FOR UPDATE`).Scan(&id, &existingHash); err != nil {
			return nil, fmt.Errorf("failed to lock seeded user: %w", err)
		}
		if existingHash != "" {
			return nil, ErrAlreadyBootstrapped
		}
		if displayName == "" {
			displayName = username
		}
		u, err := scanUser(tx.QueryRow(ctx,
			`UPDATE users SET username = $1, display_name = $2, password_hash = $3, updated_at = NOW()
			 WHERE id = $4 RETURNING `+userColumns,
			username, displayName, passwordHash, id,
		))
		if err != nil {
			if isUniqueViolation(err) {
				return nil, ErrUsernameTaken
			}
			return nil, err
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, fmt.Errorf("failed to commit bootstrap user: %w", err)
		}
		return u, nil
	}

	return nil, ErrAlreadyBootstrapped
}
