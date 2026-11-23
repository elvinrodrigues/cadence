package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/database"
	"cadence/internal/handlers"
	"cadence/internal/repository"
)

func setupSettingsTestDB(t *testing.T) (*pgxpool.Pool, func()) {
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

	schemaName := fmt.Sprintf("test_settings_%d", time.Now().UnixNano())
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
		_, _ = adminPool.Exec(cleanCtx, fmt.Sprintf("DROP SCHEMA %s CASCADE", schemaName))
		adminPool.Close()
	}

	return isoPool, cleanup
}

func TestUpdateSettingsValidation(t *testing.T) {
	pool, cleanup := setupSettingsTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	repo := repository.NewSettingsRepository(pool)
	handler := handlers.NewSettingsHandler(repo)

	// 1. Invalid format for target_wake
	invalidWakePayload := []byte(`{"target_wake": "25:00"}`)
	req := asOwner(httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader(invalidWakePayload)))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler.Update(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for invalid target_wake, got %d: %s", rr.Code, rr.Body.String())
	}

	// 2. Invalid format for close_day_time
	invalidClosePayload := []byte(`{"close_day_time": "not-a-time"}`)
	req = asOwner(httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader(invalidClosePayload)))
	req.Header.Set("Content-Type", "application/json")
	rr = httptest.NewRecorder()
	handler.Update(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for invalid close_day_time, got %d: %s", rr.Code, rr.Body.String())
	}

	// 3. Bedtime == Wake in same request
	equalPayload := []byte(`{"target_wake": "07:00", "target_bedtime": "07:00"}`)
	req = asOwner(httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader(equalPayload)))
	req.Header.Set("Content-Type", "application/json")
	rr = httptest.NewRecorder()
	handler.Update(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf("expected 400 when target_wake == target_bedtime, got %d: %s", rr.Code, rr.Body.String())
	}

	// 4. Update only bedtime to equal existing default wake (06:30, set by migration 000006)
	equalBedtimePayload := []byte(`{"target_bedtime": "06:30"}`)
	req = asOwner(httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader(equalBedtimePayload)))
	req.Header.Set("Content-Type", "application/json")
	rr = httptest.NewRecorder()
	handler.Update(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf("expected 400 when updating bedtime to equal existing wake, got %d: %s", rr.Code, rr.Body.String())
	}

	// 5. Valid settings update
	validPayload := []byte(`{
		"target_wake": "06:30",
		"target_bedtime": "00:30",
		"close_day_time": "22:15"
	}`)
	req = asOwner(httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader(validPayload)))
	req.Header.Set("Content-Type", "application/json")
	rr = httptest.NewRecorder()
	handler.Update(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid settings update, got %d: %s", rr.Code, rr.Body.String())
	}

	var res map[string]string
	if err := json.NewDecoder(rr.Body).Decode(&res); err != nil {
		t.Fatalf("failed to decode settings response: %v", err)
	}

	if res["target_wake"] != "06:30" || res["target_bedtime"] != "00:30" || res["close_day_time"] != "22:15" {
		t.Errorf("settings not updated correctly: %+v", res)
	}
}

func TestUpdateReminderSettingsValidation(t *testing.T) {
	pool, cleanup := setupSettingsTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	handler := handlers.NewSettingsHandler(repository.NewSettingsRepository(pool))
	put := func(payload string) int {
		req := asOwner(httptest.NewRequest(http.MethodPut, "/api/settings", bytes.NewReader([]byte(payload))))
		req.Header.Set("Content-Type", "application/json")
		rr := httptest.NewRecorder()
		handler.Update(rr, req)
		return rr.Code
	}

	cases := []struct {
		payload string
		want    int
	}{
		{`{"notify_block_start": "false", "notify_lead_min": "10", "quiet_start": "23:00", "quiet_end": "07:00"}`, http.StatusOK},
		{`{"quiet_start": ""}`, http.StatusOK},
		{`{"notify_block_end": "yes"}`, http.StatusBadRequest},
		{`{"notify_lead_min": "90"}`, http.StatusBadRequest},
		{`{"notify_lead_min": "five"}`, http.StatusBadRequest},
		{`{"quiet_end": "7am"}`, http.StatusBadRequest},
		{`{"made_up_key": "x"}`, http.StatusBadRequest},
	}
	for _, tc := range cases {
		if got := put(tc.payload); got != tc.want {
			t.Errorf("PUT %s = %d, want %d", tc.payload, got, tc.want)
		}
	}
}
