package repository_test

import (
	"context"
	"errors"
	"testing"

	"cadence/internal/repository"
)

func TestUserRepository(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	users := repository.NewUserRepository(pool)

	owner, err := users.GetByUsername(ctx, "admin")
	if err != nil || owner.ID != 1 {
		t.Fatalf("expected seeded owner, got %+v, %v", owner, err)
	}

	// A new user starts with their own copy of the owner's categories and settings.
	u, err := users.Create(ctx, "partner", "Partner", "hash", 1)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	var ownerCats, copiedCats, ownerSettings, copiedSettings int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM categories WHERE user_id = 1`).Scan(&ownerCats)
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM categories WHERE user_id = $1`, u.ID).Scan(&copiedCats)
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM settings WHERE user_id = 1`).Scan(&ownerSettings)
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM settings WHERE user_id = $1`, u.ID).Scan(&copiedSettings)
	if ownerCats == 0 || copiedCats != ownerCats || copiedSettings != ownerSettings {
		t.Errorf("expected copies: categories %d/%d, settings %d/%d", copiedCats, ownerCats, copiedSettings, ownerSettings)
	}

	if _, err := users.Create(ctx, "partner", "", "hash", 0); !errors.Is(err, repository.ErrUsernameTaken) {
		t.Errorf("expected ErrUsernameTaken, got %v", err)
	}

	// Linking needs both users; a failed link changes nothing.
	if err := users.LinkPartners(ctx, 1, 9999); !errors.Is(err, repository.ErrNotFound) {
		t.Errorf("expected ErrNotFound linking a missing user, got %v", err)
	}
	if o, _ := users.GetByID(ctx, 1); o.PartnerID != nil {
		t.Errorf("failed link must not change the owner, got partner %v", *o.PartnerID)
	}
	if err := users.LinkPartners(ctx, 1, u.ID); err != nil {
		t.Fatalf("link: %v", err)
	}
	o, _ := users.GetByID(ctx, 1)
	p, _ := users.GetByID(ctx, u.ID)
	if o.PartnerID == nil || *o.PartnerID != u.ID || p.PartnerID == nil || *p.PartnerID != 1 {
		t.Errorf("expected a two-way partner link")
	}
	if err := users.LinkPartners(ctx, 1, 1); err == nil {
		t.Errorf("expected self-link to fail")
	}

	// Sessions remember whose they are.
	sessions := repository.NewSessionRepository(pool)
	if err := sessions.Create(ctx, "tokenhash", u.ID, 3600_000_000_000); err != nil {
		t.Fatal(err)
	}
	id, ok, err := sessions.Validate(ctx, "tokenhash")
	if err != nil || !ok || id != u.ID {
		t.Errorf("expected session of user %d, got %d %v %v", u.ID, id, ok, err)
	}
}
