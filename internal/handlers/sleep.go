package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"cadence/internal/auth"
	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

type SleepHandler struct {
	repo         *repository.SleepRepository
	settingsRepo *repository.SettingsRepository
}

func NewSleepHandler(repo *repository.SleepRepository, settingsRepo *repository.SettingsRepository) *SleepHandler {
	return &SleepHandler{
		repo:         repo,
		settingsRepo: settingsRepo,
	}
}

// Get handles GET /api/sleep?date=YYYY-MM-DD.
func (h *SleepHandler) Get(w http.ResponseWriter, r *http.Request) {
	dateStr := r.URL.Query().Get("date")
	if dateStr == "" {
		dateStr = timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
	}

	if _, err := time.Parse("2006-01-02", dateStr); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid date format (expected YYYY-MM-DD)"})
		return
	}

	targetSleep := 8.0
	if h.settingsRepo != nil {
		awake := h.settingsRepo.GetAwakeHours(r.Context(), auth.UserID(r.Context()))
		targetSleep = 24.0 - awake
		if targetSleep <= 0 {
			targetSleep = 8.0
		}
	}

	log, err := h.repo.GetByDate(r.Context(), auth.UserID(r.Context()), dateStr)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "sleep log not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to query sleep log"})
		return
	}

	log.ComputeMetrics(targetSleep)
	writeJSON(w, http.StatusOK, log)
}

type upsertSleepRequest struct {
	Date    string    `json:"date"`
	SleepAt time.Time `json:"sleep_at"`
	WakeAt  time.Time `json:"wake_at"`
	Quality int       `json:"quality"`
}

// Upsert handles POST /api/sleep.
func (h *SleepHandler) Upsert(w http.ResponseWriter, r *http.Request) {
	var req upsertSleepRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	log := models.SleepLog{
		Date:    strings.TrimSpace(req.Date),
		SleepAt: req.SleepAt,
		WakeAt:  req.WakeAt,
		Quality: req.Quality,
	}

	nowUTC := time.Now().UTC()
	if err := log.Validate(nowUTC); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	if err := h.repo.Upsert(r.Context(), auth.UserID(r.Context()), &log); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save sleep log"})
		return
	}

	targetSleep := 8.0
	if h.settingsRepo != nil {
		awake := h.settingsRepo.GetAwakeHours(r.Context(), auth.UserID(r.Context()))
		targetSleep = 24.0 - awake
		if targetSleep <= 0 {
			targetSleep = 8.0
		}
	}
	log.ComputeMetrics(targetSleep)

	writeJSON(w, http.StatusOK, log)
}

// Summary handles GET /api/sleep/summary?date=YYYY-MM-DD.
func (h *SleepHandler) Summary(w http.ResponseWriter, r *http.Request) {
	dateStr := r.URL.Query().Get("date")
	if dateStr == "" {
		dateStr = timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
	}

	if _, err := time.Parse("2006-01-02", dateStr); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid date format (expected YYYY-MM-DD)"})
		return
	}

	targetSleep := 8.0
	if h.settingsRepo != nil {
		awake := h.settingsRepo.GetAwakeHours(r.Context(), auth.UserID(r.Context()))
		targetSleep = 24.0 - awake
		if targetSleep <= 0 {
			targetSleep = 8.0
		}
	}

	summary, err := h.repo.GetSummary(r.Context(), auth.UserID(r.Context()), dateStr, targetSleep)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to query sleep summary"})
		return
	}

	writeJSON(w, http.StatusOK, summary)
}
