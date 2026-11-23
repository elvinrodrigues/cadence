package repository_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
)

func newTask(t *testing.T, repo *repository.TaskRepository, task models.Task) *models.Task {
	t.Helper()
	if err := task.Validate(); err != nil {
		t.Fatalf("validate %q: %v", task.Title, err)
	}
	created, err := repo.Create(context.Background(), 1, &task)
	if err != nil {
		t.Fatalf("create %q: %v", task.Title, err)
	}
	return created
}

func dateStr(s string) *string { return &s }

func TestTaskListOrderingAndFilters(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	repo := repository.NewTaskRepository(pool)

	noDue := newTask(t, repo, models.Task{Title: "Someday reading"})
	later := newTask(t, repo, models.Task{Title: "OS assignment", DueDate: dateStr("2026-12-05")})
	exam := newTask(t, repo, models.Task{Title: "Revise for exam", DueDate: dateStr("2026-12-03"), Priority: models.TaskPriorityHigh})
	overdue := newTask(t, repo, models.Task{Title: "Submit form", DueDate: dateStr("2026-11-20")})

	open, err := repo.List(ctx, 1, repository.TaskFilter{})
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	got := []int64{}
	for _, task := range open {
		got = append(got, task.ID)
	}
	want := []int64{overdue.ID, exam.ID, later.ID, noDue.ID}
	if len(got) != len(want) {
		t.Fatalf("got %d tasks, want %d", len(got), len(want))
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("order[%d] = %d, want %d (earliest due first, no due date last)", i, got[i], want[i])
		}
	}

	od, err := repo.List(ctx, 1, repository.TaskFilter{Status: "overdue", Today: "2026-11-22"})
	if err != nil || len(od) != 1 || od[0].ID != overdue.ID {
		t.Errorf("overdue = %+v err=%v, want only %q", od, err, overdue.Title)
	}

	if _, err := repo.List(ctx, 1, repository.TaskFilter{Status: "bogus"}); err == nil {
		t.Errorf("expected error for unknown status filter")
	}
	if _, err := repo.List(ctx, 1, repository.TaskFilter{Status: "overdue"}); err == nil {
		t.Errorf("expected error when overdue filter has no today")
	}
}

func TestTaskStatusAndFocusTop3(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	repo := repository.NewTaskRepository(pool)
	now := time.Now().UTC()
	day := "2026-11-23"

	var ids []int64
	for _, title := range []string{"A", "B", "C", "D"} {
		ids = append(ids, newTask(t, repo, models.Task{Title: title}).ID)
	}

	for _, id := range ids[:3] {
		if _, err := repo.SetFocus(ctx, 1, id, &day); err != nil {
			t.Fatalf("pin %d: %v", id, err)
		}
	}
	if _, err := repo.SetFocus(ctx, 1, ids[3], &day); !errors.Is(err, models.ErrTaskTop3Full) {
		t.Errorf("expected ErrTaskTop3Full for a 4th pin, got %v", err)
	}
	// Re-pinning an already pinned task to the same day is fine.
	if _, err := repo.SetFocus(ctx, 1, ids[0], &day); err != nil {
		t.Errorf("re-pin same task: %v", err)
	}

	// Done tasks keep their slot (the day's top 3 were achieved); dropped tasks free it.
	done, err := repo.SetStatus(ctx, 1, ids[0], models.TaskDone, now)
	if err != nil || done.DoneAt == nil || done.FocusDate == nil {
		t.Fatalf("done: %+v err=%v", done, err)
	}
	if _, err := repo.SetFocus(ctx, 1, ids[3], &day); !errors.Is(err, models.ErrTaskTop3Full) {
		t.Errorf("done task should still hold its slot, got %v", err)
	}
	dropped, err := repo.SetStatus(ctx, 1, ids[1], models.TaskDropped, now)
	if err != nil || dropped.FocusDate != nil || dropped.DoneAt != nil {
		t.Fatalf("drop should unpin and clear done_at: %+v err=%v", dropped, err)
	}
	if _, err := repo.SetFocus(ctx, 1, ids[3], &day); err != nil {
		t.Errorf("slot freed by dropped task should be usable: %v", err)
	}
	if _, err := repo.SetFocus(ctx, 1, ids[1], &day); err == nil {
		t.Errorf("a dropped task cannot be pinned")
	}

	focus, err := repo.List(ctx, 1, repository.TaskFilter{FocusDate: day})
	if err != nil || len(focus) != 3 {
		t.Fatalf("focus list = %d tasks err=%v, want 3", len(focus), err)
	}

	// Reopening clears done_at; unpinning clears focus_date.
	reopened, err := repo.SetStatus(ctx, 1, ids[0], models.TaskOpen, now)
	if err != nil || reopened.DoneAt != nil {
		t.Errorf("reopen: %+v err=%v", reopened, err)
	}
	unpinned, err := repo.SetFocus(ctx, 1, ids[0], nil)
	if err != nil || unpinned.FocusDate != nil {
		t.Errorf("unpin: %+v err=%v", unpinned, err)
	}
	if _, err := repo.SetStatus(ctx, 1, 999999, models.TaskDone, now); !errors.Is(err, models.ErrTaskNotFound) {
		t.Errorf("expected ErrTaskNotFound, got %v", err)
	}
}

func TestTaskBlocksAggregatesAndDelete(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	tasks := repository.NewTaskRepository(pool)
	blocks := repository.NewBlockRepository(pool)
	now := time.Now().UTC().Truncate(time.Minute)

	task := newTask(t, tasks, models.Task{Title: "Graph problems"})
	mk := func(b models.Block) *models.Block {
		b.TaskID = &task.ID
		if err := b.Validate(); err != nil {
			t.Fatalf("validate block: %v", err)
		}
		if err := blocks.Create(ctx, 1, &b); err != nil {
			t.Fatalf("create block: %v", err)
		}
		return &b
	}
	done := mk(models.Block{Title: "Session 1", StartAt: now.Add(-5 * time.Hour), EndAt: now.Add(-4 * time.Hour)})
	if _, err := blocks.UpdateStatus(ctx, 1, done.ID, models.StatusDone, nil, ""); err != nil {
		t.Fatalf("mark done: %v", err)
	}
	partial := mk(models.Block{Title: "Session 2", StartAt: now.Add(-3 * time.Hour), EndAt: now.Add(-1 * time.Hour)})
	if _, err := blocks.UpdateStatus(ctx, 1, partial.ID, models.StatusPartial, nil, ""); err != nil {
		t.Fatalf("mark partial: %v", err)
	}
	next := mk(models.Block{Title: "Session 3", StartAt: now.Add(2 * time.Hour), EndAt: now.Add(3*time.Hour + 30*time.Minute)})
	skipped := mk(models.Block{Title: "Session 4", StartAt: now.Add(26 * time.Hour), EndAt: now.Add(27 * time.Hour)})
	if _, err := blocks.UpdateStatus(ctx, 1, skipped.ID, models.StatusSkipped, strPtr(models.SkipReasonTired), ""); err != nil {
		t.Fatalf("skip: %v", err)
	}

	got, err := tasks.GetByID(ctx, 1, task.ID)
	if err != nil {
		t.Fatalf("get task: %v", err)
	}
	if got.BlockCount != 4 {
		t.Errorf("block_count = %d, want 4", got.BlockCount)
	}
	if got.DoneMinutes != 120 { // 60 done + 120/2 partial
		t.Errorf("done_minutes = %d, want 120", got.DoneMinutes)
	}
	if got.PlannedMinutes != 90 { // only the unresolved planned block
		t.Errorf("planned_minutes = %d, want 90", got.PlannedMinutes)
	}
	if got.NextBlockStart == nil || !got.NextBlockStart.Equal(next.StartAt) {
		t.Errorf("next_block_start = %v, want %v", got.NextBlockStart, next.StartAt)
	}

	// Blocks expose their task.
	b, err := blocks.GetByID(ctx, 1, next.ID)
	if err != nil || b.TaskID == nil || *b.TaskID != task.ID || b.TaskTitle == nil || *b.TaskTitle != "Graph problems" {
		t.Errorf("block task link = %v / %v err=%v", b.TaskID, b.TaskTitle, err)
	}

	// A block can't point at a task that doesn't exist.
	missing := int64(999999)
	bad := models.Block{Title: "x", StartAt: now.Add(48 * time.Hour), EndAt: now.Add(49 * time.Hour), TaskID: &missing}
	_ = bad.Validate()
	if err := blocks.Create(ctx, 1, &bad); !errors.Is(err, models.ErrTaskNotFound) {
		t.Errorf("expected ErrTaskNotFound for unknown task, got %v", err)
	}

	// A task with history can't be deleted; an empty one can.
	if err := tasks.Delete(ctx, 1, task.ID); !errors.Is(err, models.ErrTaskHasBlocks) {
		t.Errorf("expected ErrTaskHasBlocks, got %v", err)
	}
	empty := newTask(t, tasks, models.Task{Title: "Typo task"})
	if err := tasks.Delete(ctx, 1, empty.ID); err != nil {
		t.Errorf("delete empty task: %v", err)
	}
	if err := tasks.Delete(ctx, 1, 999999); !errors.Is(err, models.ErrTaskNotFound) {
		t.Errorf("expected ErrTaskNotFound, got %v", err)
	}
}

func TestTaskValidation(t *testing.T) {
	cases := []struct {
		name string
		task models.Task
		ok   bool
	}{
		{"minimal", models.Task{Title: " Read "}, true},
		{"empty title", models.Task{Title: "  "}, false},
		{"bad priority", models.Task{Title: "x", Priority: 5}, false},
		{"bad due date", models.Task{Title: "x", DueDate: dateStr("03-12-2026")}, false},
		{"empty due date clears", models.Task{Title: "x", DueDate: dateStr(" ")}, true},
		{"estimate too small", models.Task{Title: "x", EstimateMin: intPtr(2)}, false},
		{"estimate ok", models.Task{Title: "x", EstimateMin: intPtr(90)}, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := tc.task.Validate()
			if (err == nil) != tc.ok {
				t.Errorf("Validate() err = %v, want ok=%v", err, tc.ok)
			}
		})
	}
}

func intPtr(i int) *int { return &i }
