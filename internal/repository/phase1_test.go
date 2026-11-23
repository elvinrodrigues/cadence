package repository_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
)

func TestSeededCategoriesHaveTypes(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	cats, err := repository.NewCategoryRepository(pool).List(context.Background(), 1)
	if err != nil {
		t.Fatalf("list categories: %v", err)
	}
	byName := map[string]models.Category{}
	for _, c := range cats {
		byName[c.Name] = c
	}

	want := map[string]string{
		"DSA": "focus", "Projects": "focus", "CS fundamentals": "focus", "Courses": "focus",
		"College": "focus", "Internship": "focus", "Gaming": "leisure", "Wasted": "waste",
		"Social media": "waste", "Friends": "social", "Private": "social", "Rest": "rest", "Health": "essential",
	}
	for name, typ := range want {
		c, ok := byName[name]
		if !ok {
			t.Errorf("expected seeded category %q", name)
			continue
		}
		if c.Type != typ {
			t.Errorf("category %q: type = %q, want %q", name, c.Type, typ)
		}
	}
	if _, ok := byName["Study/DSA"]; ok {
		t.Errorf("Study/DSA should have been renamed to DSA")
	}
	if !byName["Private"].Private {
		t.Errorf("Private category should be marked private")
	}
	if !byName["Personal"].Archived {
		t.Errorf("Personal should be archived")
	}
	// Archived categories sort last.
	if last := cats[len(cats)-1]; !last.Archived {
		t.Errorf("expected archived category last, got %q", last.Name)
	}
}

func TestCategoryCreateDuplicateAndDeleteInUse(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	catRepo := repository.NewCategoryRepository(pool)
	blockRepo := repository.NewBlockRepository(pool)

	c := &models.Category{Name: "Reading", Color: "#123456", Type: models.CategoryLeisure}
	if err := catRepo.Create(ctx, 1, c); err != nil {
		t.Fatalf("create: %v", err)
	}
	got, err := catRepo.GetByID(ctx, 1, c.ID)
	if err != nil || got.Type != models.CategoryLeisure {
		t.Fatalf("expected leisure category, got %+v err=%v", got, err)
	}

	dup := &models.Category{Name: "Reading", Color: "#654321", Type: models.CategoryFocus}
	if err := catRepo.Create(ctx, 1, dup); !errors.Is(err, repository.ErrDuplicateName) {
		t.Errorf("expected ErrDuplicateName, got %v", err)
	}

	// Unused category deletes.
	unused := &models.Category{Name: "Temp", Color: "#000000", Type: models.CategoryRest}
	if err := catRepo.Create(ctx, 1, unused); err != nil {
		t.Fatalf("create unused: %v", err)
	}
	if err := catRepo.Delete(ctx, 1, unused.ID); err != nil {
		t.Errorf("expected unused category to delete, got %v", err)
	}

	// Category with a block must be archived instead.
	now := time.Now().UTC()
	b := &models.Block{Title: "Read a chapter", CategoryID: &c.ID, StartAt: now.Add(48 * time.Hour), EndAt: now.Add(49 * time.Hour)}
	if err := b.Validate(); err != nil {
		t.Fatalf("validate: %v", err)
	}
	if err := blockRepo.Create(ctx, 1, b); err != nil {
		t.Fatalf("create block: %v", err)
	}
	if err := catRepo.Delete(ctx, 1, c.ID); !errors.Is(err, repository.ErrCategoryInUse) {
		t.Errorf("expected ErrCategoryInUse, got %v", err)
	}
	if err := catRepo.Delete(ctx, 1, 999999); !errors.Is(err, repository.ErrNotFound) {
		t.Errorf("expected ErrNotFound for missing category, got %v", err)
	}

	c.Archived = true
	if err := catRepo.Update(ctx, 1, c); err != nil {
		t.Fatalf("archive: %v", err)
	}
	got, _ = catRepo.GetByID(ctx, 1, c.ID)
	if !got.Archived {
		t.Errorf("expected category archived")
	}
}

func TestLoggedBlockRules(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	repo := repository.NewBlockRepository(pool)
	now := time.Now().UTC()

	var gamingID int64
	if err := pool.QueryRow(ctx, "SELECT id FROM categories WHERE name = 'Gaming'").Scan(&gamingID); err != nil {
		t.Fatalf("find Gaming: %v", err)
	}

	// Logged in the past: status forced to done, kind stored, category type joined.
	b := &models.Block{
		Title: "Played Valorant", CategoryID: &gamingID, Kind: models.KindLogged,
		Status: models.StatusPlanned, StartAt: now.Add(-3 * time.Hour), EndAt: now.Add(-1 * time.Hour),
	}
	if err := b.Validate(); err != nil {
		t.Fatalf("validate: %v", err)
	}
	if b.Status != models.StatusDone {
		t.Fatalf("logged block status = %q, want done", b.Status)
	}
	if err := b.CheckLoggedTiming(now); err != nil {
		t.Fatalf("past logged block rejected: %v", err)
	}
	if err := repo.Create(ctx, 1, b); err != nil {
		t.Fatalf("create logged: %v", err)
	}
	got, err := repo.GetByID(ctx, 1, b.ID)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.Kind != models.KindLogged || got.CategoryType == nil || *got.CategoryType != models.CategoryLeisure {
		t.Errorf("unexpected logged block: kind=%q type=%v", got.Kind, got.CategoryType)
	}
	if got.CategoryPrivate == nil || *got.CategoryPrivate {
		t.Errorf("expected category_private=false, got %v", got.CategoryPrivate)
	}

	// Logged blocks never count as debt.
	debt, err := repo.GetDebtCount(ctx, 1, now)
	if err != nil || debt != 0 {
		t.Errorf("expected no debt, got %d err=%v", debt, err)
	}

	// Times of a logged block can be corrected through Update.
	got.StartAt = now.Add(-4 * time.Hour)
	got.EndAt = now.Add(-2 * time.Hour)
	if err := repo.Update(ctx, 1, got); err != nil {
		t.Fatalf("update logged times: %v", err)
	}
	// ...but not into the future.
	future := *got
	future.EndAt = now.Add(time.Hour)
	if err := repo.Update(ctx, 1, &future); !errors.Is(err, models.ErrLoggedInFuture) {
		t.Errorf("expected ErrLoggedInFuture, got %v", err)
	}

	// Status changes and moves are planned-only.
	if _, err := repo.UpdateStatus(ctx, 1, b.ID, models.StatusSkipped, strPtr(models.SkipReasonTired), ""); !errors.Is(err, models.ErrLoggedBlock) {
		t.Errorf("expected ErrLoggedBlock from UpdateStatus, got %v", err)
	}
	if _, err := repo.Move(ctx, 1, b.ID, now.Add(time.Hour), now.Add(2*time.Hour)); !errors.Is(err, models.ErrLoggedBlock) {
		t.Errorf("expected ErrLoggedBlock from Move, got %v", err)
	}

	// Logged blocks can be deleted even though they are in the past.
	if err := repo.Delete(ctx, 1, b.ID); err != nil {
		t.Errorf("expected logged block delete to succeed, got %v", err)
	}

	// The database itself refuses a logged block that is not done.
	_, err = pool.Exec(ctx, `INSERT INTO blocks (title, start_at, end_at, status, skip_reason, kind)
		VALUES ('bad', $1, $2, 'skipped', 'tired', 'logged')`, now.Add(-2*time.Hour), now.Add(-time.Hour))
	if err == nil {
		t.Errorf("expected chk_blocks_logged_done to reject a skipped logged block")
	}
}

func TestLoggedTimingTolerance(t *testing.T) {
	now := time.Now().UTC()
	b := models.Block{Kind: models.KindLogged, StartAt: now.Add(-time.Hour), EndAt: now.Add(time.Minute)}
	if err := b.CheckLoggedTiming(now); err != nil {
		t.Errorf("1 minute ahead should be tolerated, got %v", err)
	}
	b.EndAt = now.Add(10 * time.Minute)
	if err := b.CheckLoggedTiming(now); !errors.Is(err, models.ErrLoggedInFuture) {
		t.Errorf("expected ErrLoggedInFuture, got %v", err)
	}
	planned := models.Block{Kind: models.KindPlanned, StartAt: now, EndAt: now.Add(time.Hour)}
	if err := planned.CheckLoggedTiming(now); err != nil {
		t.Errorf("planned blocks are not subject to the logged timing rule, got %v", err)
	}
	bad := models.Block{Title: "x", Kind: "other", StartAt: now, EndAt: now.Add(time.Hour)}
	if err := bad.Validate(); !errors.Is(err, models.ErrInvalidKind) {
		t.Errorf("expected ErrInvalidKind, got %v", err)
	}
}

func strPtr(s string) *string { return &s }
