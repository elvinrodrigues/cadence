package repository_test

import (
	"context"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
)

func TestSleepRepoUpsertAndSummary(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewSleepRepository(pool)

	now := time.Now().UTC()
	wake1 := now.Add(-2 * time.Hour)
	sleep1 := wake1.Add(-8 * time.Hour)

	log1 := &models.SleepLog{
		Date:    "2026-11-20", // Wake date
		SleepAt: sleep1,
		WakeAt:  wake1,
		Quality: 4,
	}

	// 1. Initial Insert
	if err := repo.Upsert(ctx, 1, log1); err != nil {
		t.Fatalf("failed inserting sleep log: %v", err)
	}

	fetched, err := repo.GetByDate(ctx, 1, "2026-11-20")
	if err != nil {
		t.Fatalf("failed fetching sleep log: %v", err)
	}
	if fetched.Quality != 4 {
		t.Errorf("expected quality 4, got %d", fetched.Quality)
	}

	// 2. Upsert (Edit same date)
	log1.Quality = 5
	newSleep := wake1.Add(-7 * time.Hour) // edit sleep time
	log1.SleepAt = newSleep
	if err := repo.Upsert(ctx, 1, log1); err != nil {
		t.Fatalf("failed updating sleep log: %v", err)
	}

	fetchedUpdated, err := repo.GetByDate(ctx, 1, "2026-11-20")
	if err != nil {
		t.Fatalf("failed fetching updated sleep log: %v", err)
	}
	if fetchedUpdated.Quality != 5 {
		t.Errorf("expected quality 5 after update, got %d", fetchedUpdated.Quality)
	}

	// 3. Add a log with <6h sleep on 2026-11-19
	wake2 := wake1.Add(-24 * time.Hour)
	sleep2 := wake2.Add(-5 * time.Hour) // 5h sleep
	log2 := &models.SleepLog{
		Date:    "2026-11-19",
		SleepAt: sleep2,
		WakeAt:  wake2,
		Quality: 2,
	}
	if err := repo.Upsert(ctx, 1, log2); err != nil {
		t.Fatalf("failed inserting sleep log 2: %v", err)
	}

	// 4. Summary calculation
	summary, err := repo.GetSummary(ctx, 1, "2026-11-20", 8.0)
	if err != nil {
		t.Fatalf("failed getting sleep summary: %v", err)
	}

	// Log 1: 7h, Log 2: 5h -> Average = 6.0h
	if summary.AverageHoursLast7Days != 6.0 {
		t.Errorf("expected 6.0 average hours, got %f", summary.AverageHoursLast7Days)
	}
	// Under 6h count should be 1
	if summary.UnderSixHoursCount != 1 {
		t.Errorf("expected 1 under six hours count, got %d", summary.UnderSixHoursCount)
	}
	// Target gap: 6.0 - 8.0 = -2.0
	if summary.TargetGapHours != -2.0 {
		t.Errorf("expected -2.0 target gap, got %f", summary.TargetGapHours)
	}
	if summary.TodayLog == nil || summary.TodayLog.Date != "2026-11-20" {
		t.Errorf("expected TodayLog to be populated for 2026-11-20")
	}
}
