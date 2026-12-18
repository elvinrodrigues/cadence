package repository

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type SessionRepository struct {
	pool *pgxpool.Pool
}

func NewSessionRepository(pool *pgxpool.Pool) *SessionRepository {
	return &SessionRepository{pool: pool}
}

// SessionInfo holds validated session metadata.
type SessionInfo struct {
	UserID        int64
	CSRFTokenHash string
	ExpiresAt     time.Time
	RotatedAt     time.Time
	UsedPrevious  bool
	IsDemo        bool
	DemoExpiresAt *time.Time
}

// HashToken computes a SHA-256 hex digest of the raw session or CSRF token.
func HashToken(rawToken string) string {
	sum := sha256.Sum256([]byte(rawToken))
	return hex.EncodeToString(sum[:])
}

// Create inserts a session for a user with the hashed token and expiration.
func (r *SessionRepository) Create(ctx context.Context, tokenHash string, userID int64, ttl time.Duration) error {
	return r.CreateWithCSRF(ctx, tokenHash, "", userID, ttl)
}

// CreateWithCSRF inserts a session bound to a hashed CSRF token.
func (r *SessionRepository) CreateWithCSRF(ctx context.Context, tokenHash, csrfTokenHash string, userID int64, ttl time.Duration) error {
	return r.CreateWithCSRFAt(ctx, tokenHash, csrfTokenHash, userID, time.Now().UTC().Truncate(time.Second).Add(ttl))
}

// CreateWithCSRFAt inserts a session bound to a hashed CSRF token with an explicit expiry timestamp.
func (r *SessionRepository) CreateWithCSRFAt(ctx context.Context, tokenHash, csrfTokenHash string, userID int64, expiresAt time.Time) error {
	query := `
		INSERT INTO sessions (token_hash, csrf_token_hash, user_id, expires_at, rotated_at, prev_token_hash, prev_valid_until)
		VALUES ($1, NULLIF($2, ''), $3, $4, NOW(), NULL, NULL)
		ON CONFLICT (token_hash) DO UPDATE
		SET expires_at = $4, user_id = $3, csrf_token_hash = NULLIF($2, ''), rotated_at = NOW(), prev_token_hash = NULL, prev_valid_until = NULL
	`
	_, err := r.pool.Exec(ctx, query, tokenHash, csrfTokenHash, userID, expiresAt.UTC())
	if err != nil {
		return fmt.Errorf("failed to create session: %w", err)
	}
	return nil
}

// Validate checks whether a session token hash exists and is not expired, and
// returns whose session it is.
func (r *SessionRepository) Validate(ctx context.Context, tokenHash string) (int64, bool, error) {
	info, ok, err := r.ValidateSession(ctx, tokenHash)
	if err != nil || !ok {
		return 0, false, err
	}
	return info.UserID, true, nil
}

// ValidateSession validates a session token hash (including a brief grace window for a
// just-rotated previous token hash) and returns session metadata.
func (r *SessionRepository) ValidateSession(ctx context.Context, tokenHash string) (*SessionInfo, bool, error) {
	var info SessionInfo
	query := `
		SELECT s.user_id, COALESCE(s.csrf_token_hash, ''), s.expires_at, s.rotated_at,
		       COALESCE(s.prev_token_hash = $1, false) AS used_prev,
		       u.is_demo, u.demo_expires_at
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1
		   OR (s.prev_token_hash = $1 AND s.prev_valid_until IS NOT NULL AND s.prev_valid_until > NOW())
	`
	err := r.pool.QueryRow(ctx, query, tokenHash).Scan(
		&info.UserID, &info.CSRFTokenHash, &info.ExpiresAt, &info.RotatedAt, &info.UsedPrevious,
		&info.IsDemo, &info.DemoExpiresAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, false, nil
		}
		return nil, false, fmt.Errorf("failed to validate session: %w", err)
	}

	now := time.Now().UTC()
	if !now.Before(info.ExpiresAt) || (info.IsDemo && (info.DemoExpiresAt == nil || !now.Before(*info.DemoExpiresAt))) {
		_ = r.Delete(ctx, tokenHash)
		return nil, false, nil
	}

	return &info, true, nil
}

// Rotate replaces the active session token hash while leaving a 30-second grace window
// for concurrent in-flight browser requests carrying the immediately preceding token.
func (r *SessionRepository) Rotate(ctx context.Context, oldTokenHash, newTokenHash string, ttl time.Duration) (bool, error) {
	return r.RotateAt(ctx, oldTokenHash, newTokenHash, time.Now().UTC().Truncate(time.Second).Add(ttl))
}

// RotateAt replaces the active session token hash with an explicit expiry timestamp.
func (r *SessionRepository) RotateAt(ctx context.Context, oldTokenHash, newTokenHash string, expiresAt time.Time) (bool, error) {
	tag, err := r.pool.Exec(ctx, `
		UPDATE sessions
		SET prev_token_hash = token_hash,
		    prev_valid_until = NOW() + INTERVAL '30 seconds',
		    token_hash = $1,
		    expires_at = $2,
		    rotated_at = NOW()
		WHERE token_hash = $3 AND expires_at > NOW()
	`, newTokenHash, expiresAt.UTC(), oldTokenHash)
	if err != nil {
		return false, fmt.Errorf("failed to rotate session: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

// CreateIfPasswordMatches atomically verifies under a row lock that the user's password_hash
// has not changed since login verification began, optionally applies a transparent rehash
// upgrade, and inserts the new session in a single PostgreSQL transaction.
func (r *SessionRepository) CreateIfPasswordMatches(
	ctx context.Context,
	userID int64,
	expectedPasswordHash, upgradedPasswordHash, tokenHash, csrfTokenHash string,
	ttl time.Duration,
) (bool, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	var currentHash string
	if err := tx.QueryRow(ctx, `SELECT COALESCE(password_hash, '') FROM users WHERE id = $1 FOR UPDATE`, userID).Scan(&currentHash); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, nil
		}
		return false, fmt.Errorf("failed to check user password state: %w", err)
	}
	if currentHash == "" || currentHash != expectedPasswordHash {
		return false, nil
	}

	if upgradedPasswordHash != "" {
		if _, err := tx.Exec(ctx, `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`, upgradedPasswordHash, userID); err != nil {
			return false, fmt.Errorf("failed to upgrade password hash: %w", err)
		}
	}

	expiresAt := time.Now().UTC().Add(ttl)
	if _, err := tx.Exec(ctx, `
		INSERT INTO sessions (token_hash, csrf_token_hash, user_id, expires_at, rotated_at, prev_token_hash, prev_valid_until)
		VALUES ($1, NULLIF($2, ''), $3, $4, NOW(), NULL, NULL)
		ON CONFLICT (token_hash) DO UPDATE
		SET expires_at = $4, user_id = $3, csrf_token_hash = NULLIF($2, ''), rotated_at = NOW(), prev_token_hash = NULL, prev_valid_until = NULL
	`, tokenHash, csrfTokenHash, userID, expiresAt); err != nil {
		return false, fmt.Errorf("failed to create session: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("failed to commit session: %w", err)
	}
	return true, nil
}

// SetCSRFHash binds a CSRF token hash to an existing session if it does not already have one.
func (r *SessionRepository) SetCSRFHash(ctx context.Context, tokenHash, csrfTokenHash string) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE sessions
		SET csrf_token_hash = $1
		WHERE (token_hash = $2 OR (prev_token_hash = $2 AND prev_valid_until IS NOT NULL AND prev_valid_until > NOW()))
		  AND (csrf_token_hash IS NULL OR csrf_token_hash = '')
	`, csrfTokenHash, tokenHash)
	return err
}

// UpdateCSRFHash replaces the session's bound CSRF token hash (used for CSRF cookie recovery).
func (r *SessionRepository) UpdateCSRFHash(ctx context.Context, tokenHash, csrfTokenHash string) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE sessions
		SET csrf_token_hash = $1
		WHERE token_hash = $2
		   OR (prev_token_hash = $2 AND prev_valid_until IS NOT NULL AND prev_valid_until > NOW())
	`, csrfTokenHash, tokenHash)
	return err
}

// LookupSessionUser returns the owning user ID and whether the user is a temporary demo account
// for a session token hash (even if expired) without deleting the row.
func (r *SessionRepository) LookupSessionUser(ctx context.Context, tokenHash string) (int64, bool, bool, error) {
	var userID int64
	var isDemo bool
	err := r.pool.QueryRow(ctx, `
		SELECT s.user_id, u.is_demo
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1
		   OR (s.prev_token_hash = $1 AND s.prev_valid_until IS NOT NULL AND s.prev_valid_until > NOW())
	`, tokenHash).Scan(&userID, &isDemo)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, false, false, nil
		}
		return 0, false, false, fmt.Errorf("failed to lookup session owner: %w", err)
	}
	return userID, isDemo, true, nil
}

// Delete removes a session token hash from the database.
func (r *SessionRepository) Delete(ctx context.Context, tokenHash string) error {
	query := `DELETE FROM sessions WHERE token_hash = $1 OR (prev_token_hash = $1 AND prev_valid_until > NOW())`
	_, err := r.pool.Exec(ctx, query, tokenHash)
	return err
}

// DeleteByUserID revokes all sessions belonging to a user.
func (r *SessionRepository) DeleteByUserID(ctx context.Context, userID int64) (int64, error) {
	tag, err := r.pool.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, userID)
	if err != nil {
		return 0, fmt.Errorf("failed to revoke user sessions: %w", err)
	}
	return tag.RowsAffected(), nil
}

// CleanExpired removes any expired sessions from the database.
func (r *SessionRepository) CleanExpired(ctx context.Context) error {
	query := `DELETE FROM sessions WHERE expires_at < $1`
	_, err := r.pool.Exec(ctx, query, time.Now().UTC())
	return err
}
