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

// HashToken computes a SHA-256 hex digest of the raw session token.
func HashToken(rawToken string) string {
	sum := sha256.Sum256([]byte(rawToken))
	return hex.EncodeToString(sum[:])
}

// Create inserts a session with the hashed token and expiration.
func (r *SessionRepository) Create(ctx context.Context, tokenHash string, ttl time.Duration) error {
	expiresAt := time.Now().UTC().Add(ttl)
	query := `
		INSERT INTO sessions (token_hash, expires_at)
		VALUES ($1, $2)
		ON CONFLICT (token_hash) DO UPDATE SET expires_at = $2
	`
	_, err := r.pool.Exec(ctx, query, tokenHash, expiresAt)
	if err != nil {
		return fmt.Errorf("failed to create session: %w", err)
	}
	return nil
}

// Validate checks whether a session token hash exists and is not expired.
// A missing session returns (false, nil); database failures return an error
// so callers can distinguish "logged out" from "database unavailable".
func (r *SessionRepository) Validate(ctx context.Context, tokenHash string) (bool, error) {
	var expiresAt time.Time
	query := `SELECT expires_at FROM sessions WHERE token_hash = $1`
	err := r.pool.QueryRow(ctx, query, tokenHash).Scan(&expiresAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, nil
		}
		return false, fmt.Errorf("failed to validate session: %w", err)
	}

	if time.Now().UTC().After(expiresAt) {
		_ = r.Delete(ctx, tokenHash)
		return false, nil
	}

	return true, nil
}

// Delete removes a session token hash from the database.
func (r *SessionRepository) Delete(ctx context.Context, tokenHash string) error {
	query := `DELETE FROM sessions WHERE token_hash = $1`
	_, err := r.pool.Exec(ctx, query, tokenHash)
	return err
}

// CleanExpired removes any expired sessions from the database.
func (r *SessionRepository) CleanExpired(ctx context.Context) error {
	query := `DELETE FROM sessions WHERE expires_at < $1`
	_, err := r.pool.Exec(ctx, query, time.Now().UTC())
	return err
}
