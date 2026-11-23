package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"cadence/internal/auth"
	"cadence/internal/repository"
)

type SettingsHandler struct {
	repo *repository.SettingsRepository
}

func NewSettingsHandler(repo *repository.SettingsRepository) *SettingsHandler {
	return &SettingsHandler{repo: repo}
}

func (h *SettingsHandler) GetAll(w http.ResponseWriter, r *http.Request) {
	settings, err := h.repo.GetAll(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load settings"})
		return
	}
	if auth.IsPartnerView(r.Context()) {
		// A partner only needs the day's shape to draw the schedule; the rest stays private.
		shown := map[string]string{}
		for k := range partnerVisibleSettings {
			if v, ok := settings[k]; ok {
				shown[k] = v
			}
		}
		settings = shown
	}
	writeJSON(w, http.StatusOK, settings)
}

// partnerVisibleSettings are the settings a partner can read (to draw the awake window).
var partnerVisibleSettings = map[string]bool{"target_wake": true, "target_bedtime": true}

var knownSettings = map[string]bool{
	"target_wake": true, "target_bedtime": true, "close_day_time": true,
	"notify_block_start": true, "notify_block_end": true, "notify_morning": true, "notify_close_day": true,
	"notify_lead_min": true, "quiet_start": true, "quiet_end": true, "notify_reactions": true,
	"auto_apply_templates": true,
}

func isValidTimeFormat(val string) bool {
	val = strings.TrimSpace(val)
	if len(val) != 5 || val[2] != ':' {
		return false
	}
	_, err := time.Parse("15:04", val)
	return err == nil
}

func (h *SettingsHandler) Update(w http.ResponseWriter, r *http.Request) {
	var body map[string]string
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	if len(body) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "empty settings payload"})
		return
	}

	current, err := h.repo.GetAll(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		current = make(map[string]string)
	}

	// Only known settings can be written.
	for key := range body {
		if !knownSettings[key] {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("unknown setting %q", key)})
			return
		}
	}
	for _, key := range []string{"notify_block_start", "notify_block_end", "notify_morning", "notify_close_day", "notify_reactions", "auto_apply_templates"} {
		if val, exists := body[key]; exists && val != "true" && val != "false" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("%s must be true or false", key)})
			return
		}
	}
	if val, exists := body["notify_lead_min"]; exists {
		n, err := strconv.Atoi(strings.TrimSpace(val))
		if err != nil || n < 0 || n > 60 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "notify_lead_min must be a whole number from 0 to 60"})
			return
		}
		body["notify_lead_min"] = strconv.Itoa(n)
	}
	for _, key := range []string{"quiet_start", "quiet_end"} {
		if val, exists := body[key]; exists {
			val = strings.TrimSpace(val)
			if val != "" && !isValidTimeFormat(val) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("invalid format for %s: expected HH:MM or empty", key)})
				return
			}
			body[key] = val
		}
	}

	timeKeys := []string{"target_wake", "target_bedtime", "close_day_time"}
	for _, key := range timeKeys {
		if val, exists := body[key]; exists {
			val = strings.TrimSpace(val)
			if !isValidTimeFormat(val) {
				writeJSON(w, http.StatusBadRequest, map[string]string{
					"error": fmt.Sprintf("invalid format for %s: expected HH:MM (00:00-23:59)", key),
				})
				return
			}
			body[key] = val
		}
	}

	newWake := current["target_wake"]
	if wVal, exists := body["target_wake"]; exists {
		newWake = wVal
	}
	newBedtime := current["target_bedtime"]
	if bVal, exists := body["target_bedtime"]; exists {
		newBedtime = bVal
	}

	if newWake != "" && newBedtime != "" && newWake == newBedtime {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error": "target_bedtime and target_wake cannot be equal",
		})
		return
	}

	for k, v := range body {
		if err := h.repo.Set(r.Context(), auth.UserID(r.Context()), k, v); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save setting"})
			return
		}
	}

	settings, _ := h.repo.GetAll(r.Context(), auth.UserID(r.Context()))
	writeJSON(w, http.StatusOK, settings)
}
