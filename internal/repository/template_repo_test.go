package repository_test

import (
	"context"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

func TestApplyTemplatesIdempotencyAndFutureOnly(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	templateRepo := repository.NewTemplateRepository(pool)
	blockRepo := repository.NewBlockRepository(pool)

	// Create a template that runs on weekdays Monday(1) and Sunday(7)
	t1 := &models.Template{
		Title:     "System Design Deep Dive",
		Weekdays:  []int{1, 7}, // Monday and Sunday
		StartTime: "10:00",
		EndTime:   "11:30",
		Active:    true,
	}
	if err := templateRepo.Create(ctx, 1, t1); err != nil {
		t.Fatalf("failed to create template: %v", err)
	}

	// Pick next Monday in Asia/Kolkata
	nowKolkata := time.Now().In(timezone.KolkataLocation)
	curWeekday := models.TimeWeekdayToCadenceDay(nowKolkata.Weekday())
	daysUntilNextMonday := (8 - curWeekday) % 7
	if daysUntilNextMonday == 0 {
		daysUntilNextMonday = 7
	}
	// Target a future week (> 24 hours away so blocks can be deleted freely)
	nextMonday := nowKolkata.AddDate(0, 0, daysUntilNextMonday+7)
	weekStartStr := nextMonday.Format("2006-01-02")

	nowUTC := time.Now().UTC()

	// 1. First Apply: Should generate 2 blocks (Monday and Sunday of next week)
	created1, err := templateRepo.ApplyTemplates(ctx, 1, weekStartStr, nowUTC)
	if err != nil {
		t.Fatalf("ApplyTemplates error: %v", err)
	}
	if created1 != 2 {
		t.Fatalf("expected 2 blocks generated for Mon + Sun, got %d", created1)
	}

	// 2. Second Apply: Must be idempotent (0 new blocks created)
	created2, err := templateRepo.ApplyTemplates(ctx, 1, weekStartStr, nowUTC)
	if err != nil {
		t.Fatalf("second ApplyTemplates error: %v", err)
	}
	if created2 != 0 {
		t.Fatalf("expected 0 blocks on re-apply (idempotency check), got %d", created2)
	}

	// 3. Move one of the generated blocks: re-apply MUST NOT create a duplicate
	weekStartUTC, weekEndUTC, _ := timezone.DayBoundsKolkata(weekStartStr)
	// Query the whole 7-day week
	weekBlocks, err := blockRepo.ListByRange(ctx, 1, weekStartUTC, weekEndUTC.AddDate(0, 0, 6))
	if err != nil {
		t.Fatalf("failed to list week blocks: %v", err)
	}
	if len(weekBlocks) != 2 {
		t.Fatalf("expected 2 blocks in week range, got %d", len(weekBlocks))
	}

	monBlock := weekBlocks[0]
	// Move it forward 2 hours
	newStart := monBlock.StartAt.Add(2 * time.Hour)
	newEnd := monBlock.EndAt.Add(2 * time.Hour)
	movedBlock, err := blockRepo.Move(ctx, 1, monBlock.ID, newStart, newEnd)
	if err != nil {
		t.Fatalf("failed to move generated block: %v", err)
	}
	if movedBlock.MoveCount != 0 { // >24h early reschedule is free
		t.Errorf("expected move_count = 0, got %d", movedBlock.MoveCount)
	}

	// Re-apply again after moving: MUST STILL NOT create a duplicate!
	created3, err := templateRepo.ApplyTemplates(ctx, 1, weekStartStr, nowUTC)
	if err != nil {
		t.Fatalf("third ApplyTemplates error: %v", err)
	}
	if created3 != 0 {
		t.Fatalf("moving generated block must not cause duplicate on re-apply; got %d new blocks", created3)
	}

	// 4. Test Template Deletion:
	// Mark Sunday block as done
	sunBlock := weekBlocks[1]
	_, err = blockRepo.UpdateStatus(ctx, 1, sunBlock.ID, models.StatusDone, nil, "")
	if err != nil {
		t.Fatalf("failed to mark sunBlock done: %v", err)
	}

	// Delete the template:
	// monBlock is future planned -> should be deleted!
	// sunBlock is done -> should be preserved with template_id set to NULL!
	if err := templateRepo.Delete(ctx, 1, t1.ID); err != nil {
		t.Fatalf("failed to delete template: %v", err)
	}

	// Verify monBlock is deleted
	_, err = blockRepo.GetByID(ctx, 1, monBlock.ID)
	if err != repository.ErrNotFound {
		t.Errorf("expected future planned block to be deleted on template delete, got %v", err)
	}

	// Verify sunBlock is preserved
	keptSunBlock, err := blockRepo.GetByID(ctx, 1, sunBlock.ID)
	if err != nil {
		t.Fatalf("expected done block to be preserved, got %v", err)
	}
	if keptSunBlock.TemplateID != nil {
		t.Errorf("expected template_id to be NULL on preserved block, got %v", keptSunBlock.TemplateID)
	}
	if keptSunBlock.Status != models.StatusDone {
		t.Errorf("expected status done, got %s", keptSunBlock.Status)
	}
}

func TestDeleteGeneratedBlockAndReapply(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	templateRepo := repository.NewTemplateRepository(pool)
	blockRepo := repository.NewBlockRepository(pool)

	// Create a template for Wednesday (3)
	tmpl := &models.Template{
		Title:     "Algorithms Practice",
		Weekdays:  []int{3},
		StartTime: "14:00",
		EndTime:   "15:30",
		Active:    true,
	}
	if err := templateRepo.Create(ctx, 1, tmpl); err != nil {
		t.Fatalf("failed to create template: %v", err)
	}

	// Target next week
	nowKolkata := time.Now().In(timezone.KolkataLocation)
	curWeekday := models.TimeWeekdayToCadenceDay(nowKolkata.Weekday())
	daysUntilNextMonday := (8 - curWeekday) % 7
	if daysUntilNextMonday == 0 {
		daysUntilNextMonday = 7
	}
	// Target a future week (> 24 hours away so blocks can be deleted freely)
	nextMonday := nowKolkata.AddDate(0, 0, daysUntilNextMonday+7)
	weekStartStr := nextMonday.Format("2006-01-02")
	nowUTC := time.Now().UTC()

	// Apply templates
	created, err := templateRepo.ApplyTemplates(ctx, 1, weekStartStr, nowUTC)
	if err != nil {
		t.Fatalf("ApplyTemplates error: %v", err)
	}
	if created != 1 {
		t.Fatalf("expected 1 block created, got %d", created)
	}

	// Query the generated block
	weekStartUTC, weekEndUTC, _ := timezone.DayBoundsKolkata(weekStartStr)
	blocks, err := blockRepo.ListByRange(ctx, 1, weekStartUTC, weekEndUTC.AddDate(0, 0, 6))
	if err != nil {
		t.Fatalf("ListByRange error: %v", err)
	}
	if len(blocks) != 1 {
		t.Fatalf("expected 1 block, got %d", len(blocks))
	}
	genBlock := blocks[0]

	// User deletes the generated block
	if err := blockRepo.Delete(ctx, 1, genBlock.ID); err != nil {
		t.Fatalf("failed to delete generated block: %v", err)
	}

	// Re-apply templates for the same week
	reapplied, err := templateRepo.ApplyTemplates(ctx, 1, weekStartStr, nowUTC)
	if err != nil {
		t.Fatalf("re-ApplyTemplates error: %v", err)
	}
	if reapplied != 0 {
		t.Fatalf("expected 0 blocks created on re-apply after deletion tombstone, got %d", reapplied)
	}

	// Assert it does not reappear
	blocksAfter, err := blockRepo.ListByRange(ctx, 1, weekStartUTC, weekEndUTC.AddDate(0, 0, 6))
	if err != nil {
		t.Fatalf("ListByRange error: %v", err)
	}
	if len(blocksAfter) != 0 {
		t.Fatalf("deleted template block must not reappear on re-apply; found %d blocks", len(blocksAfter))
	}
}
