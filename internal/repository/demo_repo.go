package repository

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/models"
	"cadence/internal/timezone"
)

var (
	ErrPersonalDataPresent = errors.New("database contains personal users or data")
	ErrDemoNotInitialized  = errors.New("demo database is not initialized")
	ErrDemoCapacityReached = errors.New("demo capacity reached; please try again shortly")
)

const demoInitializedKey = "demo_initialized"

type DemoRepository struct {
	pool *pgxpool.Pool
}

func NewDemoRepository(pool *pgxpool.Pool) *DemoRepository {
	return &DemoRepository{pool: pool}
}

func randomDemoSuffix() (string, error) {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// IsDemoInitialized reports whether app_secrets marks this database as an initialized demo DB.
func (r *DemoRepository) IsDemoInitialized(ctx context.Context) (bool, error) {
	var val string
	err := r.pool.QueryRow(ctx, `SELECT value FROM app_secrets WHERE key = $1`, demoInitializedKey).Scan(&val)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, nil
		}
		return false, fmt.Errorf("failed to check demo_initialized: %w", err)
	}
	return val == "true", nil
}

// HasPersonalUsers reports whether any non-demo user exists in users.
func (r *DemoRepository) HasPersonalUsers(ctx context.Context) (bool, error) {
	var exists bool
	err := r.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM users WHERE is_demo = false)`).Scan(&exists)
	if err != nil {
		return false, fmt.Errorf("failed to check personal users: %w", err)
	}
	return exists, nil
}

// InitDemoDB explicitly initializes an empty database for demo mode.
// Refuses if any personal users, passwords, or non-demo records exist.
func (r *DemoRepository) InitDemoDB(ctx context.Context) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	var nonSeededUsers int
	if err := tx.QueryRow(ctx, `
		SELECT COUNT(*) FROM users
		WHERE is_demo = false
		  AND (id <> 1 OR (password_hash IS NOT NULL AND password_hash <> '') OR username <> 'admin')
	`).Scan(&nonSeededUsers); err != nil {
		return fmt.Errorf("failed to inspect users: %w", err)
	}
	if nonSeededUsers > 0 {
		return ErrPersonalDataPresent
	}

	var activityCount int
	if err := tx.QueryRow(ctx, `
		SELECT (
			(SELECT COUNT(*) FROM blocks) +
			(SELECT COUNT(*) FROM tasks) +
			(SELECT COUNT(*) FROM block_templates) +
			(SELECT COUNT(*) FROM habits) +
			(SELECT COUNT(*) FROM sleep_logs) +
			(SELECT COUNT(*) FROM daily_reviews) +
			(SELECT COUNT(*) FROM weekly_ai_reviews) +
			(SELECT COUNT(*) FROM deadlines) +
			(SELECT COUNT(*) FROM push_subscriptions) +
			(SELECT COUNT(*) FROM sessions) +
			(SELECT COUNT(*) FROM invitations) +
			(SELECT COUNT(*) FROM partner_invitations)
		)
	`).Scan(&activityCount); err != nil {
		return fmt.Errorf("failed to inspect activity: %w", err)
	}
	if activityCount > 0 {
		return ErrPersonalDataPresent
	}

	// Remove the unused private seeded 'admin' row so zero personal users exist in the demo DB.
	if _, err := tx.Exec(ctx, `DELETE FROM users WHERE id = 1 AND is_demo = false AND (password_hash IS NULL OR password_hash = '')`); err != nil {
		return fmt.Errorf("failed to clear seeded private user: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO app_secrets (key, value) VALUES ($1, 'true')
		ON CONFLICT (key) DO UPDATE SET value = 'true'
	`, demoInitializedKey); err != nil {
		return fmt.Errorf("failed to mark demo_initialized: %w", err)
	}

	return tx.Commit(ctx)
}

// CleanupExpired deletes expired temporary demo accounts (cascading all child rows).
func (r *DemoRepository) CleanupExpired(ctx context.Context) (int64, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("failed to begin demo cleanup: %w", err)
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':demo_capacity'))`); err != nil {
		return 0, fmt.Errorf("failed to acquire demo capacity lock: %w", err)
	}
	tag, err := tx.Exec(ctx, `DELETE FROM users WHERE is_demo = true AND demo_expires_at <= NOW()`)
	if err != nil {
		return 0, fmt.Errorf("failed to clean expired demo accounts: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("failed to commit demo cleanup: %w", err)
	}
	return tag.RowsAffected(), nil
}

// CreateDemoVisitor creates an isolated temporary demo visitor and linked synthetic partner,
// seeded with realistic study schedules and multi-week history in Asia/Kolkata.
func (r *DemoRepository) CreateDemoVisitor(ctx context.Context, ttl time.Duration, maxVisitors int) (*models.User, *models.User, error) {
	if maxVisitors <= 0 {
		return nil, nil, ErrDemoCapacityReached
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	// Serialize cleanup + capacity check + visitor creation across concurrent requests.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':demo_capacity'))`); err != nil {
		return nil, nil, fmt.Errorf("failed to acquire demo capacity lock: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM users WHERE is_demo = true AND demo_expires_at <= NOW()`); err != nil {
		return nil, nil, fmt.Errorf("failed to clean expired demo accounts: %w", err)
	}

	var activeVisitors int
	if err := tx.QueryRow(ctx, `
		SELECT COUNT(*) FROM users
		WHERE is_demo = true AND username LIKE 'demo_v_%' AND demo_expires_at > NOW()
	`).Scan(&activeVisitors); err != nil {
		return nil, nil, fmt.Errorf("failed to check demo capacity: %w", err)
	}
	if activeVisitors >= maxVisitors {
		return nil, nil, ErrDemoCapacityReached
	}

	suffix, err := randomDemoSuffix()
	if err != nil {
		return nil, nil, fmt.Errorf("failed to generate demo id: %w", err)
	}
	expiresAt := time.Now().UTC().Truncate(time.Second).Add(ttl)

	visitor, err := scanUser(tx.QueryRow(ctx, `
		INSERT INTO users (username, display_name, password_hash, is_demo, demo_expires_at)
		VALUES ($1, 'Demo Student', NULL, true, $2)
		RETURNING `+userColumns,
		"demo_v_"+suffix, expiresAt,
	))
	if err != nil {
		return nil, nil, err
	}

	partner, err := scanUser(tx.QueryRow(ctx, `
		INSERT INTO users (username, display_name, password_hash, partner_id, is_demo, demo_expires_at)
		VALUES ($1, 'Maya', NULL, $2, true, $3)
		RETURNING `+userColumns,
		"demo_p_"+suffix, visitor.ID, expiresAt,
	))
	if err != nil {
		return nil, nil, err
	}

	if _, err := tx.Exec(ctx, `UPDATE users SET partner_id = $1 WHERE id = $2`, partner.ID, visitor.ID); err != nil {
		return nil, nil, fmt.Errorf("failed to link demo partner: %w", err)
	}
	visitor.PartnerID = &partner.ID

	if err := seedDemoPair(ctx, tx, visitor.ID, partner.ID, suffix, time.Now()); err != nil {
		return nil, nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, nil, fmt.Errorf("failed to commit demo visitor: %w", err)
	}
	return visitor, partner, nil
}

// ResetDemoVisitor wipes and re-seeds the visitor's and demo partner's synthetic data
// while keeping their session active and refreshing expiry consistently across users and sessions.
func (r *DemoRepository) ResetDemoVisitor(ctx context.Context, visitorID int64, ttl time.Duration) (time.Time, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return time.Time{}, fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	var partnerID *int64
	var isDemo bool
	if err := tx.QueryRow(ctx, `
		SELECT is_demo, partner_id FROM users WHERE id = $1 FOR UPDATE
	`, visitorID).Scan(&isDemo, &partnerID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return time.Time{}, ErrNotFound
		}
		return time.Time{}, fmt.Errorf("failed to load demo visitor: %w", err)
	}
	if !isDemo || partnerID == nil {
		return time.Time{}, ErrNotFound
	}

	if _, err := tx.Exec(ctx, `SELECT id FROM users WHERE id IN ($1, $2) ORDER BY id FOR UPDATE`, visitorID, *partnerID); err != nil {
		return time.Time{}, fmt.Errorf("failed to lock demo accounts: %w", err)
	}

	for _, table := range []string{
		"blocks",
		"tasks",
		"block_templates",
		"habits",
		"sleep_logs",
		"daily_reviews",
		"weekly_ai_reviews",
		"deadlines",
		"push_subscriptions",
		"categories",
		"settings",
	} {
		if _, err := tx.Exec(ctx, `DELETE FROM `+table+` WHERE user_id IN ($1, $2)`, visitorID, *partnerID); err != nil {
			return time.Time{}, fmt.Errorf("failed to reset %s: %w", table, err)
		}
	}

	expiresAt := time.Now().UTC().Truncate(time.Second).Add(ttl)
	if _, err := tx.Exec(ctx, `UPDATE users SET demo_expires_at = $1, updated_at = NOW() WHERE id IN ($2, $3) AND is_demo = true`, expiresAt, visitorID, *partnerID); err != nil {
		return time.Time{}, fmt.Errorf("failed to extend demo expiry: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE sessions SET expires_at = $1 WHERE user_id = $2`, expiresAt, visitorID); err != nil {
		return time.Time{}, fmt.Errorf("failed to extend demo session expiry: %w", err)
	}

	suffix, err := randomDemoSuffix()
	if err != nil {
		return time.Time{}, err
	}
	if err := seedDemoPair(ctx, tx, visitorID, *partnerID, suffix, time.Now()); err != nil {
		return time.Time{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return time.Time{}, fmt.Errorf("failed to commit demo reset: %w", err)
	}
	return expiresAt, nil
}

// DeleteDemoVisitorPair immediately deletes a temporary demo visitor and their linked synthetic partner
// (used on demo logout / exit so freed slots become available immediately).
func (r *DemoRepository) DeleteDemoVisitorPair(ctx context.Context, visitorID int64) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin demo delete: %w", err)
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':demo_capacity'))`); err != nil {
		return fmt.Errorf("failed to acquire demo capacity lock: %w", err)
	}

	var partnerID *int64
	var isDemo bool
	if err := tx.QueryRow(ctx, `SELECT is_demo, partner_id FROM users WHERE id = $1 FOR UPDATE`, visitorID).Scan(&isDemo, &partnerID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return fmt.Errorf("failed to inspect demo user: %w", err)
	}
	if !isDemo {
		return nil
	}

	if partnerID != nil {
		if _, err := tx.Exec(ctx, `SELECT id FROM users WHERE id IN ($1, $2) ORDER BY id FOR UPDATE`, visitorID, *partnerID); err != nil {
			return fmt.Errorf("failed to lock demo pair: %w", err)
		}
		if _, err := tx.Exec(ctx, `DELETE FROM users WHERE is_demo = true AND id IN ($1, $2)`, visitorID, *partnerID); err != nil {
			return fmt.Errorf("failed to delete demo pair: %w", err)
		}
	} else {
		if _, err := tx.Exec(ctx, `DELETE FROM users WHERE is_demo = true AND id = $1`, visitorID); err != nil {
			return fmt.Errorf("failed to delete demo visitor: %w", err)
		}
	}

	return tx.Commit(ctx)
}

func seedDemoPair(ctx context.Context, tx pgx.Tx, visitorID, partnerID int64, suffix string, now time.Time) error {
	if err := seedDefaultUserResources(ctx, tx, visitorID); err != nil {
		return err
	}
	if err := seedDefaultUserResources(ctx, tx, partnerID); err != nil {
		return err
	}

	// Keep seeded multi-week schedule deterministic unless the visitor toggles auto-apply.
	for _, uid := range []int64{visitorID, partnerID} {
		if _, err := tx.Exec(ctx, `
			INSERT INTO settings (user_id, key, value) VALUES
				($1, 'auto_apply_templates', 'false'),
				($1, 'quiet_start', '23:00'),
				($1, 'quiet_end', '06:15'),
				($1, 'notify_reactions', 'true')
			ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value
		`, uid); err != nil {
			return fmt.Errorf("failed to set demo settings: %w", err)
		}
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO settings (user_id, key, value) VALUES ($1, 'target_wake', '07:00')
		ON CONFLICT (user_id, key) DO UPDATE SET value = '07:00'
	`, partnerID); err != nil {
		return err
	}

	// Synthetic example reminder device (never delivered externally; push delivery is disabled in demo mode).
	if _, err := tx.Exec(ctx, `
		INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, last_success_at)
		VALUES ($1, $2, 'demo_p256dh_key', 'demo_auth', 'Chrome · Android (Demo Simulated)', NOW() - INTERVAL '2 hours')
	`, visitorID, "https://demo.invalid/push/"+suffix); err != nil {
		return fmt.Errorf("failed to seed demo reminder device: %w", err)
	}

	// Load category IDs by name for both visitor and partner.
	loadCats := func(uid int64) (map[string]int64, error) {
		rows, err := tx.Query(ctx, `SELECT id, name FROM categories WHERE user_id = $1`, uid)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		out := map[string]int64{}
		for rows.Next() {
			var id int64
			var name string
			if err := rows.Scan(&id, &name); err != nil {
				return nil, err
			}
			out[name] = id
		}
		return out, rows.Err()
	}
	vCats, err := loadCats(visitorID)
	if err != nil {
		return err
	}
	pCats, err := loadCats(partnerID)
	if err != nil {
		return err
	}

	// Weekly goals on key categories.
	for name, targetMin := range map[string]int{
		"DSA":             600,
		"Projects":        480,
		"CS fundamentals": 360,
		"Health":          210,
	} {
		if cid, ok := vCats[name]; ok {
			if _, err := tx.Exec(ctx, `UPDATE categories SET weekly_target_min = $1 WHERE id = $2`, targetMin, cid); err != nil {
				return err
			}
		}
	}

	// Current IST time and local midnight.
	nowIST := now.In(timezone.KolkataLocation)
	todayIST := time.Date(nowIST.Year(), nowIST.Month(), nowIST.Day(), 0, 0, 0, 0, timezone.KolkataLocation)
	todayStr := todayIST.Format("2006-01-02")

	// Tasks (today focus + backlog + completed).
	var dsaTaskID, projTaskID int64
	if err := tx.QueryRow(ctx, `
		INSERT INTO tasks (user_id, title, notes, category_id, status, priority, due_date, estimate_min, focus_date)
		VALUES ($1, 'Solve 4 graph shortest-path problems', 'Dijkstra + 0-1 BFS + Bellman-Ford edge cases', $2, 'open', 1, $3, 90, $3)
		RETURNING id
	`, visitorID, vCats["DSA"], todayStr).Scan(&dsaTaskID); err != nil {
		return err
	}
	if err := tx.QueryRow(ctx, `
		INSERT INTO tasks (user_id, title, notes, category_id, status, priority, due_date, estimate_min, focus_date)
		VALUES ($1, 'Finish API rate-limiter integration tests', 'Cover burst + reset behavior', $2, 'open', 1, $3, 120, $3)
		RETURNING id
	`, visitorID, vCats["Projects"], todayIST.AddDate(0, 0, 2).Format("2006-01-02")).Scan(&projTaskID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO tasks (user_id, title, notes, category_id, status, priority, due_date, estimate_min, focus_date, done_at) VALUES
			($1, 'Revise OS page replacement notes', 'LRU vs Clock summary', $2, 'open', 2, $4, 45, $3, NULL),
			($1, 'Read Raft consensus section 5', 'Focus on leader election safety', $5, 'open', 2, $6, 60, NULL, NULL),
			($1, 'Write DBMS normalization cheat sheet', 'BCNF and 3NF examples', $7, 'done', 3, $3, 45, NULL, NOW() - INTERVAL '1 day')
	`, visitorID, vCats["CS fundamentals"], todayStr, todayIST.AddDate(0, 0, 3).Format("2006-01-02"), vCats["Courses"], todayIST.AddDate(0, 0, 5).Format("2006-01-02"), vCats["College"]); err != nil {
		return err
	}

	// Upcoming deadlines / countdowns.
	if _, err := tx.Exec(ctx, `
		INSERT INTO deadlines (user_id, title, date, category_id) VALUES
			($1, 'DSA Mock Contest', $2, $3),
			($1, 'Systems Midsem Exam', $4, $5),
			($1, 'Backend Portfolio Demo', $6, $7)
	`, visitorID,
		todayIST.AddDate(0, 0, 4).Format("2006-01-02"), vCats["DSA"],
		todayIST.AddDate(0, 0, 10).Format("2006-01-02"), vCats["CS fundamentals"],
		todayIST.AddDate(0, 0, 18).Format("2006-01-02"), vCats["Projects"],
	); err != nil {
		return err
	}

	// Recurring block templates.
	if _, err := tx.Exec(ctx, `
		INSERT INTO block_templates (user_id, title, category_id, weekdays, start_time, end_time, active) VALUES
			($1, 'Morning DSA Practice', $2, ARRAY[1,2,3,4,5], '07:00', '08:30', true),
			($1, 'Core Project Sprint', $3, ARRAY[1,3,5], '14:00', '16:00', true),
			($1, 'Evening Run & Mobility', $4, ARRAY[2,4,6], '17:30', '18:15', true)
	`, visitorID, vCats["DSA"], vCats["Projects"], vCats["Health"]); err != nil {
		return err
	}

	// Habits + 14 days of habit logs.
	var hIDs []int64
	for _, name := range []string{"1 DSA problem before noon", "30 min movement", "No doomscrolling after 22:00"} {
		var hid int64
		if err := tx.QueryRow(ctx, `INSERT INTO habits (user_id, name, active) VALUES ($1, $2, true) RETURNING id`, visitorID, name).Scan(&hid); err != nil {
			return err
		}
		hIDs = append(hIDs, hid)
	}
	for d := 1; d <= 14; d++ {
		day := todayIST.AddDate(0, 0, -d).Format("2006-01-02")
		for idx, hid := range hIDs {
			done := (d+idx)%4 != 0
			if _, err := tx.Exec(ctx, `INSERT INTO habit_logs (habit_id, date, done) VALUES ($1, $2, $3)`, hid, day, done); err != nil {
				return err
			}
		}
	}

	// Previous 23 days of realistic study history, sleep logs, and daily reviews.
	for d := 1; d <= 23; d++ {
		day := todayIST.AddDate(0, 0, -d)
		dayStr := day.Format("2006-01-02")
		istAt := func(h, m int) time.Time {
			return time.Date(day.Year(), day.Month(), day.Day(), h, m, 0, 0, timezone.KolkataLocation).UTC()
		}

		// Sleep log & daily review for the past 14 days.
		if d <= 14 {
			sleepAt := time.Date(day.Year(), day.Month(), day.Day()-1, 23, 25+(d%25), 0, 0, timezone.KolkataLocation).UTC()
			wakeAt := istAt(6, 30+(d%20))
			quality := 3 + (d % 3)
			if _, err := tx.Exec(ctx, `
				INSERT INTO sleep_logs (user_id, date, sleep_at, wake_at, quality)
				VALUES ($1, $2, $3, $4, $5)
			`, visitorID, dayStr, sleepAt, wakeAt, quality); err != nil {
				return err
			}

			rating := 4
			wins := "Completed morning DSA and core project sprint."
			misses := "Shortened evening revision after dinner."
			if d%4 == 0 {
				rating = 3
				wins = "Recovered afternoon focus block."
				misses = "Overran morning lab prep and skipped extra reading."
			}
			if _, err := tx.Exec(ctx, `
				INSERT INTO daily_reviews (user_id, date, rating, wins, misses, count_unresolved, closed_at)
				VALUES ($1, $2, $3, $4, $5, 0, $6)
			`, visitorID, dayStr, rating, wins, misses, istAt(22, 15)); err != nil {
				return err
			}
		}

		// 4 blocks per past day across focus, essential, skipped, and logged leisure.
		s1, e1 := istAt(7, 0), istAt(8, 30)
		if _, err := tx.Exec(ctx, `
			INSERT INTO blocks (user_id, title, category_id, start_at, end_at, actual_start_at, actual_end_at, status, kind)
			VALUES ($1, 'DSA: Graphs & DP', $2, $3, $4, $3, $4, 'done', 'planned')
		`, visitorID, vCats["DSA"], s1, e1); err != nil {
			return err
		}

		s2, e2 := istAt(9, 15), istAt(10, 45)
		var b2ID int64
		if d%3 == 0 {
			if err := tx.QueryRow(ctx, `
				INSERT INTO blocks (user_id, title, category_id, start_at, end_at, status, skip_reason, skip_note, kind)
				VALUES ($1, 'CS Fundamentals: Networking', $2, $3, $4, 'skipped', 'overran', 'Morning DSA debugging took longer than planned', 'planned')
				RETURNING id
			`, visitorID, vCats["CS fundamentals"], s2, e2).Scan(&b2ID); err != nil {
				return err
			}
		} else {
			if err := tx.QueryRow(ctx, `
				INSERT INTO blocks (user_id, title, category_id, start_at, end_at, actual_start_at, actual_end_at, status, kind)
				VALUES ($1, 'CS Fundamentals: OS & DBMS', $2, $3, $4, $3, $4, 'done', 'planned')
				RETURNING id
			`, visitorID, vCats["CS fundamentals"], s2, e2).Scan(&b2ID); err != nil {
				return err
			}
		}

		s3, e3 := istAt(14, 0), istAt(16, 0)
		st3 := "done"
		if d%5 == 0 {
			st3 = "partial"
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO blocks (user_id, title, category_id, start_at, end_at, actual_start_at, actual_end_at, status, kind)
			VALUES ($1, 'Projects: Cadence Backend', $2, $3, $4, $3, $5, $6, 'planned')
		`, visitorID, vCats["Projects"], s3, e3, s3.Add(95*time.Minute), st3); err != nil {
			return err
		}

		// Logged Health or Courses block
		s4, e4 := istAt(18, 0), istAt(19, 0)
		cat4 := vCats["Health"]
		title4 := "Evening Run"
		if d%2 == 1 {
			cat4 = vCats["Courses"]
			title4 = "Distributed Systems Lecture"
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO blocks (user_id, title, category_id, start_at, end_at, status, kind)
			VALUES ($1, $2, $3, $4, $5, 'done', 'logged')
		`, visitorID, title4, cat4, s4, e4); err != nil {
			return err
		}

		if d == 1 && st3 == "done" {
			// Seed one partner reaction from Maya on yesterday's block.
			_, _ = tx.Exec(ctx, `INSERT INTO block_reactions (block_id, user_id, emoji) VALUES ($1, $2, 'fire') ON CONFLICT DO NOTHING`, b2ID, partnerID)
		}
	}

	// Today's schedule (anchored relative to nowIST so completed/skipped blocks are in the past
	// and planned blocks are upcoming regardless of the hour in Asia/Kolkata).
	minToday := func(h, m int) time.Time {
		return time.Date(todayIST.Year(), todayIST.Month(), todayIST.Day(), h, m, 0, 0, timezone.KolkataLocation)
	}
	var todayDoneBlockID int64
	if nowIST.Hour() >= 9 {
		bStart := minToday(6, 45).UTC()
		bEnd := minToday(8, 15).UTC()
		if err := tx.QueryRow(ctx, `
			INSERT INTO blocks (user_id, title, category_id, task_id, start_at, end_at, actual_start_at, actual_end_at, status, kind)
			VALUES ($1, 'DSA: Shortest Paths & BFS', $2, $3, $4, $5, $4, $5, 'done', 'planned')
			RETURNING id
		`, visitorID, vCats["DSA"], dsaTaskID, bStart, bEnd).Scan(&todayDoneBlockID); err != nil {
			return err
		}
		_, _ = tx.Exec(ctx, `INSERT INTO block_reactions (block_id, user_id, emoji) VALUES ($1, $2, 'clap')`, todayDoneBlockID, partnerID)

		if nowIST.Hour() >= 11 {
			skipS, skipE := minToday(9, 0).UTC(), minToday(10, 15).UTC()
			if _, err := tx.Exec(ctx, `
				INSERT INTO blocks (user_id, title, category_id, start_at, end_at, status, skip_reason, skip_note, kind)
				VALUES ($1, 'College: Compiler Lab Notes', $2, $3, $4, 'skipped', 'priorities_changed', 'Switched to finishing graph problem set first', 'planned')
			`, visitorID, vCats["College"], skipS, skipE); err != nil {
				return err
			}
		}

		if nowIST.Hour() >= 14 {
			midS, midE := minToday(11, 15).UTC(), minToday(12, 45).UTC()
			if _, err := tx.Exec(ctx, `
				INSERT INTO blocks (user_id, title, category_id, start_at, end_at, actual_start_at, actual_end_at, status, kind)
				VALUES ($1, 'CS Fundamentals: OS Virtual Memory', $2, $3, $4, $3, $4, 'done', 'planned')
			`, visitorID, vCats["CS fundamentals"], midS, midE); err != nil {
				return err
			}
			lunchS, lunchE := minToday(13, 0).UTC(), minToday(13, 45).UTC()
			if _, err := tx.Exec(ctx, `
				INSERT INTO blocks (user_id, title, category_id, start_at, end_at, status, kind)
				VALUES ($1, 'Lunch & Walk', $2, $3, $4, 'done', 'logged')
			`, visitorID, vCats["Meals"], lunchS, lunchE); err != nil {
				return err
			}
		}
	}

	// Upcoming planned blocks later today (always > nowIST, before 23:15 IST).
	nextSlot := nowIST.Truncate(30 * time.Minute).Add(30 * time.Minute)
	if nextSlot.Before(minToday(9, 0)) {
		nextSlot = minToday(9, 0)
	}
	addUpcoming := func(title string, catID int64, taskID *int64, dur time.Duration) error {
		end := nextSlot.Add(dur)
		dayEnd := minToday(23, 15)
		if !end.After(dayEnd) && nextSlot.Day() == todayIST.Day() {
			if _, err := tx.Exec(ctx, `
				INSERT INTO blocks (user_id, title, category_id, task_id, start_at, end_at, status, kind)
				VALUES ($1, $2, $3, $4, $5, $6, 'planned', 'planned')
			`, visitorID, title, catID, taskID, nextSlot.UTC(), end.UTC()); err != nil {
				return err
			}
			nextSlot = end.Add(30 * time.Minute)
		}
		return nil
	}
	if err := addUpcoming("Projects: API Rate-Limiter Sprint", vCats["Projects"], &projTaskID, 90*time.Minute); err != nil {
		return err
	}
	if err := addUpcoming("Health: 5k Run & Stretch", vCats["Health"], nil, 45*time.Minute); err != nil {
		return err
	}
	if err := addUpcoming("Courses: Distributed Consensus", vCats["Courses"], nil, 75*time.Minute); err != nil {
		return err
	}

	// Today's sleep log for the visitor.
	if _, err := tx.Exec(ctx, `
		INSERT INTO sleep_logs (user_id, date, sleep_at, wake_at, quality)
		VALUES ($1, $2, $3, $4, 4)
	`, visitorID, todayStr, minToday(0, 0).Add(-30*time.Minute).UTC(), minToday(6, 30).UTC()); err != nil {
		return err
	}

	// Seed Maya (sample partner) with today's completed + planned blocks, one private block,
	// and a couple of open tasks so Partner View + Reactions work out of the box.
	pDoneStart := minToday(7, 15).UTC()
	pDoneEnd := minToday(8, 45).UTC()
	if !pDoneEnd.Before(now.UTC()) {
		// If very early morning IST, place completed block yesterday so Maya always has a finished block to react to.
		pDoneStart = minToday(7, 15).AddDate(0, 0, -1).UTC()
		pDoneEnd = minToday(8, 45).AddDate(0, 0, -1).UTC()
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO blocks (user_id, title, category_id, start_at, end_at, actual_start_at, actual_end_at, status, kind)
		VALUES ($1, 'System Design: Caching & Sharding', $2, $3, $4, $3, $4, 'done', 'planned')
	`, partnerID, pCats["CS fundamentals"], pDoneStart, pDoneEnd); err != nil {
		return err
	}

	pNext := nowIST.Truncate(30 * time.Minute).Add(30 * time.Minute)
	if pNext.Before(minToday(10, 0)) {
		pNext = minToday(10, 0)
	}
	if pNext.Add(90*time.Minute).Before(minToday(23, 0)) && pNext.Day() == todayIST.Day() {
		if _, err := tx.Exec(ctx, `
			INSERT INTO blocks (user_id, title, category_id, start_at, end_at, status, kind) VALUES
				($1, 'Portfolio Case Study Draft', $2, $3, $4, 'planned', 'planned'),
				($1, 'Therapy & Journaling', $5, $6, $7, 'planned', 'planned')
		`, partnerID, pCats["Projects"], pNext.UTC(), pNext.Add(90*time.Minute).UTC(),
			pCats["Private"], pNext.Add(120*time.Minute).UTC(), pNext.Add(165*time.Minute).UTC()); err != nil {
			return err
		}
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO tasks (user_id, title, category_id, status, priority, focus_date) VALUES
			($1, 'Review SQL indexing patterns', $2, 'open', 1, $3),
			($1, 'Prepare mock behavioral stories', $4, 'open', 2, $3)
	`, partnerID, pCats["CS fundamentals"], todayStr, pCats["Internship"]); err != nil {
		return err
	}

	return nil
}
