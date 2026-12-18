package repository_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"cadence/internal/repository"
)

func TestDemoInitRefusesPersonalDataAndCreatesIsolatedVisitors(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	users := repository.NewUserRepository(pool)
	demos := repository.NewDemoRepository(pool)

	// 1. Database with a provisioned personal user refuses demo-init.
	if err := users.SetPassword(ctx, 1, "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"); err != nil {
		t.Fatal(err)
	}
	if err := demos.InitDemoDB(ctx); !errors.Is(err, repository.ErrPersonalDataPresent) {
		t.Fatalf("expected ErrPersonalDataPresent on DB with personal user, got %v", err)
	}

	// 2. Fresh DB without personal data initializes cleanly.
	pool2, cleanup2 := setupIsolatedTestDB(t)
	if pool2 == nil {
		return
	}
	defer cleanup2()
	demos2 := repository.NewDemoRepository(pool2)
	if err := demos2.InitDemoDB(ctx); err != nil {
		t.Fatalf("InitDemoDB on fresh DB failed: %v", err)
	}
	if ok, err := demos2.IsDemoInitialized(ctx); err != nil || !ok {
		t.Fatalf("expected IsDemoInitialized=true, got %v err=%v", ok, err)
	}
	if hasPersonal, err := demos2.HasPersonalUsers(ctx); err != nil || hasPersonal {
		t.Fatalf("expected zero personal users after demo-init, got %v err=%v", hasPersonal, err)
	}

	// 3. Two independent visitors get isolated accounts, partners, and seeded schedules.
	v1, p1, err := demos2.CreateDemoVisitor(ctx, time.Hour, 2)
	if err != nil {
		t.Fatalf("CreateDemoVisitor 1: %v", err)
	}
	v2, p2, err := demos2.CreateDemoVisitor(ctx, time.Hour, 2)
	if err != nil {
		t.Fatalf("CreateDemoVisitor 2: %v", err)
	}
	if v1.ID == v2.ID || p1.ID == p2.ID || v1.PartnerID == nil || *v1.PartnerID != p1.ID {
		t.Fatalf("expected distinct isolated visitor/partner pairs: v1=%+v v2=%+v", v1, v2)
	}

	// Capacity limit (maxVisitors = 2) rejects a 3rd visitor.
	if _, _, err := demos2.CreateDemoVisitor(ctx, time.Hour, 2); !errors.Is(err, repository.ErrDemoCapacityReached) {
		t.Fatalf("expected ErrDemoCapacityReached, got %v", err)
	}

	// Verify seeded multi-week blocks, targets, deadlines, and reset.
	var blockCount int
	_ = pool2.QueryRow(ctx, `SELECT COUNT(*) FROM blocks WHERE user_id = $1`, v1.ID).Scan(&blockCount)
	if blockCount < 50 {
		t.Errorf("expected multi-week seeded blocks for demo visitor, got %d", blockCount)
	}

	expiresAt, err := demos2.ResetDemoVisitor(ctx, v1.ID, time.Hour)
	if err != nil {
		t.Fatalf("ResetDemoVisitor failed: %v", err)
	}
	if time.Until(expiresAt) < 55*time.Minute {
		t.Fatalf("expected ResetDemoVisitor to extend expiry to ~1h, got %v", expiresAt)
	}

	// Expiry cleanup cascades expired demo visitor and partner rows.
	if _, err := pool2.Exec(ctx, `UPDATE users SET demo_expires_at = NOW() - INTERVAL '1 minute' WHERE id IN ($1, $2)`, v1.ID, p1.ID); err != nil {
		t.Fatal(err)
	}
	deleted, err := demos2.CleanupExpired(ctx)
	if err != nil || deleted != 2 {
		t.Fatalf("expected 2 expired demo rows cleaned up, got %d err=%v", deleted, err)
	}
	var remaining int
	_ = pool2.QueryRow(ctx, `SELECT COUNT(*) FROM blocks WHERE user_id = $1`, v1.ID).Scan(&remaining)
	if remaining != 0 {
		t.Errorf("expected cascade delete of visitor 1 blocks, got %d", remaining)
	}
}

func TestDemoCapacityConcurrentLimit(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	demos := repository.NewDemoRepository(pool)
	if err := demos.InitDemoDB(ctx); err != nil {
		t.Fatalf("InitDemoDB: %v", err)
	}

	const maxVisitors = 3
	const attempts = 10

	startCh := make(chan struct{})
	type result struct {
		uid int64
		err error
	}
	results := make(chan result, attempts)

	var wg sync.WaitGroup
	for i := 0; i < attempts; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startCh
			v, _, err := demos.CreateDemoVisitor(ctx, time.Hour, maxVisitors)
			var uid int64
			if v != nil {
				uid = v.ID
			}
			results <- result{uid: uid, err: err}
		}()
	}

	close(startCh)
	wg.Wait()
	close(results)

	var succeeded, capacityRejected int
	for res := range results {
		switch {
		case res.err == nil:
			succeeded++
		case errors.Is(res.err, repository.ErrDemoCapacityReached):
			capacityRejected++
		default:
			t.Fatalf("unexpected concurrent CreateDemoVisitor error: %v", res.err)
		}
	}

	if succeeded != maxVisitors || capacityRejected != attempts-maxVisitors {
		t.Fatalf("concurrent capacity breach: succeeded=%d rejected=%d (expected %d succeeded, %d rejected)", succeeded, capacityRejected, maxVisitors, attempts-maxVisitors)
	}

	var activeVisitors, totalDemoUsers int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM users WHERE is_demo = true AND username LIKE 'demo_v_%' AND demo_expires_at > NOW()`).Scan(&activeVisitors); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM users WHERE is_demo = true`).Scan(&totalDemoUsers); err != nil {
		t.Fatal(err)
	}
	if activeVisitors != maxVisitors || totalDemoUsers != maxVisitors*2 {
		t.Fatalf("expected %d active visitors and %d total demo accounts (visitors + partners), got visitors=%d total=%d", maxVisitors, maxVisitors*2, activeVisitors, totalDemoUsers)
	}
}
