package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"cadence/internal/auth"
	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

type HabitHandler struct {
	repo *repository.HabitRepository
}

func NewHabitHandler(repo *repository.HabitRepository) *HabitHandler {
	return &HabitHandler{repo: repo}
}

// List handles GET /api/habits?date=YYYY-MM-DD.
func (h *HabitHandler) List(w http.ResponseWriter, r *http.Request) {
	dateStr := r.URL.Query().Get("date")
	if dateStr == "" {
		dateStr = timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
	}

	if _, err := time.Parse("2006-01-02", dateStr); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid date format (expected YYYY-MM-DD)"})
		return
	}

	habits, err := h.repo.ListWithStatus(r.Context(), auth.UserID(r.Context()), dateStr)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to list habits"})
		return
	}

	writeJSON(w, http.StatusOK, habits)
}

// ListAll handles GET /api/habits/all (both active and inactive).
func (h *HabitHandler) ListAll(w http.ResponseWriter, r *http.Request) {
	habits, err := h.repo.ListAll(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to list all habits"})
		return
	}
	writeJSON(w, http.StatusOK, habits)
}

type createHabitRequest struct {
	Name string `json:"name"`
}

// Create handles POST /api/habits.
func (h *HabitHandler) Create(w http.ResponseWriter, r *http.Request) {
	var req createHabitRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "habit name cannot be empty"})
		return
	}

	habit, err := h.repo.Create(r.Context(), auth.UserID(r.Context()), name)
	if err != nil {
		if errors.Is(err, models.ErrMaxActiveHabitsExceeded) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "MAX_ACTIVE_HABITS_EXCEEDED"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create habit"})
		return
	}

	writeJSON(w, http.StatusCreated, habit)
}

type setHabitDoneRequest struct {
	Date string `json:"date"`
	Done bool   `json:"done"`
}

// SetDone handles PUT /api/habits/{id}/done.
func (h *HabitHandler) SetDone(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid habit id"})
		return
	}

	var req setHabitDoneRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	req.Date = strings.TrimSpace(req.Date)
	if req.Date == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "date is required (YYYY-MM-DD)"})
		return
	}
	if _, err := time.Parse("2006-01-02", req.Date); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid date format (expected YYYY-MM-DD)"})
		return
	}

	if err := h.repo.SetDone(r.Context(), auth.UserID(r.Context()), id, req.Date, req.Done); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "habit not found"})
			return
		}
		if errors.Is(err, models.ErrHabitFutureDate) || errors.Is(err, models.ErrHabitDateBeforeCreation) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to update habit completion"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "habit_id": id, "date": req.Date, "done": req.Done})
}

// Deactivate handles DELETE /api/habits/{id} (soft delete).
func (h *HabitHandler) Deactivate(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid habit id"})
		return
	}

	if err := h.repo.Deactivate(r.Context(), auth.UserID(r.Context()), id); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "habit not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to deactivate habit"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "deactivated": true})
}

// Activate handles POST /api/habits/{id}/activate.
func (h *HabitHandler) Activate(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid habit id"})
		return
	}

	if err := h.repo.Activate(r.Context(), auth.UserID(r.Context()), id); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "habit not found"})
			return
		}
		if errors.Is(err, models.ErrMaxActiveHabitsExceeded) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "MAX_ACTIVE_HABITS_EXCEEDED"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to activate habit"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "activated": true})
}
