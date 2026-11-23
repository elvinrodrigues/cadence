package repository_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

func TestStartStopAndOneRunning(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC().Truncate(time.Second)

	mk := func(title string, start time.Time, kind string) *models.Block {
		b := &models.Block{Title: title, StartAt: start, EndAt: start.Add(time.Hour), Kind: kind}
		if err := b.Validate(); err != nil {
			t.Fatalf("validate: %v", err)
		}
		if err := repo.Create(ctx, 1, b); err != nil {
			t.Fatalf("create: %v", err)
		}
		return b
	}
	a := mk("A", now.Add(-10*time.Minute), models.KindPlanned)
	b := mk("B", now.Add(30*time.Minute), models.KindPlanned)
	logged := mk("L", now.Add(-3*time.Hour), models.KindLogged)

	if _, err := repo.Stop(ctx, 1, a.ID, now); !errors.Is(err, models.ErrNotStarted) {
		t.Errorf("stop before start: got %v, want ErrNotStarted", err)
	}
	started, err := repo.Start(ctx, 1, a.ID, now)
	if err != nil || started.ActualStartAt == nil || started.ActualEndAt != nil {
		t.Fatalf("start A: %+v err=%v", started, err)
	}
	running, err := repo.Running(ctx, 1)
	if err != nil || running == nil || running.ID != a.ID {
		t.Fatalf("running = %+v err=%v, want A", running, err)
	}

	// A running block cannot be moved.
	if _, err := repo.Move(ctx, 1, a.ID, now.Add(2*time.Hour), now.Add(3*time.Hour)); !errors.Is(err, models.ErrBlockRunning) {
		t.Errorf("move running: got %v, want ErrBlockRunning", err)
	}

	// Starting B stops A.
	if _, err := repo.Start(ctx, 1, b.ID, now.Add(5*time.Minute)); err != nil {
		t.Fatalf("start B: %v", err)
	}
	gotA, _ := repo.GetByID(ctx, 1, a.ID)
	if gotA.ActualEndAt == nil || !gotA.ActualEndAt.Equal(now.Add(5*time.Minute)) {
		t.Errorf("A should be stopped when B starts, got end %v", gotA.ActualEndAt)
	}
	running, _ = repo.Running(ctx, 1)
	if running == nil || running.ID != b.ID {
		t.Errorf("running should be B, got %+v", running)
	}

	stopped, err := repo.Stop(ctx, 1, b.ID, now.Add(50*time.Minute))
	if err != nil || stopped.ActualEndAt == nil {
		t.Fatalf("stop B: %+v err=%v", stopped, err)
	}
	if again, err := repo.Stop(ctx, 1, b.ID, now.Add(55*time.Minute)); err != nil || !again.ActualEndAt.Equal(*stopped.ActualEndAt) {
		t.Errorf("stop is idempotent, got %+v err=%v", again, err)
	}
	if r, _ := repo.Running(ctx, 1); r != nil {
		t.Errorf("nothing should be running, got %d", r.ID)
	}

	// Logged blocks can't be started.
	if _, err := repo.Start(ctx, 1, logged.ID, now); !errors.Is(err, models.ErrLoggedBlock) {
		t.Errorf("start logged: got %v, want ErrLoggedBlock", err)
	}

	// Manual correction: valid range, invalid range, clearing.
	s, e := now.Add(-50*time.Minute), now.Add(-20*time.Minute)
	if got, err := repo.SetActual(ctx, 1, a.ID, &s, &e, now); err != nil || !got.ActualStartAt.Equal(s) {
		t.Errorf("set actual: %+v err=%v", got, err)
	}
	if _, err := repo.SetActual(ctx, 1, a.ID, &e, &s, now); !errors.Is(err, models.ErrInvalidActualTimes) {
		t.Errorf("end before start: got %v", err)
	}
	future := now.Add(time.Hour)
	if _, err := repo.SetActual(ctx, 1, a.ID, &s, &future, now); !errors.Is(err, models.ErrInvalidActualTimes) {
		t.Errorf("future end: got %v", err)
	}
	if got, err := repo.SetActual(ctx, 1, a.ID, nil, nil, now); err != nil || got.ActualStartAt != nil {
		t.Errorf("clear: %+v err=%v", got, err)
	}

	// The database refuses two running blocks even if code tried.
	_, _ = repo.Start(ctx, 1, a.ID, now)
	if _, err := pool.Exec(ctx, `UPDATE blocks SET actual_start_at = NOW(), actual_end_at = NULL WHERE id = $1`, b.ID); err == nil {
		t.Errorf("unique index should prevent a second running block")
	}
}

func TestWeekSummary(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	blocks := repository.NewBlockRepository(pool)
	reviews := repository.NewReviewRepository(pool)

	monday := "2026-11-16"
	dayStart, _, _ := timezone.DayBoundsKolkata(monday)
	at := func(day int, hour int) time.Time {
		return dayStart.AddDate(0, 0, day).Add(time.Duration(hour) * time.Hour)
	}
	now := at(7, 1) // just after the week

	var dsa, gaming int64
	_ = pool.QueryRow(ctx, "SELECT id FROM categories WHERE name='DSA'").Scan(&dsa)
	_ = pool.QueryRow(ctx, "SELECT id FROM categories WHERE name='Gaming'").Scan(&gaming)

	add := func(b models.Block, status string, reason *string) {
		if err := b.Validate(); err != nil {
			t.Fatalf("validate: %v", err)
		}
		if err := blocks.Create(ctx, 1, &b); err != nil {
			t.Fatalf("create: %v", err)
		}
		if status != "" && status != models.StatusPlanned {
			if _, err := blocks.UpdateStatus(ctx, 1, b.ID, status, reason, ""); err != nil {
				t.Fatalf("status: %v", err)
			}
		}
	}
	add(models.Block{Title: "d1", CategoryID: &dsa, StartAt: at(0, 9), EndAt: at(0, 11)}, models.StatusDone, nil)    // 120 done
	add(models.Block{Title: "d2", CategoryID: &dsa, StartAt: at(1, 9), EndAt: at(1, 10)}, models.StatusPartial, nil) // 60, 30 done
	add(models.Block{Title: "d3", CategoryID: &dsa, StartAt: at(2, 9), EndAt: at(2, 10)}, models.StatusSkipped, strPtr("tired"))
	add(models.Block{Title: "d4", CategoryID: &dsa, StartAt: at(3, 9), EndAt: at(3, 10)}, models.StatusPlanned, nil)           // unresolved
	add(models.Block{Title: "g", CategoryID: &gaming, Kind: models.KindLogged, StartAt: at(2, 20), EndAt: at(2, 22)}, "", nil) // 120 logged
	add(models.Block{Title: "outside", CategoryID: &dsa, StartAt: at(8, 9), EndAt: at(8, 10)}, models.StatusPlanned, nil)

	if err := reviews.CloseDay(ctx, 1, &models.DailyReview{Date: "2026-11-16", Rating: 4, Wins: "w"}); err != nil {
		t.Fatalf("close day: %v", err)
	}
	if err := reviews.CloseDay(ctx, 1, &models.DailyReview{Date: "2026-11-17", Rating: 3}); err != nil {
		t.Fatalf("close day: %v", err)
	}

	ws, err := reviews.WeekSummary(ctx, 1, monday, now)
	if err != nil {
		t.Fatalf("week summary: %v", err)
	}
	if ws.WeekEnd != "2026-11-22" {
		t.Errorf("week_end = %s", ws.WeekEnd)
	}
	byType := map[string]models.TypeMinutes{}
	for _, tm := range ws.ByType {
		byType[tm.Type] = tm
	}
	if f := byType["focus"]; f.PlannedMin != 300 || f.DoneMin != 150 || f.SkippedMin != 60 {
		t.Errorf("focus minutes = %+v, want planned 300, done 150, skipped 60", f)
	}
	if l := byType["leisure"]; l.LoggedMin != 120 {
		t.Errorf("leisure logged = %d, want 120", l.LoggedMin)
	}
	b := ws.Blocks
	if b.Planned != 4 || b.Done != 1 || b.Partial != 1 || b.Skipped != 1 || b.Unresolved != 1 || b.Logged != 1 {
		t.Errorf("outcomes = %+v", b)
	}
	if ws.SkipReasons["tired"] != 1 {
		t.Errorf("skip reasons = %v", ws.SkipReasons)
	}
	if ws.DaysClosed != 2 || ws.AvgRating == nil || *ws.AvgRating != 3.5 {
		t.Errorf("days closed = %d avg = %v", ws.DaysClosed, ws.AvgRating)
	}

	// Per-day stats line up with the week totals.
	if len(ws.DayStats) != 7 || ws.DayStats[0].Date != monday {
		t.Fatalf("day stats: %+v", ws.DayStats)
	}
	if d := ws.DayStats[0]; d.DoneMin != 120 || d.CompletionPct == nil || *d.CompletionPct != 100 || d.Rating == nil || *d.Rating != 4 {
		t.Errorf("monday stats = %+v", d)
	}
	if d := ws.DayStats[2]; d.LoggedMin != 120 || d.Skipped != 1 || d.CompletionPct == nil || *d.CompletionPct != 0 {
		t.Errorf("wednesday stats = %+v", d)
	}
	if ws.AIReview != nil {
		t.Errorf("no review saved yet, got %+v", ws.AIReview)
	}

	// Saved AI review comes back with the week; bad weeks and empty text are refused.
	if err := reviews.SaveAIReview(ctx, 1, "2026-11-17", "x"); err == nil {
		t.Errorf("review saved for a non-Monday")
	}
	if err := reviews.SaveAIReview(ctx, 1, monday, "   "); err == nil {
		t.Errorf("empty review saved")
	}
	if err := reviews.SaveAIReview(ctx, 1, monday, "## Summary\nGood week."); err != nil {
		t.Fatalf("save review: %v", err)
	}
	if err := reviews.SaveAIReview(ctx, 1, monday, "## Summary\nBetter week."); err != nil {
		t.Fatalf("replace review: %v", err)
	}
	ws, _ = reviews.WeekSummary(ctx, 1, monday, now)
	if ws.AIReview == nil || ws.AIReview.Content != "## Summary\nBetter week." {
		t.Errorf("ai review = %+v", ws.AIReview)
	}
}
