package repository_test

import (
	"context"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

func TestCloseDayFlowAndUnresolvedBlocks(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	reviewRepo := repository.NewReviewRepository(pool)
	blockRepo := repository.NewBlockRepository(pool)

	testDate := "2026-11-19"
	startUTC, _, _ := timezone.DayBoundsKolkata(testDate)

	// Create 1 done block and 2 planned (leftover) blocks for this day
	bDone := &models.Block{
		Title:   "Done task",
		StartAt: startUTC.Add(1 * time.Hour),
		EndAt:   startUTC.Add(2 * time.Hour),
		Status:  models.StatusDone,
	}
	bPlanned1 := &models.Block{
		Title:   "Unfinished DSA",
		StartAt: startUTC.Add(3 * time.Hour),
		EndAt:   startUTC.Add(4 * time.Hour),
		Status:  models.StatusPlanned,
	}
	bPlanned2 := &models.Block{
		Title:   "Unfinished Reading",
		StartAt: startUTC.Add(5 * time.Hour),
		EndAt:   startUTC.Add(6 * time.Hour),
		Status:  models.StatusPlanned,
	}
	_ = blockRepo.Create(ctx, 1, bDone)
	_ = blockRepo.Create(ctx, 1, bPlanned1)
	_ = blockRepo.Create(ctx, 1, bPlanned2)

	// 1. Close Day: should capture count_unresolved = 2
	rev := &models.DailyReview{
		Date:   testDate,
		Rating: 4,
		Wins:   "Finished morning workout",
		Misses: "Did not finish DSA",
	}

	if err := reviewRepo.CloseDay(ctx, 1, rev); err != nil {
		t.Fatalf("CloseDay failed: %v", err)
	}

	if rev.CountUnresolved != 2 {
		t.Errorf("expected count_unresolved = 2, got %d", rev.CountUnresolved)
	}

	// Verify leftover blocks are STILL planned (not auto-deleted or marked done)
	p1, _ := blockRepo.GetByID(ctx, 1, bPlanned1.ID)
	if p1.Status != models.StatusPlanned {
		t.Errorf("expected leftover block to remain planned, got %s", p1.Status)
	}

	// 2. Re-submit Day Close (edit review)
	rev.Rating = 5
	rev.Wins = "Updated reflection wins"
	if err := reviewRepo.CloseDay(ctx, 1, rev); err != nil {
		t.Fatalf("re-submitting CloseDay failed: %v", err)
	}

	fetched, err := reviewRepo.GetByDate(ctx, 1, testDate)
	if err != nil {
		t.Fatalf("failed fetching review: %v", err)
	}
	if fetched.Rating != 5 {
		t.Errorf("expected updated rating 5, got %d", fetched.Rating)
	}
	if fetched.Wins != "Updated reflection wins" {
		t.Errorf("expected updated wins, got %s", fetched.Wins)
	}
	if fetched.CountUnresolved != 2 {
		t.Errorf("expected count_unresolved to remain 2, got %d", fetched.CountUnresolved)
	}
}
