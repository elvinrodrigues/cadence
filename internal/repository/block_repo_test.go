package repository_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/database"
	"cadence/internal/models"
	"cadence/internal/repository"
)

// setupIsolatedTestDB provisions a dedicated, ephemeral PostgreSQL schema per test run,
// runs all migrations inside it, and drops the schema completely on cleanup.
func setupIsolatedTestDB(t *testing.T) (*pgxpool.Pool, func()) {
	t.Helper()

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = "postgres://cadence:cadence@localhost:5432/cadence?sslmode=disable"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if os.Getenv("SKIP_DB_TESTS") == "1" {
		t.Skip("skipping database test: SKIP_DB_TESTS=1 is set")
		return nil, nil
	}

	adminPool, err := database.Connect(ctx, dbURL)
	if err != nil {
		t.Fatalf("database is unavailable: %v (set SKIP_DB_TESTS=1 to override)", err)
		return nil, nil
	}

	schemaName := fmt.Sprintf("test_iso_%d", time.Now().UnixNano())
	_, err = adminPool.Exec(ctx, fmt.Sprintf("CREATE SCHEMA %s", schemaName))
	if err != nil {
		adminPool.Close()
		t.Fatalf("failed to create isolated test schema: %v", err)
	}

	isoConfig, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		adminPool.Close()
		t.Fatalf("failed to parse db config: %v", err)
	}
	isoConfig.ConnConfig.RuntimeParams["search_path"] = schemaName

	isoPool, err := pgxpool.NewWithConfig(ctx, isoConfig)
	if err != nil {
		adminPool.Close()
		t.Fatalf("failed to connect to isolated test schema: %v", err)
	}

	if err := database.RunMigrations(isoPool); err != nil {
		isoPool.Close()
		adminPool.Close()
		t.Fatalf("failed to run migrations in test schema: %v", err)
	}

	cleanup := func() {
		isoPool.Close()
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanCancel()
		_, _ = adminPool.Exec(cleanCtx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
	}

	return isoPool, cleanup
}

func TestDebtQueryAndMoveLimit(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC()

	// 1. Past block, status = planned -> SHOULD count as DEBT
	debtBlock := &models.Block{
		Title:   "Solve 3 DP problems (unresolved past)",
		StartAt: now.Add(-3 * time.Hour),
		EndAt:   now.Add(-2 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, 1, debtBlock); err != nil {
		t.Fatalf("failed to create debt block: %v", err)
	}

	// 2. Past block, status = done -> Should NOT count as debt
	doneBlock := &models.Block{
		Title:   "Morning Workout",
		StartAt: now.Add(-5 * time.Hour),
		EndAt:   now.Add(-4 * time.Hour),
		Status:  models.StatusDone,
	}
	if err := repo.Create(ctx, 1, doneBlock); err != nil {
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
	if err := repo.Create(ctx, 1, skippedBlock); err != nil {
		t.Fatalf("failed to create skipped block: %v", err)
	}

	// 4. Future block, status = planned -> Should NOT count as debt
	futureBlock := &models.Block{
		Title:   "Evening Review",
		StartAt: now.Add(2 * time.Hour),
		EndAt:   now.Add(3 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, 1, futureBlock); err != nil {
		t.Fatalf("failed to create future block: %v", err)
	}

	// Check Debt Count
	debtCount, err := repo.GetDebtCount(ctx, 1, now)
	if err != nil {
		t.Fatalf("GetDebtCount error: %v", err)
	}
	if debtCount != 1 {
		t.Errorf("expected debt count = 1, got %d", debtCount)
	}

	// Check Debt Blocks list
	debtList, err := repo.GetDebtBlocks(ctx, 1, now)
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
	m1, err := repo.Move(ctx, 1, futureBlock.ID, now.Add(4*time.Hour), now.Add(5*time.Hour))
	if err != nil {
		t.Fatalf("first move failed: %v", err)
	}
	if m1.MoveCount != 1 {
		t.Errorf("expected MoveCount = 1, got %d", m1.MoveCount)
	}

	// Move 2
	m2, err := repo.Move(ctx, 1, futureBlock.ID, now.Add(6*time.Hour), now.Add(7*time.Hour))
	if err != nil {
		t.Fatalf("second move failed: %v", err)
	}
	if m2.MoveCount != 2 {
		t.Errorf("expected MoveCount = 2, got %d", m2.MoveCount)
	}

	// Move 3 (must fail atomically with ErrMaxMovesExceeded)
	_, err = repo.Move(ctx, 1, futureBlock.ID, now.Add(8*time.Hour), now.Add(9*time.Hour))
	if err == nil {
		t.Fatalf("expected 3rd move to fail with ErrMaxMovesExceeded")
	}
	if !errors.Is(err, models.ErrMaxMovesExceeded) {
		t.Errorf("expected ErrMaxMovesExceeded, got: %v", err)
	}
}

func TestConcurrentMoveLimit(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC()

	// Create a block that already has move_count = 1 (only 1 move remaining before limit of 2)
	b := &models.Block{
		Title:     "Concurrent Move Test Block",
		StartAt:   now.Add(1 * time.Hour),
		EndAt:     now.Add(2 * time.Hour),
		Status:    models.StatusPlanned,
		MoveCount: 1,
	}
	if err := repo.Create(ctx, 1, b); err != nil {
		t.Fatalf("failed to create block: %v", err)
	}

	const concurrency = 10
	var wg sync.WaitGroup
	var successCount int32
	var limitExceededCount int32

	wg.Add(concurrency)
	for i := 0; i < concurrency; i++ {
		slotOffset := time.Duration(i+3) * time.Hour
		go func(offset time.Duration) {
			defer wg.Done()
			_, err := repo.Move(ctx, 1, b.ID, now.Add(offset), now.Add(offset+time.Hour))
			if err == nil {
				atomic.AddInt32(&successCount, 1)
			} else if errors.Is(err, models.ErrMaxMovesExceeded) {
				atomic.AddInt32(&limitExceededCount, 1)
			} else {
				t.Errorf("unexpected error in concurrent move: %v", err)
			}
		}(slotOffset)
	}

	wg.Wait()

	// Exactly 1 request should have succeeded (moving from move_count 1 -> 2)
	if successCount != 1 {
		t.Errorf("expected exactly 1 success under concurrency, got %d", successCount)
	}

	// The remaining 9 requests must have been rejected atomically
	if limitExceededCount != concurrency-1 {
		t.Errorf("expected %d rejections, got %d", concurrency-1, limitExceededCount)
	}

	// Final verification in DB: move_count must be exactly 2
	finalBlock, err := repo.GetByID(ctx, 1, b.ID)
	if err != nil {
		t.Fatalf("failed to fetch final block: %v", err)
	}
	if finalBlock.MoveCount != 2 {
		t.Errorf("expected final move_count = 2, got %d", finalBlock.MoveCount)
	}
}

func TestEarlyReschedulingIsFree(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC()

	// Block scheduled 3 days into the future (>24h away)
	b := &models.Block{
		Title:     "Future Architecture Planning",
		StartAt:   now.Add(72 * time.Hour),
		EndAt:     now.Add(74 * time.Hour),
		Status:    models.StatusPlanned,
		MoveCount: 0,
	}
	if err := repo.Create(ctx, 1, b); err != nil {
		t.Fatalf("failed to create block: %v", err)
	}

	// Move 1 while >24h away: FREE, move_count remains 0
	m1, err := repo.Move(ctx, 1, b.ID, now.Add(75*time.Hour), now.Add(77*time.Hour))
	if err != nil {
		t.Fatalf("early move 1 failed: %v", err)
	}
	if m1.MoveCount != 0 {
		t.Errorf("expected move_count to remain 0 for early reschedule, got %d", m1.MoveCount)
	}

	// Move 2 while >24h away: FREE, move_count remains 0
	m2, err := repo.Move(ctx, 1, b.ID, now.Add(80*time.Hour), now.Add(82*time.Hour))
	if err != nil {
		t.Fatalf("early move 2 failed: %v", err)
	}
	if m2.MoveCount != 0 {
		t.Errorf("expected move_count to remain 0 for second early reschedule, got %d", m2.MoveCount)
	}

	// Now move block into a slot that is within 24 hours of now (e.g. 5 hours away)
	// That move itself was early (>24h from original 80h start), so move_count remains 0
	m3, err := repo.Move(ctx, 1, b.ID, now.Add(5*time.Hour), now.Add(7*time.Hour))
	if err != nil {
		t.Fatalf("move to today failed: %v", err)
	}
	if m3.MoveCount != 0 {
		t.Errorf("expected move_count to remain 0, got %d", m3.MoveCount)
	}

	// Now the block starts in 5 hours (<= 24h away). Moving it now counts against the limit!
	m4, err := repo.Move(ctx, 1, b.ID, now.Add(8*time.Hour), now.Add(10*time.Hour))
	if err != nil {
		t.Fatalf("late move 1 failed: %v", err)
	}
	if m4.MoveCount != 1 {
		t.Errorf("expected move_count = 1 for move within 24h, got %d", m4.MoveCount)
	}

	// Second late move: move_count goes 1 -> 2
	m5, err := repo.Move(ctx, 1, b.ID, now.Add(12*time.Hour), now.Add(14*time.Hour))
	if err != nil {
		t.Fatalf("late move 2 failed: %v", err)
	}
	if m5.MoveCount != 2 {
		t.Errorf("expected move_count = 2, got %d", m5.MoveCount)
	}

	// Third late move: MUST fail with ErrMaxMovesExceeded
	_, err = repo.Move(ctx, 1, b.ID, now.Add(15*time.Hour), now.Add(17*time.Hour))
	if err == nil {
		t.Fatalf("expected 3rd late move to fail with ErrMaxMovesExceeded")
	}
	if !errors.Is(err, models.ErrMaxMovesExceeded) {
		t.Errorf("expected ErrMaxMovesExceeded, got: %v", err)
	}
}

func TestDeleteBlockAtomicTombstone(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	templateRepo := repository.NewTemplateRepository(pool)
	blockRepo := repository.NewBlockRepository(pool)

	// Create a template
	tmpl := &models.Template{
		Title:     "Morning Workout",
		Weekdays:  []int{1},
		StartTime: "07:00",
		EndTime:   "08:00",
		Active:    true,
	}
	if err := templateRepo.Create(ctx, 1, tmpl); err != nil {
		t.Fatalf("failed to create template: %v", err)
	}

	// Insert a block linked to this template (>24h in future)
	tDate := "2026-11-23"
	now := time.Now().UTC()
	b := &models.Block{
		Title:        "Morning Workout",
		StartAt:      now.Add(48 * time.Hour),
		EndAt:        now.Add(49 * time.Hour),
		Status:       models.StatusPlanned,
		TemplateID:   &tmpl.ID,
		TemplateDate: &tDate,
	}
	if err := blockRepo.Create(ctx, 1, b); err != nil {
		t.Fatalf("failed to create block: %v", err)
	}

	// Delete block in one atomic transaction
	if err := blockRepo.Delete(ctx, 1, b.ID); err != nil {
		t.Fatalf("failed to delete block: %v", err)
	}

	// 1. Assert block no longer exists in blocks table
	_, err := blockRepo.GetByID(ctx, 1, b.ID)
	if !errors.Is(err, repository.ErrNotFound) {
		t.Errorf("expected ErrNotFound for deleted block, got: %v", err)
	}

	// 2. Assert tombstone was committed to template_skips in same transaction
	var count int
	err = pool.QueryRow(ctx, "SELECT COUNT(*) FROM template_skips WHERE template_id = $1 AND template_date = $2", tmpl.ID, tDate).Scan(&count)
	if err != nil {
		t.Fatalf("failed to query template_skips: %v", err)
	}
	if count != 1 {
		t.Errorf("expected 1 tombstone in template_skips, got %d", count)
	}
}

func TestBlockDeletionBoundary24Hours(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC()

	// 1. Past block (start_at = now - 2h) -> Delete must fail with ErrCannotDeleteNearOrPastBlock
	pastBlock := &models.Block{
		Title:   "Past Block",
		StartAt: now.Add(-2 * time.Hour),
		EndAt:   now.Add(-1 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, 1, pastBlock); err != nil {
		t.Fatalf("failed creating past block: %v", err)
	}
	ageBlock(t, pool, pastBlock.ID)
	err := repo.Delete(ctx, 1, pastBlock.ID)
	if !errors.Is(err, models.ErrCannotDeleteNearOrPastBlock) {
		t.Errorf("expected ErrCannotDeleteNearOrPastBlock for past block, got: %v", err)
	}

	// 2. Near block within 24 hours (start_at = now + 10h) -> Delete must fail
	nearBlock := &models.Block{
		Title:   "Imminent Block",
		StartAt: now.Add(10 * time.Hour),
		EndAt:   now.Add(11 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, 1, nearBlock); err != nil {
		t.Fatalf("failed creating near block: %v", err)
	}
	ageBlock(t, pool, nearBlock.ID)
	err = repo.Delete(ctx, 1, nearBlock.ID)
	if !errors.Is(err, models.ErrCannotDeleteNearOrPastBlock) {
		t.Errorf("expected ErrCannotDeleteNearOrPastBlock for imminent block, got: %v", err)
	}

	// 3. Exact 24-hour boundary (start_at = now + 24h) -> Delete must fail
	boundaryBlock := &models.Block{
		Title:   "Boundary Block",
		StartAt: now.Add(24 * time.Hour),
		EndAt:   now.Add(25 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, 1, boundaryBlock); err != nil {
		t.Fatalf("failed creating boundary block: %v", err)
	}
	ageBlock(t, pool, boundaryBlock.ID)
	err = repo.Delete(ctx, 1, boundaryBlock.ID)
	if !errors.Is(err, models.ErrCannotDeleteNearOrPastBlock) {
		t.Errorf("expected ErrCannotDeleteNearOrPastBlock at 24h boundary, got: %v", err)
	}

	// 4. Future block beyond 24 hours (start_at = now + 25h) -> Delete must succeed
	futureBlock := &models.Block{
		Title:   "Future Block Beyond 24h",
		StartAt: now.Add(25 * time.Hour),
		EndAt:   now.Add(26 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, 1, futureBlock); err != nil {
		t.Fatalf("failed creating future block: %v", err)
	}
	if err := repo.Delete(ctx, 1, futureBlock.ID); err != nil {
		t.Fatalf("expected future block > 24h to delete freely, got: %v", err)
	}

	// Verify block is deleted
	_, err = repo.GetByID(ctx, 1, futureBlock.ID)
	if !errors.Is(err, repository.ErrNotFound) {
		t.Errorf("expected ErrNotFound for deleted future block, got: %v", err)
	}
}

// ageBlock moves a block's created_at past the delete grace window.
func ageBlock(t *testing.T, pool *pgxpool.Pool, id int64) {
	t.Helper()
	if _, err := pool.Exec(context.Background(),
		`UPDATE blocks SET created_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, id); err != nil {
		t.Fatalf("failed ageing block: %v", err)
	}
}

func TestBlockDeleteGraceWindow(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC()

	// A past block created moments ago (a mistake) can be deleted.
	mistake := &models.Block{
		Title:   "Wrong day",
		StartAt: now.Add(-2 * time.Hour),
		EndAt:   now.Add(-1 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, 1, mistake); err != nil {
		t.Fatalf("failed creating block: %v", err)
	}
	if err := repo.Delete(ctx, 1, mistake.ID); err != nil {
		t.Fatalf("expected freshly created block to be deletable, got: %v", err)
	}

	// A template block gets no grace window, even when just created.
	var tplID int64
	if err := pool.QueryRow(ctx,
		`INSERT INTO block_templates (user_id, title, weekdays, start_time, end_time) VALUES (1, 'Routine', '{1,2,3,4,5,6,7}', '09:00', '10:00') RETURNING id`,
	).Scan(&tplID); err != nil {
		t.Fatalf("failed creating template: %v", err)
	}
	var templated int64
	if err := pool.QueryRow(ctx,
		`INSERT INTO blocks (user_id, title, start_at, end_at, template_id, template_date) VALUES (1, 'Routine', $1, $2, $3, $4::date) RETURNING id`,
		now.Add(1*time.Hour), now.Add(2*time.Hour), tplID, now.Format("2006-01-02"),
	).Scan(&templated); err != nil {
		t.Fatalf("failed creating template block: %v", err)
	}
	if err := repo.Delete(ctx, 1, templated); !errors.Is(err, models.ErrCannotDeleteNearOrPastBlock) {
		t.Errorf("expected template block to stay protected, got: %v", err)
	}
}

func TestUpdateRejectsTimeChange(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC()

	b := &models.Block{
		Title:   "Deep Work",
		StartAt: now.Add(2 * time.Hour),
		EndAt:   now.Add(3 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, 1, b); err != nil {
		t.Fatalf("failed to create block: %v", err)
	}

	// Rescheduling through Update must be refused so the move limit cannot be bypassed.
	moved := *b
	moved.StartAt = now.Add(5 * time.Hour)
	moved.EndAt = now.Add(6 * time.Hour)
	if err := repo.Update(ctx, 1, &moved); !errors.Is(err, models.ErrTimeChangeRequiresMove) {
		t.Fatalf("expected ErrTimeChangeRequiresMove, got %v", err)
	}

	// Editing other fields with unchanged times still works (round-tripped through the DB).
	stored, err := repo.GetByID(ctx, 1, b.ID)
	if err != nil {
		t.Fatalf("failed to reload block: %v", err)
	}
	stored.Title = "Deep Work: API design"
	stored.Note = "focus on auth"
	if err := repo.Update(ctx, 1, stored); err != nil {
		t.Fatalf("expected update with unchanged times to succeed, got %v", err)
	}

	after, err := repo.GetByID(ctx, 1, b.ID)
	if err != nil {
		t.Fatalf("failed to reload block: %v", err)
	}
	if after.Title != "Deep Work: API design" || after.Note != "focus on auth" {
		t.Errorf("expected title/note updated, got %q / %q", after.Title, after.Note)
	}
	if !after.StartAt.Equal(stored.StartAt) || after.MoveCount != 0 {
		t.Errorf("expected times and move_count untouched, got start=%v moves=%d", after.StartAt, after.MoveCount)
	}

	// Missing block still reports not found.
	missing := *stored
	missing.ID = 999999
	if err := repo.Update(ctx, 1, &missing); !errors.Is(err, repository.ErrNotFound) {
		t.Errorf("expected ErrNotFound for missing block, got %v", err)
	}
}

func TestSkipNoteStoredAndClearedOnUndo(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC()

	b := &models.Block{
		Title:   "Gym",
		StartAt: now.Add(-2 * time.Hour),
		EndAt:   now.Add(-1 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := repo.Create(ctx, 1, b); err != nil {
		t.Fatalf("failed creating block: %v", err)
	}

	reason := models.SkipReasonOther
	got, err := repo.UpdateStatus(ctx, 1, b.ID, models.StatusSkipped, &reason, "Friend's birthday dinner")
	if err != nil {
		t.Fatalf("skip failed: %v", err)
	}
	if got.SkipNote != "Friend's birthday dinner" {
		t.Errorf("expected skip note to be stored, got %q", got.SkipNote)
	}

	got, err = repo.UpdateStatus(ctx, 1, b.ID, models.StatusPlanned, nil, "ignored")
	if err != nil {
		t.Fatalf("undo failed: %v", err)
	}
	if got.SkipNote != "" || got.SkipReason != nil {
		t.Errorf("expected skip reason and note cleared on undo, got %v %q", got.SkipReason, got.SkipNote)
	}
}
