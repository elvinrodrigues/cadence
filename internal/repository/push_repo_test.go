package repository_test

import (
	"context"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/notify"
	"cadence/internal/repository"
)

func TestPushRepository(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	repo := repository.NewPushRepository(pool)

	sub := repository.PushSubscription{Endpoint: "https://fcm.googleapis.com/fcm/send/abc", P256dh: "key1", Auth: "auth1"}
	if err := repo.Subscribe(ctx, 1, sub, "test-agent"); err != nil {
		t.Fatalf("subscribe: %v", err)
	}
	sub.P256dh = "key2"
	if err := repo.Subscribe(ctx, 1, sub, "test-agent"); err != nil {
		t.Fatalf("re-subscribe: %v", err)
	}
	subs, err := repo.Subscriptions(ctx, 1)
	if err != nil || len(subs) != 1 || subs[0].P256dh != "key2" {
		t.Fatalf("expected one updated subscription, got %+v err=%v", subs, err)
	}

	// Claim is idempotent per key.
	first, _ := repo.Claim(ctx, "start:1:100")
	second, _ := repo.Claim(ctx, "start:1:100")
	if !first || second {
		t.Errorf("claim first=%v second=%v, want true then false", first, second)
	}

	// A delivery is recorded on the device.
	if err := repo.MarkDelivered(ctx, subs[0].ID); err != nil {
		t.Fatal(err)
	}
	devs, err := repo.Devices(ctx, 1)
	if err != nil || len(devs) != 1 || devs[0].LastSuccessAt == nil || devs[0].LastAttemptAt == nil || devs[0].LastError != "" {
		t.Fatalf("expected a recorded delivery, got %+v err=%v", devs, err)
	}
	if devs[0].EndpointID != repository.HashToken(subs[0].Endpoint) || devs[0].Host == "" {
		t.Errorf("device should carry the endpoint hash and host, got %+v", devs[0])
	}

	// Repeated failures are recorded with a reason, then remove the subscription.
	for i := 0; i < 4; i++ {
		_ = repo.MarkFailed(ctx, subs[0].ID, 5, "push service answered 500")
	}
	devs, _ = repo.Devices(ctx, 1)
	if len(devs) != 1 || devs[0].FailureCount != 4 || devs[0].LastFailureAt == nil || devs[0].LastError != "push service answered 500" {
		t.Fatalf("subscription removed too early or failure not recorded: %+v", devs)
	}
	if other, _ := repo.Devices(ctx, 2); len(other) != 0 {
		t.Errorf("another user must not see this device")
	}
	if err := repo.DeleteDevice(ctx, 2, subs[0].ID); err != repository.ErrNotFound {
		t.Errorf("another user must not delete this device, got %v", err)
	}
	_ = repo.MarkFailed(ctx, subs[0].ID, 5, "timeout")
	if left, _ := repo.Subscriptions(ctx, 1); len(left) != 0 {
		t.Errorf("subscription should be removed after 5 failures")
	}

	if err := repo.Unsubscribe(ctx, 1, "https://nope.example/x"); err != nil {
		t.Errorf("unsubscribing an unknown endpoint should be a no-op: %v", err)
	}
}

func TestVAPIDKeysAreStable(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	repo := repository.NewPushRepository(pool)

	k1, err := notify.LoadOrCreateKeys(ctx, repo)
	if err != nil || k1.Public == "" || k1.Private == "" {
		t.Fatalf("create keys: %+v err=%v", k1, err)
	}
	k2, err := notify.LoadOrCreateKeys(ctx, repo)
	if err != nil || k2 != k1 {
		t.Errorf("keys changed between loads: %v", err)
	}
}

func TestReminderInputs(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	repo := repository.NewPushRepository(pool)
	blocks := repository.NewBlockRepository(pool)
	tasks := repository.NewTaskRepository(pool)
	now := time.Now().UTC().Truncate(time.Minute)

	soon := &models.Block{Title: "Soon", StartAt: now.Add(3 * time.Minute), EndAt: now.Add(63 * time.Minute)}
	ending := &models.Block{Title: "Ending", StartAt: now.Add(-60 * time.Minute), EndAt: now.Add(-2 * time.Minute)}
	far := &models.Block{Title: "Far", StartAt: now.Add(5 * time.Hour), EndAt: now.Add(6 * time.Hour)}
	logged := &models.Block{Title: "Logged", Kind: models.KindLogged, StartAt: now.Add(-50 * time.Minute), EndAt: now.Add(-5 * time.Minute)}
	for _, b := range []*models.Block{soon, ending, far, logged} {
		if err := b.Validate(); err != nil {
			t.Fatalf("validate: %v", err)
		}
		if err := blocks.Create(ctx, 1, b); err != nil {
			t.Fatalf("create: %v", err)
		}
	}
	got, err := repo.PlannedBlocksAround(ctx, 1, now.Add(-15*time.Minute), now.Add(5*time.Minute))
	if err != nil {
		t.Fatalf("around: %v", err)
	}
	titles := map[string]bool{}
	for _, b := range got {
		titles[b.Title] = true
	}
	if !titles["Soon"] || !titles["Ending"] || titles["Far"] || titles["Logged"] {
		t.Errorf("unexpected reminder blocks: %v", titles)
	}

	today := "2026-11-23"
	for _, tk := range []models.Task{{Title: "due", DueDate: dateStr(today)}, {Title: "late", DueDate: dateStr("2026-11-20")}, {Title: "later", DueDate: dateStr("2026-12-01")}} {
		newTask(t, tasks, tk)
	}
	start, _ := time.Parse(time.RFC3339, "2026-11-22T18:30:00Z")
	_, _, _, due, overdue, err := repo.DayFacts(ctx, 1, today, start, start.Add(24*time.Hour))
	if err != nil || due != 1 || overdue != 1 {
		t.Errorf("due=%d overdue=%d err=%v, want 1 and 1", due, overdue, err)
	}
}
