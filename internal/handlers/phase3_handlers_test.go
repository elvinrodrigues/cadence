package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"cadence/internal/handlers"
	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

func TestHabitEndpoints(t *testing.T) {
	pool, cleanup := setupSettingsTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	repo := repository.NewHabitRepository(pool)
	handler := handlers.NewHabitHandler(repo)

	// 1. Create Habit
	createBody := []byte(`{"name": "Morning Pushups"}`)
	req := asOwner(httptest.NewRequest(http.MethodPost, "/api/habits", bytes.NewReader(createBody)))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler.Create(rr, req)

	if rr.Code != http.StatusCreated {
		t.Fatalf("expected 201 Created, got %d: %s", rr.Code, rr.Body.String())
	}

	var created models.Habit
	if err := json.NewDecoder(rr.Body).Decode(&created); err != nil {
		t.Fatalf("failed decoding created habit: %v", err)
	}
	if created.ID == 0 || created.Name != "Morning Pushups" {
		t.Errorf("unexpected created habit: %+v", created)
	}

	// 2. Explicit Set Done (PUT /api/habits/{id}/done)
	todayStr := timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
	tomorrowStr := timezone.FormatInKolkata(time.Now().UTC().AddDate(0, 0, 1), "2006-01-02")
	yesterdayStr := timezone.FormatInKolkata(time.Now().UTC().AddDate(0, 0, -1), "2006-01-02")

	// 2a. Reject future dates (400)
	futureBody := []byte(fmt.Sprintf(`{"date": "%s", "done": true}`, tomorrowStr))
	reqFuture := asOwner(httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/habits/%d/done", created.ID), bytes.NewReader(futureBody)))
	reqFuture.SetPathValue("id", fmt.Sprintf("%d", created.ID))
	reqFuture.Header.Set("Content-Type", "application/json")
	rrFuture := httptest.NewRecorder()
	handler.SetDone(rrFuture, reqFuture)
	if rrFuture.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for future date, got %d: %s", rrFuture.Code, rrFuture.Body.String())
	}

	// 2b. Reject dates before created date in IST (400)
	pastBody := []byte(fmt.Sprintf(`{"date": "%s", "done": true}`, yesterdayStr))
	reqPast := asOwner(httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/habits/%d/done", created.ID), bytes.NewReader(pastBody)))
	reqPast.SetPathValue("id", fmt.Sprintf("%d", created.ID))
	reqPast.Header.Set("Content-Type", "application/json")
	rrPast := httptest.NewRecorder()
	handler.SetDone(rrPast, reqPast)
	if rrPast.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for date before creation, got %d: %s", rrPast.Code, rrPast.Body.String())
	}

	// 2c. Valid today set done
	setDoneBody := []byte(fmt.Sprintf(`{"date": "%s", "done": true}`, todayStr))

	reqDone := asOwner(httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/habits/%d/done", created.ID), bytes.NewReader(setDoneBody)))
	reqDone.SetPathValue("id", fmt.Sprintf("%d", created.ID))
	reqDone.Header.Set("Content-Type", "application/json")
	rrDone := httptest.NewRecorder()
	handler.SetDone(rrDone, reqDone)

	if rrDone.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for SetDone, got %d: %s", rrDone.Code, rrDone.Body.String())
	}

	// Double submit (idempotent)
	reqDone2 := asOwner(httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/habits/%d/done", created.ID), bytes.NewReader(setDoneBody)))
	reqDone2.SetPathValue("id", fmt.Sprintf("%d", created.ID))
	reqDone2.Header.Set("Content-Type", "application/json")
	rrDone2 := httptest.NewRecorder()
	handler.SetDone(rrDone2, reqDone2)

	if rrDone2.Code != http.StatusOK {
		t.Fatalf("expected 200 OK on double submit, got %d: %s", rrDone2.Code, rrDone2.Body.String())
	}

	// 3. List active habits with status
	reqList := asOwner(httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/habits?date=%s", todayStr), nil))
	rrList := httptest.NewRecorder()
	handler.List(rrList, reqList)

	if rrList.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for List, got %d: %s", rrList.Code, rrList.Body.String())
	}

	var list []models.Habit
	if err := json.NewDecoder(rrList.Body).Decode(&list); err != nil {
		t.Fatalf("failed decoding list: %v", err)
	}
	if len(list) != 1 || !list[0].Done || list[0].Streak != 1 {
		t.Errorf("expected 1 habit done with streak 1, got %+v", list)
	}

	// 4. Deactivate (soft delete)
	reqDeact := asOwner(httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/habits/%d", created.ID), nil))
	reqDeact.SetPathValue("id", fmt.Sprintf("%d", created.ID))
	rrDeact := httptest.NewRecorder()
	handler.Deactivate(rrDeact, reqDeact)

	if rrDeact.Code != http.StatusOK {
		t.Fatalf("expected 200 OK on deactivate, got %d: %s", rrDeact.Code, rrDeact.Body.String())
	}

	// Verify active list is now empty
	rrListEmpty := httptest.NewRecorder()
	handler.List(rrListEmpty, reqList)
	var listEmpty []models.Habit
	_ = json.NewDecoder(rrListEmpty.Body).Decode(&listEmpty)
	if len(listEmpty) != 0 {
		t.Errorf("expected 0 active habits after deactivation, got %d", len(listEmpty))
	}
}

func TestSleepAndDayCloseEndpoints(t *testing.T) {
	pool, cleanup := setupSettingsTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	ctx := context.Background()
	sleepRepo := repository.NewSleepRepository(pool)
	settingsRepo := repository.NewSettingsRepository(pool)
	reviewRepo := repository.NewReviewRepository(pool)
	blockRepo := repository.NewBlockRepository(pool)

	sleepHandler := handlers.NewSleepHandler(sleepRepo, settingsRepo)
	reviewHandler := handlers.NewReviewHandler(reviewRepo)

	now := time.Now().UTC()
	todayStr := timezone.FormatInKolkata(now, "2006-01-02")

	// 1. Log Sleep (Crosses midnight: e.g. 7.5h sleep)
	wakeAt := now.Add(-30 * time.Minute)
	sleepAt := wakeAt.Add(-7*time.Hour - 30*time.Minute)

	sleepPayload, _ := json.Marshal(map[string]any{
		"date":     timezone.FormatInKolkata(wakeAt, "2006-01-02"),
		"sleep_at": sleepAt,
		"wake_at":  wakeAt,
		"quality":  4,
	})

	reqSleep := asOwner(httptest.NewRequest(http.MethodPost, "/api/sleep", bytes.NewReader(sleepPayload)))
	reqSleep.Header.Set("Content-Type", "application/json")
	rrSleep := httptest.NewRecorder()
	sleepHandler.Upsert(rrSleep, reqSleep)

	if rrSleep.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for sleep log, got %d: %s", rrSleep.Code, rrSleep.Body.String())
	}

	// 2. Query Sleep Summary
	reqSum := asOwner(httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/sleep/summary?date=%s", todayStr), nil))
	rrSum := httptest.NewRecorder()
	sleepHandler.Summary(rrSum, reqSum)

	if rrSum.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for sleep summary, got %d: %s", rrSum.Code, rrSum.Body.String())
	}

	// 3. Day Close: Add a planned block to today
	startUTC, _, _ := timezone.DayBoundsKolkata(todayStr)
	b := &models.Block{
		Title:   "Unfinished Evening Code",
		StartAt: startUTC.Add(2 * time.Hour),
		EndAt:   startUTC.Add(3 * time.Hour),
		Status:  models.StatusPlanned,
	}
	_ = blockRepo.Create(ctx, 1, b)

	// Close Day for today
	closePayload, _ := json.Marshal(map[string]any{
		"date":   todayStr,
		"rating": 4,
		"wins":   "Built habits engine",
		"misses": "Left one planned block open",
	})
	reqClose := asOwner(httptest.NewRequest(http.MethodPost, "/api/review/day/close", bytes.NewReader(closePayload)))
	reqClose.Header.Set("Content-Type", "application/json")
	rrClose := httptest.NewRecorder()
	reviewHandler.CloseDay(rrClose, reqClose)

	if rrClose.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for day close, got %d: %s", rrClose.Code, rrClose.Body.String())
	}

	var rev models.DailyReview
	if err := json.NewDecoder(rrClose.Body).Decode(&rev); err != nil {
		t.Fatalf("failed decoding review: %v", err)
	}
	if rev.CountUnresolved != 1 {
		t.Errorf("expected count_unresolved = 1, got %d", rev.CountUnresolved)
	}

	// 4. Reject future day close (tomorrow)
	tomorrowStr := timezone.FormatInKolkata(now.AddDate(0, 0, 1), "2006-01-02")
	futurePayload, _ := json.Marshal(map[string]any{
		"date":   tomorrowStr,
		"rating": 5,
	})
	reqFuture := asOwner(httptest.NewRequest(http.MethodPost, "/api/review/day/close", bytes.NewReader(futurePayload)))
	reqFuture.Header.Set("Content-Type", "application/json")
	rrFuture := httptest.NewRecorder()
	reviewHandler.CloseDay(rrFuture, reqFuture)

	if rrFuture.Code != http.StatusBadRequest {
		t.Errorf("expected 400 Bad Request for future day close, got %d: %s", rrFuture.Code, rrFuture.Body.String())
	}
}
