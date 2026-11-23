package repository

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"cadence/internal/models"
)

type rowQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// checkOwnedRefs makes sure a referenced category and task belong to the same user,
// so one person's block or task can never point at another person's data.
func checkOwnedRefs(ctx context.Context, q rowQuerier, uid int64, categoryID, taskID *int64) error {
	if categoryID != nil {
		var ok bool
		if err := q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM categories WHERE id = $1 AND user_id = $2)`, *categoryID, uid).Scan(&ok); err != nil {
			return fmt.Errorf("failed to check category: %w", err)
		}
		if !ok {
			return models.ErrCategoryNotFound
		}
	}
	if taskID != nil {
		var ok bool
		if err := q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM tasks WHERE id = $1 AND user_id = $2)`, *taskID, uid).Scan(&ok); err != nil {
			return fmt.Errorf("failed to check task: %w", err)
		}
		if !ok {
			return models.ErrTaskNotFound
		}
	}
	return nil
}
