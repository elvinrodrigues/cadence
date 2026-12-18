package repository_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/golang-migrate/migrate/v4"
	migratepgx "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"golang.org/x/crypto/bcrypt"

	"cadence/internal/auth"
	"cadence/internal/database"
	"cadence/internal/repository"
	"cadence/migrations"
)

func TestMigration000017UpgradeAndRollbackPreservesUserData(t *testing.T) {
	if os.Getenv("SKIP_DB_TESTS") == "1" {
		t.Skip("skipping database test: SKIP_DB_TESTS=1 is set")
	}
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = "postgres://cadence:cadence@localhost:5432/cadence?sslmode=disable"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	adminPool, err := database.Connect(ctx, dbURL)
	if err != nil {
		t.Fatalf("database unavailable: %v", err)
	}
	defer adminPool.Close()

	schemaName := fmt.Sprintf("test_mig17_%d", time.Now().UnixNano())
	if _, err := adminPool.Exec(ctx, fmt.Sprintf("CREATE SCHEMA %s", schemaName)); err != nil {
		t.Fatal(err)
	}
	defer func() {
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanCancel()
		_, _ = adminPool.Exec(cleanCtx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
	}()

	isoCfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		t.Fatal(err)
	}
	isoCfg.ConnConfig.RuntimeParams["search_path"] = schemaName
	pool, err := pgxpool.NewWithConfig(ctx, isoCfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	newMigrator := func() (*migrate.Migrate, *sql.DB) {
		db := stdlib.OpenDBFromPool(pool)
		src, err := iofs.New(migrations.FS, ".")
		if err != nil {
			t.Fatal(err)
		}
		drv, err := migratepgx.WithInstance(db, &migratepgx.Config{})
		if err != nil {
			t.Fatal(err)
		}
		m, err := migrate.NewWithInstance("iofs", src, "pgx", drv)
		if err != nil {
			t.Fatal(err)
		}
		return m, db
	}

	// Step 1: Migrate to 16 (pre-account-security state).
	m, db := newMigrator()
	if err := m.Migrate(16); err != nil {
		t.Fatalf("migrate to 16: %v", err)
	}
	m.Close()
	db.Close()

	// Seed existing user password hash and partner link using real synthetic bcrypt hashes on schema v16.
	initialBcrypt, err := bcrypt.GenerateFromPassword([]byte("legacy-synth-pass-1"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	partnerBcrypt, err := bcrypt.GenerateFromPassword([]byte("legacy-partner-pass-2"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	users := repository.NewUserRepository(pool)
	if err := users.SetPassword(ctx, 1, string(initialBcrypt)); err != nil {
		t.Fatal(err)
	}
	var p2ID int64
	if err := pool.QueryRow(ctx, `INSERT INTO users (username, display_name, password_hash) VALUES ('partner_legacy', 'Partner', $1) RETURNING id`, string(partnerBcrypt)).Scan(&p2ID); err != nil {
		t.Fatal(err)
	}
	if err := users.LinkPartners(ctx, 1, p2ID); err != nil {
		t.Fatal(err)
	}

	// Step 2: Upgrade to latest (18).
	m, db = newMigrator()
	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		t.Fatalf("migrate up: %v", err)
	}
	m.Close()
	db.Close()

	// Verify existing credentials, IDs, and partner links are untouched, and legacy bcrypt verifies cleanly.
	u1, err := users.GetByID(ctx, 1)
	if err != nil || u1.PasswordHash != string(initialBcrypt) || u1.PartnerID == nil || *u1.PartnerID != p2ID {
		t.Fatalf("upgrade modified user 1 unexpectedly: %+v (%v)", u1, err)
	}
	if ok, needsRehash, err := auth.VerifyPassword(ctx, u1.PasswordHash, "legacy-synth-pass-1"); err != nil || !ok || !needsRehash {
		t.Fatalf("expected legacy bcrypt password to authenticate and flag rehash, ok=%v rehash=%v err=%v", ok, needsRehash, err)
	}

	// Simulate an upgraded Argon2id password on the new release; prove old bcrypt verifier rejects it.
	argonHash, err := auth.HashPassword(ctx, "upgraded-synth-pass-1")
	if err != nil {
		t.Fatal(err)
	}
	if err := users.SetPassword(ctx, 1, argonHash); err != nil {
		t.Fatal(err)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(argonHash), []byte("upgraded-synth-pass-1")); err == nil {
		t.Fatalf("expected legacy bcrypt verifier to reject Argon2id hash")
	}

	// Step 3: Roll back to 16 and verify user data still intact, then restore real bcrypt hash and authenticate.
	m, db = newMigrator()
	if err := m.Migrate(16); err != nil {
		t.Fatalf("rollback to 16: %v", err)
	}
	m.Close()
	db.Close()

	var pwAfter string
	var partnerAfter *int64
	if err := pool.QueryRow(ctx, `SELECT COALESCE(password_hash, ''), partner_id FROM users WHERE id = 1`).Scan(&pwAfter, &partnerAfter); err != nil {
		t.Fatal(err)
	}
	if pwAfter != argonHash || partnerAfter == nil || *partnerAfter != p2ID {
		t.Fatalf("rollback modified user 1 unexpectedly: pw=%q partner=%v", pwAfter, partnerAfter)
	}
	rollbackBcrypt, err := bcrypt.GenerateFromPassword([]byte("rollback-synth-pass-1"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	if err := users.SetPassword(ctx, 1, string(rollbackBcrypt)); err != nil {
		t.Fatalf("restore bcrypt hash on rollback: %v", err)
	}
	var storedRollbackHash string
	if err := pool.QueryRow(ctx, `SELECT password_hash FROM users WHERE id = 1`).Scan(&storedRollbackHash); err != nil {
		t.Fatal(err)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(storedRollbackHash), []byte("rollback-synth-pass-1")); err != nil {
		t.Fatalf("expected legacy bcrypt verifier to authenticate rolled-back password: %v", err)
	}
	var exists bool
	if err := pool.QueryRow(ctx, `SELECT to_regclass($1) IS NOT NULL`, schemaName+".invitations").Scan(&exists); err != nil || exists {
		t.Fatalf("expected invitations table dropped on rollback, exists=%v err=%v", exists, err)
	}
}
