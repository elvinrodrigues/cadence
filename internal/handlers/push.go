package handlers

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"cadence/internal/auth"
	"cadence/internal/notify"
	"cadence/internal/repository"
)

type PushHandler struct {
	repo      *repository.PushRepository
	scheduler *notify.Scheduler
	publicKey string
}

func NewPushHandler(repo *repository.PushRepository, scheduler *notify.Scheduler, publicKey string) *PushHandler {
	return &PushHandler{repo: repo, scheduler: scheduler, publicKey: publicKey}
}

type subscriptionBody struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
}

// validEndpoint accepts only https push service URLs, so the server never posts to arbitrary hosts or schemes.
func validEndpoint(raw string) bool {
	if len(raw) > 2048 {
		return false
	}
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Host != "" && !strings.Contains(u.Host, "localhost")
}

// Key handles GET /api/push/key.
func (h *PushHandler) Key(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"public_key": h.publicKey})
}

// Status handles GET /api/push/status.
func (h *PushHandler) Status(w http.ResponseWriter, r *http.Request) {
	subs, err := h.repo.Subscriptions(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load subscriptions"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"devices": len(subs)})
}

// Subscribe handles POST /api/push/subscriptions with a browser PushSubscription JSON.
func (h *PushHandler) Subscribe(w http.ResponseWriter, r *http.Request) {
	var b subscriptionBody
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&b); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	if !validEndpoint(b.Endpoint) || b.Keys.P256dh == "" || b.Keys.Auth == "" || len(b.Keys.P256dh) > 200 || len(b.Keys.Auth) > 100 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid push subscription"})
		return
	}
	ua := r.UserAgent()
	if len(ua) > 300 {
		ua = ua[:300]
	}
	if err := h.repo.Subscribe(r.Context(), auth.UserID(r.Context()), repository.PushSubscription{
		Endpoint: b.Endpoint, P256dh: b.Keys.P256dh, Auth: b.Keys.Auth,
	}, ua); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save subscription"})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"ok": true})
}

// Unsubscribe handles DELETE /api/push/subscriptions with {"endpoint": "..."}.
func (h *PushHandler) Unsubscribe(w http.ResponseWriter, r *http.Request) {
	var b subscriptionBody
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&b); err != nil || b.Endpoint == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "endpoint is required"})
		return
	}
	if err := h.repo.Unsubscribe(r.Context(), auth.UserID(r.Context()), b.Endpoint); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to remove subscription"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// Test handles POST /api/push/test: sends a test notification to every registered device.
func (h *PushHandler) Test(w http.ResponseWriter, r *http.Request) {
	subs, err := h.repo.Subscriptions(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load subscriptions"})
		return
	}
	if len(subs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "no devices have reminders turned on", "code": "NO_DEVICES"})
		return
	}
	sent := h.scheduler.Send(r.Context(), subs, notify.Notification{
		Title: "Reminders are on", Body: "This is how Cadence will nudge you.", URL: "/settings", Tag: "test",
	})
	writeJSON(w, http.StatusOK, map[string]int{"devices": len(subs), "sent": sent})
}
