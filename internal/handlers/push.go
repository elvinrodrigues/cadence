package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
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
	if auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "push notification delivery is disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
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
	if auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "push notification delivery is disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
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
	if auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "push notification delivery is disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
	subs, err := h.repo.Subscriptions(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load subscriptions"})
		return
	}
	if len(subs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "no devices have reminders turned on", "code": "NO_DEVICES"})
		return
	}
	results := h.scheduler.Send(r.Context(), subs, notify.Notification{
		Title: "Reminders are on", Body: "This is how Cadence will nudge you.", URL: "/settings", Tag: "test",
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"devices": len(subs), "sent": notify.Delivered(results), "results": results,
	})
}

// deviceView is a device as the Settings screen shows it.
type deviceView struct {
	repository.PushDevice
	Label  string `json:"label"`
	Status string `json:"status"` // ok | pending | failing
}

// deviceStatus: failing when the latest attempt failed, ok after a delivery, pending before any attempt.
func deviceStatus(d repository.PushDevice) string {
	switch {
	case d.LastFailureAt != nil && (d.LastSuccessAt == nil || d.LastFailureAt.After(*d.LastSuccessAt)):
		return "failing"
	case d.LastSuccessAt != nil:
		return "ok"
	default:
		return "pending"
	}
}

// DeviceLabel turns a user agent into a short name such as "Chrome · Android".
func DeviceLabel(ua string) string {
	browser := "Browser"
	switch {
	case strings.Contains(ua, "SamsungBrowser"):
		browser = "Samsung Internet"
	case strings.Contains(ua, "Edg/"):
		browser = "Edge"
	case strings.Contains(ua, "OPR/"):
		browser = "Opera"
	case strings.Contains(ua, "Firefox/") || strings.Contains(ua, "FxiOS"):
		browser = "Firefox"
	case strings.Contains(ua, "Chrome/") || strings.Contains(ua, "CriOS"):
		browser = "Chrome"
	case strings.Contains(ua, "Safari/"):
		browser = "Safari"
	}
	os := ""
	switch {
	case strings.Contains(ua, "Android"):
		os = "Android"
	case strings.Contains(ua, "iPhone"), strings.Contains(ua, "iPad"):
		os = "iOS"
	case strings.Contains(ua, "Windows"):
		os = "Windows"
	case strings.Contains(ua, "Mac OS X"), strings.Contains(ua, "Macintosh"):
		os = "macOS"
	case strings.Contains(ua, "Linux"):
		os = "Linux"
	}
	if os == "" {
		return browser
	}
	return browser + " · " + os
}

// Devices handles GET /api/push/devices: the signed-in user's devices and whether reminders reach them.
func (h *PushHandler) Devices(w http.ResponseWriter, r *http.Request) {
	devices, err := h.repo.Devices(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load devices"})
		return
	}
	out := make([]deviceView, 0, len(devices))
	for _, d := range devices {
		out = append(out, deviceView{PushDevice: d, Label: DeviceLabel(d.UserAgent), Status: deviceStatus(d)})
	}
	writeJSON(w, http.StatusOK, out)
}

// DeleteDevice handles DELETE /api/push/devices/{id}: stop sending reminders to one of your devices.
func (h *PushHandler) DeleteDevice(w http.ResponseWriter, r *http.Request) {
	if auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "push notification delivery is disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid device id"})
		return
	}
	if err := h.repo.DeleteDevice(r.Context(), auth.UserID(r.Context()), id); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "device not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to remove device"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
