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

type ReviewHandler struct {
	repo *repository.ReviewRepository
}

func NewReviewHandler(repo *repository.ReviewRepository) *ReviewHandler {
	return &ReviewHandler{repo: repo}
}

// GetDay handles GET /api/review/day?date=YYYY-MM-DD.
func (h *ReviewHandler) GetDay(w http.ResponseWriter, r *http.Request) {
	dateStr := r.URL.Query().Get("date")
	if dateStr == "" {
		dateStr = timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
	}

	if _, err := time.Parse("2006-01-02", dateStr); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid date format (expected YYYY-MM-DD)"})
		return
	}

	review, err := h.repo.GetByDate(r.Context(), auth.UserID(r.Context()), dateStr)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "daily review not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to query daily review"})
		return
	}

	writeJSON(w, http.StatusOK, review)
}

type closeDayRequest struct {
	Date   string `json:"date"`
	Rating int    `json:"rating"`
	Wins   string `json:"wins"`
	Misses string `json:"misses"`
}

// CloseDay handles POST /api/review/day/close.
func (h *ReviewHandler) CloseDay(w http.ResponseWriter, r *http.Request) {
	var req closeDayRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	review := models.DailyReview{
		Date:   strings.TrimSpace(req.Date),
		Rating: req.Rating,
		Wins:   req.Wins,
		Misses: req.Misses,
	}

	// Server-side compute of today in Asia/Kolkata
	todayIST := timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
	if err := review.Validate(todayIST); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	if err := h.repo.CloseDay(r.Context(), auth.UserID(r.Context()), &review); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to close day"})
		return
	}

	writeJSON(w, http.StatusOK, review)
}

// GetWeek handles GET /api/review/week?date=YYYY-MM-DD (any day in the week; defaults to this week).
func (h *ReviewHandler) GetWeek(w http.ResponseWriter, r *http.Request) {
	now := time.Now().UTC()
	dateStr := r.URL.Query().Get("date")
	if dateStr == "" {
		dateStr = timezone.FormatInKolkata(now, "2006-01-02")
	}
	day, err := time.ParseInLocation("2006-01-02", dateStr, timezone.KolkataLocation)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "date must be YYYY-MM-DD"})
		return
	}
	monday := day.AddDate(0, 0, -(models.TimeWeekdayToCadenceDay(day.Weekday()) - 1)).Format("2006-01-02")

	summary, err := h.repo.WeekSummary(r.Context(), auth.UserID(r.Context()), monday, now)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to build week summary"})
		return
	}
	writeJSON(w, http.StatusOK, summary)
}
