package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/database"
	"cadence/internal/handlers"
	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

func setupBlocksTestDB(t *testing.T) (*pgxpool.Pool, func()) {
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
		t.Fatalf("database is unavailable: %v (set SKIP_DB_TESTS=1 to override)", err)
		return nil, nil
	}

	schemaName := fmt.Sprintf("test_blocks_%d", time.Now().UnixNano())
	_, err = adminPool.Exec(ctx, fmt.Sprintf("CREATE SCHEMA %s", schemaName))
	if err != nil {
		adminPool.Close()
		t.Fatalf("failed to create schema: %v", err)
	}

	isoConfig, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		adminPool.Close()
		t.Fatalf("failed to parse db config: %v", err)
	}
	isoConfig.ConnConfig.RuntimeParams["search_path"] = schemaName

	isoPool, err := pgxpool.NewWithConfig(ctx, isoConfig)
	if err != nil {
		adminPool.Close()
		t.Fatalf("failed to connect to isolated schema: %v", err)
	}

	if err := database.RunMigrations(isoPool); err != nil {
		isoPool.Close()
		adminPool.Close()
		t.Fatalf("failed to run migrations: %v", err)
	}

	cleanup := func() {
		isoPool.Close()
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanCancel()
		_, _ = adminPool.Exec(cleanCtx, fmt.Sprintf("DROP SCHEMA IF EXISTS %s CASCADE", schemaName))
		adminPool.Close()
	}

	return isoPool, cleanup
}

func TestWeekEndpointMidWeekDateAlignment(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	blockRepo := repository.NewBlockRepository(pool)
	settingsRepo := repository.NewSettingsRepository(pool)
	handler := handlers.NewBlockHandler(blockRepo, settingsRepo)

	// Create a block on Thursday, 2026-11-19 (09:00 - 10:30 IST)
	thursdayKolkata := "2026-11-19"
	startUTC, _, _ := timezone.DayBoundsKolkata(thursdayKolkata)
	block := &models.Block{
		Title:   "Mid-week Architecture Review",
		StartAt: startUTC.Add(3*time.Hour + 30*time.Minute), // 09:00 IST
		EndAt:   startUTC.Add(5 * time.Hour),                // 10:30 IST
		Status:  models.StatusPlanned,
	}
	if err := blockRepo.Create(ctx, 1, block); err != nil {
		t.Fatalf("failed to create block: %v", err)
	}

	// Mid-week dates to test:
	// Wednesday 2026-11-18, Thursday 2026-11-19, Saturday 2026-11-21, Sunday 2026-11-22
	testDates := []string{"2026-11-18", "2026-11-19", "2026-11-21", "2026-11-22"}

	for _, dateQuery := range testDates {
		req := asOwner(httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/blocks/week?date=%s", dateQuery), nil))
		rr := httptest.NewRecorder()
		handler.Week(rr, req)

		if rr.Code != http.StatusOK {
			t.Fatalf("expected 200 OK for date %s, got %d: %s", dateQuery, rr.Code, rr.Body.String())
		}

		var res struct {
			WeekStart  string  `json:"week_start"`
			WeekEnd    string  `json:"week_end"`
			AwakeHours float64 `json:"awake_hours"`
			Days       []struct {
				Date   string         `json:"date"`
				Blocks []models.Block `json:"blocks"`
			} `json:"days"`
		}

		if err := json.NewDecoder(rr.Body).Decode(&res); err != nil {
			t.Fatalf("failed to decode response for date %s: %v", dateQuery, err)
		}

		// Assert week bounds: Monday 2026-11-16 to Sunday 2026-11-22
		if res.WeekStart != "2026-11-16" {
			t.Errorf("for query date %s: expected week_start '2026-11-16', got %s", dateQuery, res.WeekStart)
		}
		if res.WeekEnd != "2026-11-22" {
			t.Errorf("for query date %s: expected week_end '2026-11-22', got %s", dateQuery, res.WeekEnd)
		}
		if len(res.Days) != 7 {
			t.Fatalf("for query date %s: expected 7 days, got %d", dateQuery, len(res.Days))
		}

		// Days must be strictly Monday (index 0) to Sunday (index 6)
		expectedDays := []string{
			"2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19",
			"2026-11-20", "2026-11-21", "2026-11-22",
		}
		for i, expectedDate := range expectedDays {
			if res.Days[i].Date != expectedDate {
				t.Errorf("day[%d] date mismatch: expected %s, got %s", i, expectedDate, res.Days[i].Date)
			}
		}

		// Thursday (index 3) must contain our created block
		thursdayBlocks := res.Days[3].Blocks
		if len(thursdayBlocks) != 1 || thursdayBlocks[0].Title != "Mid-week Architecture Review" {
			t.Errorf("expected 1 block on Thursday 2026-11-19, got %d blocks", len(thursdayBlocks))
		}
	}
}

func TestBlockDelete24HourRuleEndpoint(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	blockRepo := repository.NewBlockRepository(pool)
	settingsRepo := repository.NewSettingsRepository(pool)
	blockHandler := handlers.NewBlockHandler(blockRepo, settingsRepo)
	ctx := context.Background()
	now := time.Now().UTC()

	// 1. Create a block starting in 5 hours (<= 24h)
	nearBlock := &models.Block{
		Title:   "Imminent Deep Work",
		StartAt: now.Add(5 * time.Hour),
		EndAt:   now.Add(6 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := blockRepo.Create(ctx, 1, nearBlock); err != nil {
		t.Fatalf("failed creating near block: %v", err)
	}

	// Age it past the delete grace window so the 24h rule applies.
	if _, err := pool.Exec(ctx, `UPDATE blocks SET created_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, nearBlock.ID); err != nil {
		t.Fatalf("failed ageing block: %v", err)
	}

	// Try deleting it via DELETE /api/blocks/{id} -> Expect 409 Conflict
	reqNear := asOwner(httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/blocks/%d", nearBlock.ID), nil))
	reqNear.SetPathValue("id", fmt.Sprintf("%d", nearBlock.ID))
	rrNear := httptest.NewRecorder()
	blockHandler.Delete(rrNear, reqNear)

	if rrNear.Code != http.StatusConflict {
		t.Fatalf("expected 409 Conflict when deleting block within 24h, got %d: %s", rrNear.Code, rrNear.Body.String())
	}

	var errResp map[string]string
	if err := json.NewDecoder(rrNear.Body).Decode(&errResp); err != nil {
		t.Fatalf("failed decoding 409 response: %v", err)
	}
	if errResp["code"] != "CANNOT_DELETE_NEAR_OR_PAST" {
		t.Errorf("expected code CANNOT_DELETE_NEAR_OR_PAST, got %q", errResp["code"])
	}

	// 2. Create a block starting in 48 hours (> 24h)
	futureBlock := &models.Block{
		Title:   "Far Future Block",
		StartAt: now.Add(48 * time.Hour),
		EndAt:   now.Add(49 * time.Hour),
		Status:  models.StatusPlanned,
	}
	if err := blockRepo.Create(ctx, 1, futureBlock); err != nil {
		t.Fatalf("failed creating future block: %v", err)
	}

	// Try deleting it -> Expect 200 OK
	reqFuture := asOwner(httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/blocks/%d", futureBlock.ID), nil))
	reqFuture.SetPathValue("id", fmt.Sprintf("%d", futureBlock.ID))
	rrFuture := httptest.NewRecorder()
	blockHandler.Delete(rrFuture, reqFuture)

	if rrFuture.Code != http.StatusOK {
		t.Fatalf("expected 200 OK when deleting future block > 24h, got %d: %s", rrFuture.Code, rrFuture.Body.String())
	}
}

func TestCreateIgnoresClientMoveAndTemplateFields(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	blockRepo := repository.NewBlockRepository(pool)
	handler := handlers.NewBlockHandler(blockRepo, repository.NewSettingsRepository(pool))

	now := time.Now().UTC()
	payload, _ := json.Marshal(map[string]any{
		"title":         "Spoofed block",
		"start_at":      now.Add(2 * time.Hour),
		"end_at":        now.Add(3 * time.Hour),
		"move_count":    -5,
		"template_id":   42,
		"template_date": "2026-01-01",
	})
	req := asOwner(httptest.NewRequest(http.MethodPost, "/api/blocks", bytes.NewReader(payload)))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler.Create(rr, req)

	if rr.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", rr.Code, rr.Body.String())
	}
	var created models.Block
	if err := json.NewDecoder(rr.Body).Decode(&created); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	if created.MoveCount != 0 || created.TemplateID != nil || created.TemplateDate != nil {
		t.Errorf("expected server-owned fields reset, got moves=%d template_id=%v template_date=%v",
			created.MoveCount, created.TemplateID, created.TemplateDate)
	}
}

func TestBlockSkipNoteEndpoint(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	blockRepo := repository.NewBlockRepository(pool)
	blockHandler := handlers.NewBlockHandler(blockRepo, repository.NewSettingsRepository(pool))
	ctx := context.Background()
	now := time.Now().UTC()

	b := &models.Block{Title: "Reading", StartAt: now.Add(-2 * time.Hour), EndAt: now.Add(-1 * time.Hour), Status: models.StatusPlanned}
	if err := blockRepo.Create(ctx, 1, b); err != nil {
		t.Fatalf("failed creating block: %v", err)
	}

	patch := func(body string) *httptest.ResponseRecorder {
		req := asOwner(httptest.NewRequest(http.MethodPatch, fmt.Sprintf("/api/blocks/%d/status", b.ID), bytes.NewBufferString(body)))
		req.SetPathValue("id", fmt.Sprintf("%d", b.ID))
		rr := httptest.NewRecorder()
		blockHandler.UpdateStatus(rr, req)
		return rr
	}

	long := strings.Repeat("a", handlers.MaxSkipNoteLen+1)
	if rr := patch(`{"status":"skipped","skip_reason":"other","skip_note":"` + long + `"}`); rr.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for too-long note, got %d", rr.Code)
	}

	rr := patch(`{"status":"skipped","skip_reason":"tired","skip_note":"  slept at 3am  "}`)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rr.Code, rr.Body.String())
	}
	var got models.Block
	if err := json.NewDecoder(rr.Body).Decode(&got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got.SkipNote != "slept at 3am" {
		t.Errorf("expected trimmed note, got %q", got.SkipNote)
	}
}

// Offline start/stop: a queued tap carries its real time in "at".
func TestStartStopAtTime(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	blockRepo := repository.NewBlockRepository(pool)
	h := handlers.NewBlockHandler(blockRepo, repository.NewSettingsRepository(pool))
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)

	b := &models.Block{Title: "Offline study", StartAt: now.Add(-2 * time.Hour), EndAt: now.Add(-time.Hour), Status: models.StatusPlanned}
	if err := blockRepo.Create(ctx, 1, b); err != nil {
		t.Fatal(err)
	}
	call := func(fn http.HandlerFunc, action, body string) *httptest.ResponseRecorder {
		req := asOwner(httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/blocks/%d/%s", b.ID, action), bytes.NewBufferString(body)))
		req.SetPathValue("id", fmt.Sprintf("%d", b.ID))
		rr := httptest.NewRecorder()
		fn(rr, req)
		return rr
	}

	for _, bad := range []string{
		`{"at":"` + now.Add(-25*time.Hour).Format(time.RFC3339) + `"}`,
		`{"at":"` + now.Add(10*time.Minute).Format(time.RFC3339) + `"}`,
		`{"at":"not a time"}`,
	} {
		if rr := call(h.Start, "start", bad); rr.Code != http.StatusBadRequest {
			t.Errorf("start with %s: expected 400, got %d", bad, rr.Code)
		}
	}

	startAt, stopAt := now.Add(-110*time.Minute), now.Add(-65*time.Minute)
	if rr := call(h.Start, "start", `{"at":"`+startAt.Format(time.RFC3339)+`"}`); rr.Code != http.StatusOK {
		t.Fatalf("start: %d %s", rr.Code, rr.Body.String())
	}
	if rr := call(h.Stop, "stop", `{"at":"`+stopAt.Format(time.RFC3339)+`"}`); rr.Code != http.StatusOK {
		t.Fatalf("stop: %d %s", rr.Code, rr.Body.String())
	}
	got, _ := blockRepo.GetByID(ctx, 1, b.ID)
	if got.ActualStartAt == nil || !got.ActualStartAt.Equal(startAt) || got.ActualEndAt == nil || !got.ActualEndAt.Equal(stopAt) {
		t.Errorf("actual times = %v–%v, want %v–%v", got.ActualStartAt, got.ActualEndAt, startAt, stopAt)
	}

	// No body still means "now" (the online path).
	if rr := call(h.Start, "start", ""); rr.Code != http.StatusOK {
		t.Errorf("start without body: %d %s", rr.Code, rr.Body.String())
	}
}
