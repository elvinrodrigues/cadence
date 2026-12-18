package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"cadence/internal/handlers"
	"cadence/internal/models"
	"cadence/internal/repository"
)

// TestPartnerView goes through the real auth middleware: a signed-in user can read
// their partner's schedule with ?as=partner, and can never write to it.
func TestPartnerView(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	users := repository.NewUserRepository(pool)
	sessions := repository.NewSessionRepository(pool)
	blocks := repository.NewBlockRepository(pool)
	tasks := repository.NewTaskRepository(pool)
	settings := repository.NewSettingsRepository(pool)

	partner, err := users.Create(ctx, "partner", "", "hash", 1)
	if err != nil {
		t.Fatal(err)
	}
	loner, err := users.Create(ctx, "loner", "", "hash", 0)
	if err != nil {
		t.Fatal(err)
	}
	if err := users.LinkPartners(ctx, 1, partner.ID); err != nil {
		t.Fatal(err)
	}

	now := time.Now().UTC()
	pBlock := &models.Block{Title: "Partner block", StartAt: now.Add(-30 * time.Minute), EndAt: now.Add(30 * time.Minute), Status: models.StatusPlanned}
	if err := blocks.Create(ctx, partner.ID, pBlock); err != nil {
		t.Fatal(err)
	}
	oBlock := &models.Block{Title: "Owner block", StartAt: now.Add(-30 * time.Minute), EndAt: now.Add(30 * time.Minute), Status: models.StatusPlanned}
	if err := blocks.Create(ctx, 1, oBlock); err != nil {
		t.Fatal(err)
	}
	pTask, err := tasks.Create(ctx, partner.ID, &models.Task{Title: "Partner task", Priority: 2})
	if err != nil {
		t.Fatal(err)
	}
	if err := settings.Set(ctx, partner.ID, "target_wake", "08:15"); err != nil {
		t.Fatal(err)
	}

	blockH := handlers.NewBlockHandler(blocks, settings)
	taskH := handlers.NewTaskHandler(tasks)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/blocks", blockH.List)
	mux.HandleFunc("GET /api/blocks/debt", blockH.Debt)
	mux.HandleFunc("POST /api/blocks", blockH.Create)
	mux.HandleFunc("PATCH /api/blocks/{id}/status", blockH.UpdateStatus)
	mux.HandleFunc("GET /api/tasks", taskH.List)
	mux.HandleFunc("GET /api/tasks/{id}", taskH.Get)
	mux.HandleFunc("PATCH /api/tasks/{id}/status", taskH.SetStatus)
	mux.HandleFunc("GET /api/settings", handlers.NewSettingsHandler(settings).GetAll)
	mux.HandleFunc("GET /api/templates", handlers.NewTemplateHandler(repository.NewTemplateRepository(pool)).List)
	notifier := &recordingNotifier{}
	reactionH := handlers.NewReactionHandler(repository.NewReactionRepository(pool), blocks, users, notifier)
	mux.HandleFunc("PUT /api/blocks/{id}/reaction", reactionH.Set)
	mux.HandleFunc("DELETE /api/blocks/{id}/reaction", reactionH.Delete)
	mux.HandleFunc("PUT /api/blocks/{id}", blockH.Update)
	app := handlers.NewMiddleware(sessions, users, nil).RequireAuth(mux)

	cookieFor := func(uid int64) *http.Cookie {
		raw := fmt.Sprintf("token-for-%d", uid)
		if err := sessions.Create(ctx, repository.HashToken(raw), uid, time.Hour); err != nil {
			t.Fatal(err)
		}
		return &http.Cookie{Name: handlers.SessionCookieName, Value: raw}
	}
	owner, lonerCookie := cookieFor(1), cookieFor(loner.ID)

	do := func(c *http.Cookie, method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		req.AddCookie(c)
		rr := httptest.NewRecorder()
		app.ServeHTTP(rr, req)
		return rr
	}
	window := "from=" + url.QueryEscape(now.Add(-2*time.Hour).Format(time.RFC3339)) + "&to=" + url.QueryEscape(now.Add(2*time.Hour).Format(time.RFC3339))

	// Reads: partner's schedule with ?as=partner, own schedule without it.
	rr := do(owner, "GET", "/api/blocks?"+window+"&as=partner", "")
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), "Partner block") || strings.Contains(rr.Body.String(), "Owner block") {
		t.Errorf("partner blocks: %d %s", rr.Code, rr.Body.String())
	}
	rr = do(owner, "GET", "/api/blocks?"+window, "")
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), "Owner block") || strings.Contains(rr.Body.String(), "Partner block") {
		t.Errorf("own blocks: %d %s", rr.Code, rr.Body.String())
	}
	if rr := do(owner, "GET", "/api/tasks?status=all&as=partner", ""); rr.Code != 200 || !strings.Contains(rr.Body.String(), "Partner task") {
		t.Errorf("partner tasks: %d %s", rr.Code, rr.Body.String())
	}
	if rr := do(owner, "GET", fmt.Sprintf("/api/tasks/%d?as=partner", pTask.ID), ""); rr.Code != 200 {
		t.Errorf("partner task by id: %d", rr.Code)
	}
	if rr := do(owner, "GET", fmt.Sprintf("/api/tasks/%d", pTask.ID), ""); rr.Code != 404 {
		t.Errorf("partner task without ?as=partner should be 404, got %d", rr.Code)
	}

	// Settings: only the day's shape is shared.
	rr = do(owner, "GET", "/api/settings?as=partner", "")
	var shown map[string]string
	if err := json.NewDecoder(rr.Body).Decode(&shown); err != nil || rr.Code != 200 {
		t.Fatalf("partner settings: %d %v", rr.Code, err)
	}
	if shown["target_wake"] != "08:15" {
		t.Errorf("expected partner wake time, got %v", shown)
	}
	for k := range shown {
		if k != "target_wake" && k != "target_bedtime" {
			t.Errorf("partner settings leak %q", k)
		}
	}

	// Writes and private reads are refused, and nothing changes.
	for _, c := range []struct{ method, path, body string }{
		{"PATCH", fmt.Sprintf("/api/blocks/%d/status?as=partner", pBlock.ID), `{"status":"done"}`},
		{"POST", "/api/blocks?as=partner", `{"title":"x","start_at":"2026-12-01T10:00:00Z","end_at":"2026-12-01T11:00:00Z"}`},
		{"PATCH", fmt.Sprintf("/api/tasks/%d/status?as=partner", pTask.ID), `{"status":"done"}`},
		{"GET", "/api/templates?as=partner", ""},
		{"GET", "/api/blocks/debt?as=partner", ""},
	} {
		if rr := do(owner, c.method, c.path, c.body); rr.Code != http.StatusForbidden {
			t.Errorf("%s %s: expected 403, got %d %s", c.method, c.path, rr.Code, rr.Body.String())
		}
	}
	// Without ?as=partner a write is scoped to the signed-in user, so it can't reach the partner either.
	if rr := do(owner, "PATCH", fmt.Sprintf("/api/blocks/%d/status", pBlock.ID), `{"status":"done"}`); rr.Code != 404 {
		t.Errorf("direct write to partner's block: expected 404, got %d", rr.Code)
	}
	if got, _ := blocks.GetByID(ctx, partner.ID, pBlock.ID); got == nil || got.Status != models.StatusPlanned {
		t.Errorf("partner's block changed: %+v", got)
	}
	if got, _ := tasks.GetByID(ctx, partner.ID, pTask.ID); got == nil || got.Status != models.TaskOpen {
		t.Errorf("partner's task changed: %+v", got)
	}

	// Reactions: the one write allowed in partner view, and only on finished blocks.
	reactPath := fmt.Sprintf("/api/blocks/%d/reaction?as=partner", pBlock.ID)
	if rr := do(owner, "PUT", reactPath, `{"emoji":"fire"}`); rr.Code != http.StatusConflict {
		t.Errorf("reaction on a planned block: expected 409, got %d %s", rr.Code, rr.Body.String())
	}
	if _, err := blocks.UpdateStatus(ctx, partner.ID, pBlock.ID, models.StatusDone, nil, ""); err != nil {
		t.Fatal(err)
	}
	rr = do(owner, "PUT", reactPath, `{"emoji":"fire"}`)
	if rr.Code != 200 || !strings.Contains(rr.Body.String(), `"emoji":"fire"`) {
		t.Errorf("reaction: %d %s", rr.Code, rr.Body.String())
	}
	notifier.wait(t, 1)
	if notifier.owner != partner.ID || notifier.emoji != "fire" {
		t.Errorf("notified %d with %q, want partner %d with fire", notifier.owner, notifier.emoji, partner.ID)
	}
	for _, c := range []struct{ method, path, body string }{
		// Only the reaction path is writable; other block writes stay refused.
		{"PUT", fmt.Sprintf("/api/blocks/%d?as=partner", pBlock.ID), `{"title":"hacked"}`},
		{"PUT", fmt.Sprintf("/api/blocks/%d/reaction/x?as=partner", pBlock.ID), `{"emoji":"fire"}`},
		{"POST", reactPath, `{"emoji":"fire"}`},
	} {
		if rr := do(owner, c.method, c.path, c.body); rr.Code != http.StatusForbidden {
			t.Errorf("%s %s: expected 403, got %d", c.method, c.path, rr.Code)
		}
	}
	// Reacting to your own block (no ?as=partner) is refused.
	if rr := do(owner, "PUT", fmt.Sprintf("/api/blocks/%d/reaction", oBlock.ID), `{"emoji":"fire"}`); rr.Code != http.StatusForbidden {
		t.Errorf("own-block reaction: expected 403, got %d", rr.Code)
	}
	if got, _ := blocks.GetByID(ctx, partner.ID, pBlock.ID); got.Title != "Partner block" {
		t.Errorf("partner block title changed: %q", got.Title)
	}
	if rr := do(owner, "DELETE", reactPath, ""); rr.Code != 200 || strings.Contains(rr.Body.String(), `"emoji"`) {
		t.Errorf("remove reaction: %d %s", rr.Code, rr.Body.String())
	}

	// Someone without a partner gets a clear refusal.
	if rr := do(lonerCookie, "GET", "/api/blocks?as=partner", ""); rr.Code != http.StatusForbidden || !strings.Contains(rr.Body.String(), "NO_PARTNER") {
		t.Errorf("no partner: expected 403 NO_PARTNER, got %d %s", rr.Code, rr.Body.String())
	}
}

type recordingNotifier struct {
	mu    sync.Mutex
	calls int
	owner int64
	emoji string
}

func (n *recordingNotifier) NotifyReaction(_ context.Context, ownerID int64, _ string, emoji string, _ *models.Block) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.calls++
	n.owner, n.emoji = ownerID, emoji
}

// wait blocks until the background notification has run (it is sent in a goroutine).
func (n *recordingNotifier) wait(t *testing.T, calls int) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		n.mu.Lock()
		c := n.calls
		n.mu.Unlock()
		if c >= calls {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("expected %d notifications", calls)
}
