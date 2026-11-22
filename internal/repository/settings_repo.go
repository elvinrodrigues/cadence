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

func (r *SettingsRepository) Get(ctx context.Context, key string) (string, error) {
	query := `SELECT value FROM settings WHERE key = $1`
	var val string
	err := r.pool.QueryRow(ctx, query, key).Scan(&val)
	if err != nil {
		return "", err
	}
	return val, nil
}

func (r *SettingsRepository) GetAll(ctx context.Context) (map[string]string, error) {
	query := `SELECT key, value FROM settings`
	rows, err := r.pool.Query(ctx, query)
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

func (r *SettingsRepository) Set(ctx context.Context, key, value string) error {
	now := time.Now().UTC()
	query := `
		INSERT INTO settings (key, value, updated_at)
		VALUES ($1, $2, $3)
		ON CONFLICT (user_id, key) DO UPDATE SET value = $2, updated_at = $3
	`
	_, err := r.pool.Exec(ctx, query, key, value, now)
	return err
}

// GetAwakeHours calculates the daily awake window hours derived from target_wake and target_bedtime settings.
func (r *SettingsRepository) GetAwakeHours(ctx context.Context) float64 {
	wake, err1 := r.Get(ctx, "target_wake")
	bedtime, err2 := r.Get(ctx, "target_bedtime")

	if err1 != nil || wake == "" {
		wake = "07:00"
	}
	if err2 != nil || bedtime == "" {
		bedtime = "23:00"
	}

	return workload.CalculateAwakeHours(wake, bedtime)
}
