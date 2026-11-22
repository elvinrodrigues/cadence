package repository_test

import (
	"context"
	"testing"
)

// TestMultiUserMigration checks the 000011 schema: existing data belongs to user 1,
// and uniqueness rules are per person rather than app-wide.
func TestMultiUserMigration(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	exec := func(sql string, args ...any) error {
		_, err := pool.Exec(ctx, sql, args...)
		return err
	}
	mustExec := func(sql string, args ...any) {
		t.Helper()
		if err := exec(sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	count := func(sql string, args ...any) int {
		t.Helper()
		var n int
		if err := pool.QueryRow(ctx, sql, args...).Scan(&n); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
		return n
	}

	// Seeded data from earlier migrations belongs to user 1.
	var username string
	if err := pool.QueryRow(ctx, `SELECT username FROM users WHERE id = 1`).Scan(&username); err != nil {
		t.Fatalf("user 1 missing: %v", err)
	}
	if count(`SELECT COUNT(*) FROM categories WHERE user_id <> 1`) != 0 || count(`SELECT COUNT(*) FROM categories`) == 0 {
		t.Fatalf("expected seeded categories to belong to user 1")
	}
	if count(`SELECT COUNT(*) FROM settings WHERE user_id <> 1`) != 0 || count(`SELECT COUNT(*) FROM settings`) == 0 {
		t.Fatalf("expected seeded settings to belong to user 1")
	}

	// A second user gets an id from the sequence (not 1) and can reuse per-person keys.
	var u2 int64
	if err := pool.QueryRow(ctx, `INSERT INTO users (username) VALUES ('partner') RETURNING id`).Scan(&u2); err != nil {
		t.Fatalf("create user 2: %v", err)
	}
	if u2 == 1 {
		t.Fatalf("expected a new id for user 2")
	}

	var catName, settingKey string
	if err := pool.QueryRow(ctx, `SELECT name FROM categories WHERE user_id = 1 LIMIT 1`).Scan(&catName); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT key FROM settings WHERE user_id = 1 LIMIT 1`).Scan(&settingKey); err != nil {
		t.Fatal(err)
	}
	mustExec(`INSERT INTO categories (user_id, name, color) VALUES ($1, $2, '#000000')`, u2, catName)
	if exec(`INSERT INTO categories (user_id, name, color) VALUES ($1, $2, '#000000')`, u2, catName) == nil {
		t.Errorf("expected duplicate category name for the same user to fail")
	}
	mustExec(`INSERT INTO settings (user_id, key, value) VALUES ($1, $2, 'x')`, u2, settingKey)

	sleep := `INSERT INTO sleep_logs (user_id, date, sleep_at, wake_at, quality) VALUES ($1, '2026-12-01', '2026-11-30T18:00:00Z', '2026-12-01T01:00:00Z', 4)`
	mustExec(sleep, int64(1))
	mustExec(sleep, u2)
	if exec(sleep, u2) == nil {
		t.Errorf("expected a second sleep log for the same user and day to fail")
	}

	review := `INSERT INTO daily_reviews (user_id, date, rating) VALUES ($1, '2026-12-01', 3)`
	mustExec(review, int64(1))
	mustExec(review, u2)

	// Each person can have one running block at a time.
	running := `INSERT INTO blocks (user_id, title, start_at, end_at, actual_start_at)
		VALUES ($1, 'Run', NOW(), NOW() + INTERVAL '1 hour', NOW())`
	mustExec(running, int64(1))
	mustExec(running, u2)
	if exec(running, u2) == nil {
		t.Errorf("expected a second running block for the same user to fail")
	}

	// Deleting a user removes all of their data and nothing else.
	mustExec(`DELETE FROM users WHERE id = $1`, u2)
	for _, table := range []string{"categories", "settings", "sleep_logs", "daily_reviews", "blocks"} {
		if n := count(`SELECT COUNT(*) FROM `+table+` WHERE user_id = $1`, u2); n != 0 {
			t.Errorf("expected %s rows of deleted user to be gone, got %d", table, n)
		}
		if n := count(`SELECT COUNT(*) FROM ` + table + ` WHERE user_id = 1`); n == 0 {
			t.Errorf("expected user 1 rows in %s to remain", table)
		}
	}
}
