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

type TaskRepository struct {
	pool *pgxpool.Pool
}

func NewTaskRepository(pool *pgxpool.Pool) *TaskRepository {
	return &TaskRepository{pool: pool}
}

// TaskFilter selects tasks for List.
//   - Status: "open" (default), "done", "dropped", "all", or "overdue" (open and due before Today).
//   - FocusDate: only tasks pinned to that day's top 3 (any status except dropped).
type TaskFilter struct {
	Status    string
	FocusDate string
	Today     string // IST calendar date, required for "overdue"
	Limit     int
}

const taskSelect = `
	SELECT t.id, t.title, t.notes, t.category_id, t.status, t.priority,
	       t.due_date::text, t.estimate_min, t.focus_date::text, t.done_at, t.created_at, t.updated_at,
	       c.name, c.color, c.type, c.private,
	       COALESCE(agg.block_count, 0), COALESCE(agg.planned_min, 0), COALESCE(agg.done_min, 0), agg.next_start
	FROM tasks t
	LEFT JOIN categories c ON c.id = t.category_id
	LEFT JOIN LATERAL (
		SELECT COUNT(*) AS block_count,
		       COALESCE(SUM(EXTRACT(EPOCH FROM (b.end_at - b.start_at)) / 60)
		                FILTER (WHERE b.status = 'planned'), 0)::int AS planned_min,
		       COALESCE(SUM(CASE
		                WHEN b.status = 'done' THEN EXTRACT(EPOCH FROM (b.end_at - b.start_at)) / 60
		                WHEN b.status = 'partial' THEN EXTRACT(EPOCH FROM (b.end_at - b.start_at)) / 120
		                ELSE 0 END), 0)::int AS done_min,
		       MIN(b.start_at) FILTER (WHERE b.status = 'planned' AND b.start_at > NOW()) AS next_start
		FROM blocks b
		WHERE b.task_id = t.id
	) agg ON true
`

func scanTask(row pgx.Row) (*models.Task, error) {
	var t models.Task
	err := row.Scan(
		&t.ID, &t.Title, &t.Notes, &t.CategoryID, &t.Status, &t.Priority,
		&t.DueDate, &t.EstimateMin, &t.FocusDate, &t.DoneAt, &t.CreatedAt, &t.UpdatedAt,
		&t.CategoryName, &t.CategoryColor, &t.CategoryType, &t.CategoryPrivate,
		&t.BlockCount, &t.PlannedMinutes, &t.DoneMinutes, &t.NextBlockStart,
	)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (r *TaskRepository) List(ctx context.Context, uid int64, f TaskFilter) ([]models.Task, error) {
	where := "t.status = 'open'"
	order := "(t.due_date IS NULL), t.due_date, t.priority, t.created_at"
	args := []any{uid} // $1 is always the owner

	switch f.Status {
	case "", models.TaskOpen:
	case models.TaskDone:
		where = "t.status = 'done'"
		order = "t.done_at DESC"
	case models.TaskDropped:
		where = "t.status = 'dropped'"
		order = "t.updated_at DESC"
	case "all":
		where = "true"
		order = "(t.status <> 'open'), (t.due_date IS NULL), t.due_date, t.priority, t.created_at"
	case "overdue":
		if !models.ValidDate(f.Today) {
			return nil, errors.New("overdue filter needs today's date")
		}
		args = append(args, f.Today)
		where = fmt.Sprintf("t.status = 'open' AND t.due_date < $%d", len(args))
	default:
		return nil, errors.New("status must be open, done, dropped, all or overdue")
	}

	if f.FocusDate != "" {
		if !models.ValidDate(f.FocusDate) {
			return nil, errors.New("focus_date must be YYYY-MM-DD")
		}
		args = append(args, f.FocusDate)
		where = fmt.Sprintf("t.focus_date = $%d AND t.status <> 'dropped'", len(args))
		order = "t.priority, t.created_at"
	}

	limit := f.Limit
	if limit <= 0 || limit > 500 {
		limit = 500
	}
	query := fmt.Sprintf("%s WHERE t.user_id = $1 AND (%s) ORDER BY %s LIMIT %d", taskSelect, where, order, limit)

	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to list tasks: %w", err)
	}
	defer rows.Close()

	tasks := []models.Task{}
	for rows.Next() {
		t, err := scanTask(rows)
		if err != nil {
			return nil, fmt.Errorf("failed to scan task: %w", err)
		}
		tasks = append(tasks, *t)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("row error listing tasks: %w", err)
	}
	return tasks, nil
}

func (r *TaskRepository) GetByID(ctx context.Context, uid, id int64) (*models.Task, error) {
	t, err := scanTask(r.pool.QueryRow(ctx, taskSelect+" WHERE t.id = $1 AND t.user_id = $2", id, uid))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, models.ErrTaskNotFound
		}
		return nil, fmt.Errorf("failed to get task: %w", err)
	}
	return t, nil
}

func (r *TaskRepository) Create(ctx context.Context, uid int64, t *models.Task) (*models.Task, error) {
	if err := checkOwnedRefs(ctx, r.pool, uid, t.CategoryID, nil); err != nil {
		return nil, err
	}
	var id int64
	err := r.pool.QueryRow(ctx, `
		INSERT INTO tasks (title, notes, category_id, priority, due_date, estimate_min, user_id)
		VALUES ($1, $2, $3, $4, $5::date, $6, $7)
		RETURNING id`,
		t.Title, t.Notes, t.CategoryID, t.Priority, t.DueDate, t.EstimateMin, uid,
	).Scan(&id)
	if err != nil {
		if isForeignKeyViolation(err) {
			return nil, models.ErrCategoryNotFound
		}
		return nil, fmt.Errorf("failed to create task: %w", err)
	}
	return r.GetByID(ctx, uid, id)
}

// Update changes the user-editable fields. Status and focus date have their own methods.
func (r *TaskRepository) Update(ctx context.Context, uid int64, t *models.Task) (*models.Task, error) {
	if err := checkOwnedRefs(ctx, r.pool, uid, t.CategoryID, nil); err != nil {
		return nil, err
	}
	tag, err := r.pool.Exec(ctx, `
		UPDATE tasks
		SET title = $1, notes = $2, category_id = $3, priority = $4, due_date = $5::date,
		    estimate_min = $6, updated_at = NOW()
		WHERE id = $7 AND user_id = $8`,
		t.Title, t.Notes, t.CategoryID, t.Priority, t.DueDate, t.EstimateMin, t.ID, uid,
	)
	if err != nil {
		if isForeignKeyViolation(err) {
			return nil, models.ErrCategoryNotFound
		}
		return nil, fmt.Errorf("failed to update task: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, models.ErrTaskNotFound
	}
	return r.GetByID(ctx, uid, t.ID)
}

// SetStatus marks a task open, done or dropped. done_at is set only while the task is done.
// Dropping a task also unpins it from the top 3.
func (r *TaskRepository) SetStatus(ctx context.Context, uid, id int64, status string, now time.Time) (*models.Task, error) {
	if !models.ValidTaskStatuses[status] {
		return nil, models.ErrInvalidTaskState
	}
	tag, err := r.pool.Exec(ctx, `
		UPDATE tasks
		SET status = $1::text,
		    done_at = CASE WHEN $1::text = 'done' THEN COALESCE(done_at, $2) ELSE NULL END,
		    focus_date = CASE WHEN $1::text = 'dropped' THEN NULL ELSE focus_date END,
		    updated_at = $2
		WHERE id = $3 AND user_id = $4`,
		status, now.UTC(), id, uid,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to set task status: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, models.ErrTaskNotFound
	}
	return r.GetByID(ctx, uid, id)
}

// SetFocus pins a task to a day's top 3 (date = "YYYY-MM-DD") or unpins it (date = nil).
// At most MaxFocusTasks non-dropped tasks can be pinned to the same day.
func (r *TaskRepository) SetFocus(ctx context.Context, uid, id int64, date *string) (*models.Task, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to begin focus transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	var status string
	if err := tx.QueryRow(ctx, `SELECT status FROM tasks WHERE id = $1 AND user_id = $2 FOR UPDATE`, id, uid).Scan(&status); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, models.ErrTaskNotFound
		}
		return nil, fmt.Errorf("failed to load task: %w", err)
	}

	if date != nil {
		if !models.ValidDate(*date) {
			return nil, errors.New("date must be YYYY-MM-DD")
		}
		if status == models.TaskDropped {
			return nil, errors.New("a dropped task cannot be pinned; reopen it first")
		}
		// Serialise pins for the same day so two concurrent requests can't both take the last slot.
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('task-focus:' || $2::bigint::text || ':' || $1))`, *date, uid); err != nil {
			return nil, fmt.Errorf("failed to lock focus day: %w", err)
		}
		var pinned int
		if err := tx.QueryRow(ctx, `
			SELECT COUNT(*) FROM tasks
			WHERE focus_date = $1::date AND id <> $2 AND status <> 'dropped' AND user_id = $3`, *date, id, uid,
		).Scan(&pinned); err != nil {
			return nil, fmt.Errorf("failed to count focus tasks: %w", err)
		}
		if pinned >= models.MaxFocusTasks {
			return nil, models.ErrTaskTop3Full
		}
	}

	if _, err := tx.Exec(ctx, `UPDATE tasks SET focus_date = $1::date, updated_at = NOW() WHERE id = $2 AND user_id = $3`, date, id, uid); err != nil {
		return nil, fmt.Errorf("failed to set focus date: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("failed to commit focus change: %w", err)
	}
	return r.GetByID(ctx, uid, id)
}

// Delete removes a task that has no blocks. A task with history should be dropped instead,
// so the time spent on it keeps its context.
func (r *TaskRepository) Delete(ctx context.Context, uid, id int64) error {
	tag, err := r.pool.Exec(ctx, `
		DELETE FROM tasks t
		WHERE t.id = $1 AND t.user_id = $2 AND NOT EXISTS (SELECT 1 FROM blocks WHERE task_id = t.id)`, id, uid)
	if err != nil {
		return fmt.Errorf("failed to delete task: %w", err)
	}
	if tag.RowsAffected() == 0 {
		if _, err := r.GetByID(ctx, uid, id); err != nil {
			return err
		}
		return models.ErrTaskHasBlocks
	}
	return nil
}

func isForeignKeyViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23503"
}
