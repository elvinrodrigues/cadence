package database

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func Connect(ctx context.Context, connString string) (*pgxpool.Pool, error) {
	config, err := pgxpool.ParseConfig(connString)
	if err != nil {
		return nil, fmt.Errorf("failed to parse db config: %w", err)
	}

	config.MaxConns = 15
	// Leave MinConns at 0 so suspended serverless databases (e.g. Neon) do not leave stale TLS connections idling.
	config.MinConns = 0
	config.MaxConnLifetime = 1 * time.Hour
	config.MaxConnIdleTime = 5 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, fmt.Errorf("failed to create db pool: %w", err)
	}

	var lastErr error
	for attempt := 0; attempt < 4; attempt++ {
		if ctx.Err() != nil {
			break
		}
		pingCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
		lastErr = pool.Ping(pingCtx)
		cancel()
		if lastErr == nil {
			return pool, nil
		}
		if attempt < 3 {
			backoff := time.Duration(attempt+1) * time.Second
			select {
			case <-ctx.Done():
			case <-time.After(backoff):
			}
		}
	}

	pool.Close()
	if lastErr == nil {
		lastErr = ctx.Err()
	}
	return nil, fmt.Errorf("failed to ping db: %w", lastErr)
}
