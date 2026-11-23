package repository_test

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

func TestMaxActiveHabitsAndConcurrentCreate(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewHabitRepository(pool)

	// 1. Create 4 habits
	for i := 1; i <= 4; i++ {
		_, err := repo.Create(ctx, 1, fmt.Sprintf("Habit %d", i))
		if err != nil {
			t.Fatalf("failed creating initial habit %d: %v", i, err)
		}
	}

	// 2. Launch 10 concurrent goroutines attempting to add a 5th habit
	// Exactly 1 must succeed; 9 must fail with ErrMaxActiveHabitsExceeded.
	const concurrentAttempts = 10
	var wg sync.WaitGroup
	wg.Add(concurrentAttempts)

	var successCount int
	var failCount int
	var mu sync.Mutex

	for i := 0; i < concurrentAttempts; i++ {
		go func(idx int) {
			defer wg.Done()
			_, err := repo.Create(ctx, 1, fmt.Sprintf("Concurrent Habit %d", idx))
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				successCount++
			} else if errors.Is(err, models.ErrMaxActiveHabitsExceeded) {
				failCount++
			} else {
				t.Errorf("unexpected error in concurrent create: %v", err)
			}
		}(i)
	}

	wg.Wait()

	if successCount != 1 {
		t.Fatalf("expected exactly 1 concurrent create to succeed, got %d", successCount)
	}
	if failCount != concurrentAttempts-1 {
		t.Fatalf("expected exactly %d concurrent creates to fail with ErrMaxActiveHabitsExceeded, got %d", concurrentAttempts-1, failCount)
	}

	// Verify total active habits count is exactly 5
	activeHabits, err := repo.ListWithStatus(ctx, 1, "2026-11-20")
	if err != nil {
		t.Fatalf("failed listing active habits: %v", err)
	}
	if len(activeHabits) != 5 {
		t.Fatalf("expected exactly 5 active habits in DB, got %d", len(activeHabits))
	}
}

func TestHabitDeactivationAndReactivation(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewHabitRepository(pool)

	// Create 5 habits
	var habits []*models.Habit
	for i := 1; i <= 5; i++ {
		h, err := repo.Create(ctx, 1, fmt.Sprintf("Routine %d", i))
		if err != nil {
			t.Fatalf("failed creating habit %d: %v", i, err)
		}
		habits = append(habits, h)
	}

	// 6th create fails
	_, err := repo.Create(ctx, 1, "Routine 6")
	if !errors.Is(err, models.ErrMaxActiveHabitsExceeded) {
		t.Fatalf("expected ErrMaxActiveHabitsExceeded, got: %v", err)
	}

	// Deactivate habit 1 (soft delete)
	firstHabit := habits[0]
	if err := repo.Deactivate(ctx, 1, firstHabit.ID); err != nil {
		t.Fatalf("failed deactivating habit: %v", err)
	}

	// Now 4 active habits. Creating a new one must succeed!
	h6, err := repo.Create(ctx, 1, "Routine 6")
	if err != nil {
		t.Fatalf("expected create to succeed after deactivation, got: %v", err)
	}

	// Now 5 active habits again. Reactivating habit 1 must fail!
	err = repo.Activate(ctx, 1, firstHabit.ID)
	if !errors.Is(err, models.ErrMaxActiveHabitsExceeded) {
		t.Fatalf("expected reactivation to fail with ErrMaxActiveHabitsExceeded when 5 active exist, got: %v", err)
	}

	// Deactivate Routine 6, then reactivate Routine 1
	if err := repo.Deactivate(ctx, 1, h6.ID); err != nil {
		t.Fatalf("failed deactivating habit 6: %v", err)
	}
	if err := repo.Activate(ctx, 1, firstHabit.ID); err != nil {
		t.Fatalf("failed reactivating habit 1: %v", err)
	}
}

func TestHabitSetDoneIdempotencyAndStreaks(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewHabitRepository(pool)

	h, err := repo.Create(ctx, 1, "Solve 1 LeetCode")
	if err != nil {
		t.Fatalf("failed creating habit: %v", err)
	}

	today := timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
	tomorrow := timezone.FormatInKolkata(time.Now().UTC().AddDate(0, 0, 1), "2006-01-02")
	yesterday := timezone.FormatInKolkata(time.Now().UTC().AddDate(0, 0, -1), "2006-01-02")

	// 1. Reject future dates
	err = repo.SetDone(ctx, 1, h.ID, tomorrow, true)
	if !errors.Is(err, models.ErrHabitFutureDate) {
		t.Fatalf("expected ErrHabitFutureDate for tomorrow, got: %v", err)
	}

	// 2. Reject dates before created date in IST
	err = repo.SetDone(ctx, 1, h.ID, yesterday, true)
	if !errors.Is(err, models.ErrHabitDateBeforeCreation) {
		t.Fatalf("expected ErrHabitDateBeforeCreation for yesterday, got: %v", err)
	}

	// 3. Double submit SetDone(true) -> must be idempotent
	if err := repo.SetDone(ctx, 1, h.ID, today, true); err != nil {
		t.Fatalf("first SetDone failed: %v", err)
	}
	if err := repo.SetDone(ctx, 1, h.ID, today, true); err != nil {
		t.Fatalf("second SetDone (idempotent) failed: %v", err)
	}

	list, err := repo.ListWithStatus(ctx, 1, today)
	if err != nil {
		t.Fatalf("failed listing habits: %v", err)
	}
	if len(list) != 1 || !list[0].Done {
		t.Errorf("expected habit to be marked done")
	}
	if list[0].Streak != 1 {
		t.Errorf("expected streak 1, got %d", list[0].Streak)
	}

	// 2. SetDone(false) -> untick
	if err := repo.SetDone(ctx, 1, h.ID, today, false); err != nil {
		t.Fatalf("SetDone(false) failed: %v", err)
	}

	listAfter, err := repo.ListWithStatus(ctx, 1, today)
	if err != nil {
		t.Fatalf("failed listing habits: %v", err)
	}
	if listAfter[0].Done {
		t.Errorf("expected habit to be marked not done")
	}
}
