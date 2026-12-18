package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/auth"
	"cadence/internal/config"
	"cadence/internal/database"
	"cadence/internal/models"
	"cadence/internal/repository"
)

func setupCmdTestDB(t *testing.T) (*pgxpool.Pool, func()) {
	t.Helper()
	if os.Getenv("SKIP_DB_TESTS") == "1" {
		t.Skip("skipping database test: SKIP_DB_TESTS=1 is set")
		return nil, nil
	}
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = "postgres://cadence:cadence@localhost:5432/cadence?sslmode=disable"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	adminPool, err := database.Connect(ctx, dbURL)
	if err != nil {
		t.Fatalf("database unavailable: %v", err)
	}
	schemaName := fmt.Sprintf("test_cmd_%d", time.Now().UnixNano())
	if _, err := adminPool.Exec(ctx, fmt.Sprintf("CREATE SCHEMA %s", schemaName)); err != nil {
		adminPool.Close()
		t.Fatalf("create schema: %v", err)
	}
	isoCfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		adminPool.Close()
		t.Fatal(err)
	}
	isoCfg.ConnConfig.RuntimeParams["search_path"] = schemaName
	isoPool, err := pgxpool.NewWithConfig(ctx, isoCfg)
	if err != nil {
		adminPool.Close()
		t.Fatal(err)
	}
	if err := database.RunMigrations(isoPool); err != nil {
		isoPool.Close()
		adminPool.Close()
		t.Fatal(err)
	}
	return isoPool, func() {
		isoPool.Close()
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanCancel()
		_, _ = adminPool.Exec(cleanCtx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
	}
}

func TestFreshInstallBootstrapAndReadiness(t *testing.T) {
	pool, cleanup := setupCmdTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	users := repository.NewUserRepository(pool)
	demos := repository.NewDemoRepository(pool)

	// Fresh install blocks startup when AllowPublicSignup=false.
	if err := checkServerAuthReadiness(ctx, &config.Config{AllowPublicSignup: false}, users, demos); err == nil {
		t.Fatalf("expected fresh unprovisioned DB to block private startup")
	}
	// Fresh install allows startup when AllowPublicSignup=true.
	if err := checkServerAuthReadiness(ctx, &config.Config{AllowPublicSignup: true}, users, demos); err != nil {
		t.Fatalf("expected fresh DB with AllowPublicSignup=true to start, got %v", err)
	}

	// BootstrapOwner claims user 1, preserving starter categories and settings.
	hash, err := auth.HashPassword(ctx, "bootstrap-secret-123")
	if err != nil {
		t.Fatal(err)
	}
	owner, err := users.BootstrapOwner(ctx, "elvin_local", "Elvin", hash)
	if err != nil {
		t.Fatalf("BootstrapOwner failed: %v", err)
	}
	if owner.ID != 1 || owner.Username != "elvin_local" {
		t.Fatalf("expected bootstrapped user 1, got %+v", owner)
	}

	if err := checkServerAuthReadiness(ctx, &config.Config{AllowPublicSignup: false}, users, demos); err != nil {
		t.Fatalf("expected bootstrapped DB to start, got %v", err)
	}

	// Second BootstrapOwner call refuses to overwrite existing provisioned account.
	if _, err := users.BootstrapOwner(ctx, "attacker", "Attacker", hash); !errors.Is(err, repository.ErrAlreadyBootstrapped) {
		t.Fatalf("expected ErrAlreadyBootstrapped, got %v", err)
	}
}

func TestFreshInstallAddUserDoesNotGetStuckOnSeededAdmin(t *testing.T) {
	pool, cleanup := setupCmdTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	users := repository.NewUserRepository(pool)
	demos := repository.NewDemoRepository(pool)
	hash, err := auth.HashPassword(ctx, "alice-secret-123")
	if err != nil {
		t.Fatal(err)
	}

	// Operator uses adduser instead of bootstrap/passwd on fresh DB.
	alice, err := users.CreateWithDefaults(ctx, "alice", "Alice", hash)
	if err != nil {
		t.Fatal(err)
	}
	if alice.ID == 1 {
		t.Fatalf("expected alice to get a new user id")
	}

	// Startup must NOT get stuck even though seeded user 1 ('admin') still has NULL password_hash.
	if err := checkServerAuthReadiness(ctx, &config.Config{AllowPublicSignup: false}, users, demos); err != nil {
		t.Fatalf("expected startup to succeed once a provisioned user exists, got %v", err)
	}
}

func TestLegacyUpgradeReadinessAndPasswdRevocation(t *testing.T) {
	pool, cleanup := setupCmdTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	users := repository.NewUserRepository(pool)
	sessions := repository.NewSessionRepository(pool)
	blocks := repository.NewBlockRepository(pool)
	demos := repository.NewDemoRepository(pool)

	// Simulate legacy DB where user 1 has blocks and an active session, but no password_hash yet.
	now := time.Now().UTC()
	if err := blocks.Create(ctx, 1, &models.Block{
		Title:   "Legacy Block",
		StartAt: now,
		EndAt:   now.Add(time.Hour),
		Status:  models.StatusPlanned,
	}); err != nil {
		t.Fatal(err)
	}
	if err := sessions.CreateWithCSRF(ctx, "legacy-sess-hash", "legacy-csrf", 1, time.Hour); err != nil {
		t.Fatal(err)
	}

	status, err := users.AuthReadiness(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if status.FreshSeededOnly {
		t.Fatalf("expected FreshSeededOnly=false when legacy user has activity")
	}
	if status.UsersWithPassword != 0 || len(status.UsersWithoutPassword) != 1 || status.UsersWithoutPassword[0] != "admin" {
		t.Fatalf("unexpected readiness status: %+v", status)
	}
	if err := checkServerAuthReadiness(ctx, &config.Config{AllowPublicSignup: false}, users, demos); err == nil {
		t.Fatalf("expected startup blocked until legacy owner sets a password")
	}

	// Provision password atomically via SetPasswordAndRevokeSessions (what `cadence passwd` does).
	hash, err := auth.HashPassword(ctx, "legacy-owner-new-pw")
	if err != nil {
		t.Fatal(err)
	}
	revoked, err := users.SetPasswordAndRevokeSessions(ctx, 1, hash)
	if err != nil || revoked != 1 {
		t.Fatalf("expected 1 session revoked, got %d (%v)", revoked, err)
	}
	if _, ok, _ := sessions.Validate(ctx, "legacy-sess-hash"); ok {
		t.Fatalf("expected legacy session to be invalidated")
	}
	if err := checkServerAuthReadiness(ctx, &config.Config{AllowPublicSignup: false}, users, demos); err != nil {
		t.Fatalf("expected startup ready after passwd, got %v", err)
	}
}

func TestDemoAndPrivateStartupMutualExclusivity(t *testing.T) {
	pool, cleanup := setupCmdTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	users := repository.NewUserRepository(pool)
	demos := repository.NewDemoRepository(pool)

	// Demo mode refuses uninitialized DB.
	if err := checkServerAuthReadiness(ctx, &config.Config{DemoMode: true}, users, demos); err == nil {
		t.Fatalf("expected DEMO_MODE=true without demo-init to fail startup")
	}

	// Initialize demo DB cleanly.
	if err := demos.InitDemoDB(ctx); err != nil {
		t.Fatalf("InitDemoDB: %v", err)
	}

	// Demo mode succeeds on demo-initialized DB.
	if err := checkServerAuthReadiness(ctx, &config.Config{DemoMode: true}, users, demos); err != nil {
		t.Fatalf("expected DEMO_MODE=true on initialized demo DB to succeed, got %v", err)
	}

	// Private mode refuses to boot on a demo-initialized DB.
	if err := checkServerAuthReadiness(ctx, &config.Config{DemoMode: false}, users, demos); err == nil {
		t.Fatalf("expected private mode to refuse demo-initialized DB")
	}
}
