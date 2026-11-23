package repository_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
)

func TestReactions(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	blocks := repository.NewBlockRepository(pool)
	reactions := repository.NewReactionRepository(pool)
	now := time.Now().UTC().Truncate(time.Minute)

	var partner, stranger int64
	if err := pool.QueryRow(ctx, `INSERT INTO users (username) VALUES ('react_partner') RETURNING id`).Scan(&partner); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO users (username) VALUES ('react_stranger') RETURNING id`).Scan(&stranger); err != nil {
		t.Fatal(err)
	}

	done := &models.Block{Title: "Done", StartAt: now.Add(-2 * time.Hour), EndAt: now.Add(-time.Hour), Status: models.StatusPlanned}
	planned := &models.Block{Title: "Planned", StartAt: now.Add(time.Hour), EndAt: now.Add(2 * time.Hour), Status: models.StatusPlanned}
	for _, b := range []*models.Block{done, planned} {
		if err := blocks.Create(ctx, 1, b); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := blocks.UpdateStatus(ctx, 1, done.ID, models.StatusDone, nil, ""); err != nil {
		t.Fatal(err)
	}

	// The partner reacts to user 1's done block; repeating is not a change, a new emoji is.
	if changed, err := reactions.Set(ctx, partner, 1, done.ID, "fire"); err != nil || !changed {
		t.Fatalf("first reaction: changed=%v err=%v", changed, err)
	}
	if changed, err := reactions.Set(ctx, partner, 1, done.ID, "fire"); err != nil || changed {
		t.Errorf("same reaction again: changed=%v err=%v", changed, err)
	}
	if changed, err := reactions.Set(ctx, partner, 1, done.ID, "heart"); err != nil || !changed {
		t.Errorf("new emoji: changed=%v err=%v", changed, err)
	}

	got, err := blocks.GetByID(ctx, 1, done.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Reactions) != 1 || got.Reactions[0].UserID != partner || got.Reactions[0].Emoji != "heart" {
		t.Errorf("block reactions = %+v", got.Reactions)
	}
	list, err := blocks.ListByRange(ctx, 1, now.Add(-3*time.Hour), now.Add(3*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range list {
		if b.ID == planned.ID && len(b.Reactions) != 0 {
			t.Errorf("planned block has reactions: %+v", b.Reactions)
		}
		if b.ID == done.ID && len(b.Reactions) != 1 {
			t.Errorf("listed done block reactions = %+v", b.Reactions)
		}
	}

	// Refused: planned blocks, your own block, a block that isn't the named owner's, unknown emoji.
	refusals := []struct {
		name                  string
		reactor, owner, block int64
		emoji                 string
		want                  error
	}{
		{"planned block", partner, 1, planned.ID, "fire", repository.ErrNotReactable},
		{"own block", 1, 1, done.ID, "fire", repository.ErrNotReactable},
		{"wrong owner", stranger, partner, done.ID, "fire", repository.ErrNotReactable},
		{"bad emoji", partner, 1, done.ID, "poop", repository.ErrInvalidReaction},
	}
	for _, c := range refusals {
		if _, err := reactions.Set(ctx, c.reactor, c.owner, c.block, c.emoji); !errors.Is(err, c.want) {
			t.Errorf("%s: want %v, got %v", c.name, c.want, err)
		}
	}

	// Delete removes only the reactor's own row.
	if err := reactions.Delete(ctx, stranger, 1, done.ID); err != nil {
		t.Fatal(err)
	}
	if got, _ := blocks.GetByID(ctx, 1, done.ID); len(got.Reactions) != 1 {
		t.Errorf("someone else's delete removed the reaction")
	}
	if err := reactions.Delete(ctx, partner, 1, done.ID); err != nil {
		t.Fatal(err)
	}
	if got, _ := blocks.GetByID(ctx, 1, done.ID); len(got.Reactions) != 0 {
		t.Errorf("reaction not deleted: %+v", got.Reactions)
	}

	// Reactions go with their block.
	if _, err := reactions.Set(ctx, partner, 1, done.ID, "clap"); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM blocks WHERE id = $1`, done.ID); err != nil {
		t.Fatal(err)
	}
	var n int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM block_reactions WHERE block_id = $1`, done.ID).Scan(&n)
	if n != 0 {
		t.Errorf("reactions survived their block: %d", n)
	}
}
