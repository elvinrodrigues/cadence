package repository

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/models"
)

type PushSubscription struct {
	ID       int64
	Endpoint string
	P256dh   string
	Auth     string
}

type PushRepository struct {
	pool *pgxpool.Pool
}

func NewPushRepository(pool *pgxpool.Pool) *PushRepository {
	return &PushRepository{pool: pool}
}

// --- subscriptions ---

// Subscribe saves a device for a user. A device belongs to whoever subscribed it last
// (e.g. after signing in as someone else in the same browser).
func (r *PushRepository) Subscribe(ctx context.Context, uid int64, s PushSubscription, userAgent string) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent, user_id)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (endpoint) DO UPDATE
		SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent,
		    user_id = EXCLUDED.user_id, failure_count = 0`,
		s.Endpoint, s.P256dh, s.Auth, userAgent, uid)
	if err != nil {
		return fmt.Errorf("failed to save push subscription: %w", err)
	}
	return nil
}

func (r *PushRepository) Unsubscribe(ctx context.Context, uid int64, endpoint string) error {
	if _, err := r.pool.Exec(ctx, `DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2`, endpoint, uid); err != nil {
		return fmt.Errorf("failed to delete push subscription: %w", err)
	}
	return nil
}

// UserIDs lists every user, for per-user background work (reminders, templates).
func (r *PushRepository) UserIDs(ctx context.Context) ([]int64, error) {
	rows, err := r.pool.Query(ctx, `SELECT id FROM users ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("failed to list users: %w", err)
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("failed to scan user id: %w", err)
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (r *PushRepository) Subscriptions(ctx context.Context, uid int64) ([]PushSubscription, error) {
	rows, err := r.pool.Query(ctx, `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1 ORDER BY id`, uid)
	if err != nil {
		return nil, fmt.Errorf("failed to list push subscriptions: %w", err)
	}
	defer rows.Close()
	var subs []PushSubscription
	for rows.Next() {
		var s PushSubscription
		if err := rows.Scan(&s.ID, &s.Endpoint, &s.P256dh, &s.Auth); err != nil {
			return nil, fmt.Errorf("failed to scan push subscription: %w", err)
		}
		subs = append(subs, s)
	}
	return subs, rows.Err()
}

func (r *PushRepository) MarkDelivered(ctx context.Context, id int64) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE push_subscriptions
		SET failure_count = 0, last_success_at = NOW(), last_attempt_at = NOW(), last_error = ''
		WHERE id = $1`, id)
	return err
}

// MarkFailed records a failed delivery (with a short reason) and removes the subscription
// after repeated failures.
func (r *PushRepository) MarkFailed(ctx context.Context, id int64, maxFailures int, reason string) error {
	if len(reason) > 120 {
		reason = reason[:120]
	}
	var failures int
	err := r.pool.QueryRow(ctx, `
		UPDATE push_subscriptions
		SET failure_count = failure_count + 1, last_attempt_at = NOW(), last_failure_at = NOW(), last_error = $2
		WHERE id = $1 RETURNING failure_count`, id, reason,
	).Scan(&failures)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("failed to record push failure: %w", err)
	}
	if failures >= maxFailures {
		return r.DeleteByID(ctx, id)
	}
	return nil
}

// PushDevice is one of a user's devices with its delivery health (no secrets).
type PushDevice struct {
	ID            int64      `json:"id"`
	EndpointID    string     `json:"endpoint_id"` // sha256 of the endpoint, so a browser can recognise itself
	Host          string     `json:"host"`
	UserAgent     string     `json:"user_agent"`
	CreatedAt     time.Time  `json:"created_at"`
	LastAttemptAt *time.Time `json:"last_attempt_at"`
	LastSuccessAt *time.Time `json:"last_success_at"`
	LastFailureAt *time.Time `json:"last_failure_at"`
	FailureCount  int        `json:"failure_count"`
	LastError     string     `json:"last_error"`
}

// Devices lists a user's devices with their delivery health.
func (r *PushRepository) Devices(ctx context.Context, uid int64) ([]PushDevice, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, endpoint, user_agent, created_at, last_attempt_at, last_success_at, last_failure_at,
		       failure_count, last_error
		FROM push_subscriptions WHERE user_id = $1 ORDER BY id`, uid)
	if err != nil {
		return nil, fmt.Errorf("failed to list devices: %w", err)
	}
	defer rows.Close()
	devices := []PushDevice{}
	for rows.Next() {
		var d PushDevice
		var endpoint string
		if err := rows.Scan(&d.ID, &endpoint, &d.UserAgent, &d.CreatedAt, &d.LastAttemptAt, &d.LastSuccessAt,
			&d.LastFailureAt, &d.FailureCount, &d.LastError); err != nil {
			return nil, fmt.Errorf("failed to scan device: %w", err)
		}
		d.EndpointID = HashToken(endpoint)
		if u, err := url.Parse(endpoint); err == nil {
			d.Host = u.Host
		}
		devices = append(devices, d)
	}
	return devices, rows.Err()
}

// DeleteDevice removes one of the user's own devices.
func (r *PushRepository) DeleteDevice(ctx context.Context, uid, id int64) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM push_subscriptions WHERE id = $1 AND user_id = $2`, id, uid)
	if err != nil {
		return fmt.Errorf("failed to delete device: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *PushRepository) DeleteByID(ctx context.Context, id int64) error {
	_, err := r.pool.Exec(ctx, `DELETE FROM push_subscriptions WHERE id = $1`, id)
	return err
}

// --- deduplication ---

// Claim records a reminder key and reports whether it was new (i.e. should be sent now).
func (r *PushRepository) Claim(ctx context.Context, key string) (bool, error) {
	tag, err := r.pool.Exec(ctx, `INSERT INTO notification_log (key) VALUES ($1) ON CONFLICT (key) DO NOTHING`, key)
	if err != nil {
		return false, fmt.Errorf("failed to claim notification: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

// PruneLog removes sent-log rows older than the given age.
func (r *PushRepository) PruneLog(ctx context.Context, olderThan time.Duration) error {
	_, err := r.pool.Exec(ctx, `DELETE FROM notification_log WHERE sent_at < $1`, time.Now().Add(-olderThan))
	return err
}

// --- secrets ---

func (r *PushRepository) Secret(ctx context.Context, key string) (string, bool, error) {
	var v string
	err := r.pool.QueryRow(ctx, `SELECT value FROM app_secrets WHERE key = $1`, key).Scan(&v)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("failed to read secret: %w", err)
	}
	return v, true, nil
}

// SetSecretIfAbsent stores a secret unless one already exists, and returns the stored value.
func (r *PushRepository) SetSecretIfAbsent(ctx context.Context, key, value string) (string, error) {
	if _, err := r.pool.Exec(ctx, `INSERT INTO app_secrets (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`, key, value); err != nil {
		return "", fmt.Errorf("failed to store secret: %w", err)
	}
	v, _, err := r.Secret(ctx, key)
	return v, err
}

// --- reminder inputs ---

// PlannedBlocksAround returns unresolved planned blocks that start or end within [from, to].
func (r *PushRepository) PlannedBlocksAround(ctx context.Context, uid int64, from, to time.Time) ([]models.Block, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT b.id, b.title, b.start_at, b.end_at, b.status, b.kind, c.name, c.private
		FROM blocks b
		LEFT JOIN categories c ON c.id = b.category_id
		WHERE b.kind = 'planned' AND b.status = 'planned' AND b.user_id = $3
		  AND ((b.start_at BETWEEN $1 AND $2) OR (b.end_at BETWEEN $1 AND $2))
		ORDER BY b.start_at`, from.UTC(), to.UTC(), uid)
	if err != nil {
		return nil, fmt.Errorf("failed to query reminder blocks: %w", err)
	}
	defer rows.Close()
	var out []models.Block
	for rows.Next() {
		var b models.Block
		if err := rows.Scan(&b.ID, &b.Title, &b.StartAt, &b.EndAt, &b.Status, &b.Kind, &b.CategoryName, &b.CategoryPrivate); err != nil {
			return nil, fmt.Errorf("failed to scan reminder block: %w", err)
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// DayFacts returns what the morning and close-day reminders need for an IST date.
func (r *PushRepository) DayFacts(ctx context.Context, uid int64, date string, dayStart, dayEnd time.Time) (hasSleep, hasReview bool, unresolved, due, overdue int, err error) {
	err = r.pool.QueryRow(ctx, `
		SELECT
			EXISTS (SELECT 1 FROM sleep_logs WHERE date = $1::date AND user_id = $4),
			EXISTS (SELECT 1 FROM daily_reviews WHERE date = $1::date AND user_id = $4),
			(SELECT COUNT(*) FROM blocks WHERE kind = 'planned' AND status = 'planned' AND start_at >= $2 AND start_at < $3 AND user_id = $4),
			(SELECT COUNT(*) FROM tasks WHERE status = 'open' AND due_date = $1::date AND user_id = $4),
			(SELECT COUNT(*) FROM tasks WHERE status = 'open' AND due_date < $1::date AND user_id = $4)`,
		date, dayStart.UTC(), dayEnd.UTC(), uid,
	).Scan(&hasSleep, &hasReview, &unresolved, &due, &overdue)
	if err != nil {
		err = fmt.Errorf("failed to load day facts: %w", err)
	}
	return
}
