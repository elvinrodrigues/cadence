package repository_test

import (
	"context"
	"os"
	"testing"
	"time"

	"cadence/internal/database"
	"cadence/internal/models"
	"cadence/internal/repository"
)

func TestDebtQueryAndMoveLimit(t *testing.T) {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = "postgres://cadence:cadence@localhost:5432/cadence?sslmode=disable"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	pool, err := database.Connect(ctx, dbURL)
	if err != nil {
		t.Skipf("skipping database integration test (postgres unavailable): %v", err)
		return
	}
	defer pool.Close()

	if err := database.RunMigrations(pool); err != nil {
		t.Fatalf("failed to run migrations: %v", err)
	}

	// Clean blocks table for deterministic test
	_, err = pool.Exec(ctx, "DELETE FROM blocks")
	if err != nil {
		t.Fatalf("failed to clean blocks table: %v", err)
	}

	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC()

	// 1. Past block, status = planned -> SHOULD count as DEBT
	debtBlock := &models.Block{
		Title:   "Solve 3 DP problems (unresolved past)",
		StartAt: now.Add(-3 * time.Hour),
		EndAt:   now.Add(-2 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, debtBlock); err != nil {
		t.Fatalf("failed to create debt block: %v", err)
	}

	// 2. Past block, status = done -> Should NOT count as debt
	doneBlock := &models.Block{
		Title:   "Morning Workout",
		StartAt: now.Add(-5 * time.Hour),
		EndAt:   now.Add(-4 * time.Hour),
		Status:  models.StatusDone,
	}
	if err := repo.Create(ctx, doneBlock); err != nil {
		t.Fatalf("failed to create done block: %v", err)
	}

	// 3. Past block, status = skipped -> Should NOT count as debt
	skipReason := models.SkipReasonTired
	skippedBlock := &models.Block{
		Title:      "System Design Chapter",
		StartAt:    now.Add(-4 * time.Hour),
		EndAt:      now.Add(-3 * time.Hour),
		Status:     models.StatusSkipped,
		SkipReason: &skipReason,
	}
	if err := repo.Create(ctx, skippedBlock); err != nil {
		t.Fatalf("failed to create skipped block: %v", err)
	}

	// 4. Future block, status = planned -> Should NOT count as debt
	futureBlock := &models.Block{
		Title:   "Evening Review",
		StartAt: now.Add(2 * time.Hour),
		EndAt:   now.Add(3 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, futureBlock); err != nil {
		t.Fatalf("failed to create future block: %v", err)
	}

	// Check Debt Count
	debtCount, err := repo.GetDebtCount(ctx, now)
	if err != nil {
		t.Fatalf("GetDebtCount error: %v", err)
	}
	if debtCount != 1 {
		t.Errorf("expected debt count = 1, got %d", debtCount)
	}

	// Check Debt Blocks list
	debtList, err := repo.GetDebtBlocks(ctx, now)
	if err != nil {
		t.Fatalf("GetDebtBlocks error: %v", err)
	}
	if len(debtList) != 1 {
		t.Fatalf("expected 1 debt block, got %d", len(debtList))
	}
	if debtList[0].ID != debtBlock.ID {
		t.Errorf("expected debt block ID %d, got %d", debtBlock.ID, debtList[0].ID)
	}

	// Test Move Limit on futureBlock
	// Move 1
	m1, err := repo.Move(ctx, futureBlock.ID, now.Add(4*time.Hour), now.Add(5*time.Hour))
	if err != nil {
		t.Fatalf("first move failed: %v", err)
	}
	if m1.MoveCount != 1 {
		t.Errorf("expected MoveCount = 1, got %d", m1.MoveCount)
	}

	// Move 2
	m2, err := repo.Move(ctx, futureBlock.ID, now.Add(6*time.Hour), now.Add(7*time.Hour))
	if err != nil {
		t.Fatalf("second move failed: %v", err)
	}
	if m2.MoveCount != 2 {
		t.Errorf("expected MoveCount = 2, got %d", m2.MoveCount)
	}

	// Move 3 (must fail with ErrMaxMovesExceeded)
	_, err = repo.Move(ctx, futureBlock.ID, now.Add(8*time.Hour), now.Add(9*time.Hour))
	if err == nil {
		t.Fatalf("expected 3rd move to fail with ErrMaxMovesExceeded")
	}
	if err != models.ErrMaxMovesExceeded {
		t.Errorf("expected ErrMaxMovesExceeded, got: %v", err)
	}
}
