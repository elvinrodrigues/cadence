package repository_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
)

func TestReplanAppliesMovesAndDrops(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC().Truncate(time.Minute)

	a := &models.Block{Title: "A", StartAt: now.Add(-30 * time.Minute), EndAt: now.Add(30 * time.Minute), Status: models.StatusPlanned}
	b := &models.Block{Title: "B", StartAt: now.Add(time.Hour), EndAt: now.Add(2 * time.Hour), Status: models.StatusPlanned}
	c := &models.Block{Title: "C", StartAt: now.Add(3 * time.Hour), EndAt: now.Add(4 * time.Hour), Status: models.StatusPlanned, MoveCount: 2}
	for _, blk := range []*models.Block{a, b, c} {
		if err := repo.Create(ctx, 1, blk); err != nil {
			t.Fatalf("create: %v", err)
		}
	}

	moves := []repository.ReplanMove{
		{ID: a.ID, StartAt: now, EndAt: now.Add(time.Hour)},
		{ID: c.ID, StartAt: now.Add(4 * time.Hour), EndAt: now.Add(5 * time.Hour)},
	}
	drops := []repository.ReplanDrop{{ID: b.ID, Reason: models.SkipReasonPrioritiesChanged, Note: "Dropped in re-plan"}}
	if err := repo.Replan(ctx, 1, moves, drops, now); err != nil {
		t.Fatalf("replan: %v", err)
	}

	ga, _ := repo.GetByID(ctx, 1, a.ID)
	if !ga.StartAt.Equal(now) || ga.MoveCount != 1 || ga.Status != models.StatusPlanned {
		t.Errorf("A not moved as expected: start=%v moves=%d status=%s", ga.StartAt, ga.MoveCount, ga.Status)
	}
	gc, _ := repo.GetByID(ctx, 1, c.ID)
	// No move limit: a block already moved twice moves again and is counted.
	if gc.MoveCount != 3 {
		t.Errorf("C move_count = %d, want 3", gc.MoveCount)
	}
	gb, _ := repo.GetByID(ctx, 1, b.ID)
	if gb.Status != models.StatusSkipped || gb.SkipReason == nil || *gb.SkipReason != models.SkipReasonPrioritiesChanged || gb.SkipNote != "Dropped in re-plan" {
		t.Errorf("B not dropped as expected: %+v", gb)
	}
}

func TestReplanIsAllOrNothing(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC().Truncate(time.Minute)

	var partner int64
	if err := pool.QueryRow(ctx, `INSERT INTO users (username) VALUES ('replan_partner') RETURNING id`).Scan(&partner); err != nil {
		t.Fatalf("create user: %v", err)
	}

	open := &models.Block{Title: "Open", StartAt: now.Add(time.Hour), EndAt: now.Add(2 * time.Hour), Status: models.StatusPlanned}
	done := &models.Block{Title: "Done", StartAt: now.Add(-2 * time.Hour), EndAt: now.Add(-time.Hour), Status: models.StatusPlanned}
	running := &models.Block{Title: "Running", StartAt: now.Add(-10 * time.Minute), EndAt: now.Add(50 * time.Minute), Status: models.StatusPlanned}
	theirs := &models.Block{Title: "Theirs", StartAt: now.Add(time.Hour), EndAt: now.Add(2 * time.Hour), Status: models.StatusPlanned}
	for _, blk := range []*models.Block{open, done, running} {
		if err := repo.Create(ctx, 1, blk); err != nil {
			t.Fatalf("create: %v", err)
		}
	}
	if err := repo.Create(ctx, partner, theirs); err != nil {
		t.Fatalf("create partner block: %v", err)
	}
	if _, err := repo.UpdateStatus(ctx, 1, done.ID, models.StatusDone, nil, ""); err != nil {
		t.Fatalf("mark done: %v", err)
	}
	if _, err := repo.Start(ctx, 1, running.ID, now); err != nil {
		t.Fatalf("start: %v", err)
	}

	moveOpen := repository.ReplanMove{ID: open.ID, StartAt: now.Add(3 * time.Hour), EndAt: now.Add(4 * time.Hour)}
	cases := map[string]struct {
		moves []repository.ReplanMove
		drops []repository.ReplanDrop
		bad   int64
	}{
		"resolved block": {moves: []repository.ReplanMove{moveOpen, {ID: done.ID, StartAt: now, EndAt: now.Add(time.Hour)}}, bad: done.ID},
		"running block":  {moves: []repository.ReplanMove{moveOpen}, drops: []repository.ReplanDrop{{ID: running.ID, Reason: models.SkipReasonOther}}, bad: running.ID},
		"partner block":  {moves: []repository.ReplanMove{moveOpen, {ID: theirs.ID, StartAt: now, EndAt: now.Add(time.Hour)}}, bad: theirs.ID},
	}
	for name, tc := range cases {
		err := repo.Replan(ctx, 1, tc.moves, tc.drops, now)
		var conflict *repository.ErrReplanConflict
		if !errors.As(err, &conflict) || conflict.BlockID != tc.bad {
			t.Errorf("%s: want conflict on %d, got %v", name, tc.bad, err)
		}
		got, _ := repo.GetByID(ctx, 1, open.ID)
		if !got.StartAt.Equal(open.StartAt) || got.MoveCount != 0 {
			t.Errorf("%s: open block changed despite rollback: start=%v moves=%d", name, got.StartAt, got.MoveCount)
		}
	}
	got, _ := repo.GetByID(ctx, partner, theirs.ID)
	if !got.StartAt.Equal(theirs.StartAt) {
		t.Errorf("partner block was moved")
	}
}

func TestValidateReplan(t *testing.T) {
	now := time.Now().UTC()
	ok := repository.ReplanMove{ID: 1, StartAt: now, EndAt: now.Add(time.Hour)}
	bad := map[string]struct {
		moves []repository.ReplanMove
		drops []repository.ReplanDrop
	}{
		"empty":         {},
		"duplicate":     {moves: []repository.ReplanMove{ok}, drops: []repository.ReplanDrop{{ID: 1, Reason: models.SkipReasonOther}}},
		"backwards":     {moves: []repository.ReplanMove{{ID: 2, StartAt: now, EndAt: now}}},
		"bad reason":    {drops: []repository.ReplanDrop{{ID: 3, Reason: "lazy"}}},
		"note too long": {drops: []repository.ReplanDrop{{ID: 3, Reason: models.SkipReasonOther, Note: string(make([]rune, 501))}}},
	}
	for name, tc := range bad {
		if err := repository.ValidateReplan(tc.moves, tc.drops); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}
	if err := repository.ValidateReplan([]repository.ReplanMove{ok}, nil); err != nil {
		t.Errorf("valid replan rejected: %v", err)
	}
}
