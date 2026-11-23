package repository

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/workload"
)

type SettingsRepository struct {
	pool *pgxpool.Pool
}

func NewSettingsRepository(pool *pgxpool.Pool) *SettingsRepository {
	return &SettingsRepository{pool: pool}
}

func (r *SettingsRepository) Get(ctx context.Context, uid int64, key string) (string, error) {
	query := `SELECT value FROM settings WHERE user_id = $1 AND key = $2`
	var val string
	err := r.pool.QueryRow(ctx, query, uid, key).Scan(&val)
	if err != nil {
		return "", err
	}
	return val, nil
}

func (r *SettingsRepository) GetAll(ctx context.Context, uid int64) (map[string]string, error) {
	query := `SELECT key, value FROM settings WHERE user_id = $1`
	rows, err := r.pool.Query(ctx, query, uid)
	if err != nil {
		return nil, fmt.Errorf("failed to query settings: %w", err)
	}
	defer rows.Close()

	settings := make(map[string]string)
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, fmt.Errorf("failed to scan setting row: %w", err)
		}
		settings[k] = v
	}
	return settings, nil
}

func (r *SettingsRepository) Set(ctx context.Context, uid int64, key, value string) error {
	now := time.Now().UTC()
	query := `
		INSERT INTO settings (user_id, key, value, updated_at)
		VALUES ($4, $1, $2, $3)
		ON CONFLICT (user_id, key) DO UPDATE SET value = $2, updated_at = $3
	`
	_, err := r.pool.Exec(ctx, query, key, value, now, uid)
	return err
}

// GetAwakeHours calculates the daily awake window hours derived from target_wake and target_bedtime settings.
func (r *SettingsRepository) GetAwakeHours(ctx context.Context, uid int64) float64 {
	wake, err1 := r.Get(ctx, uid, "target_wake")
	bedtime, err2 := r.Get(ctx, uid, "target_bedtime")

	if err1 != nil || wake == "" {
		wake = "07:00"
	}
	if err2 != nil || bedtime == "" {
		bedtime = "23:00"
	}

	return workload.CalculateAwakeHours(wake, bedtime)
}
