package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"cadence/internal/auth"
	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

type TargetHandler struct {
	targets    *repository.TargetRepository
	categories *repository.CategoryRepository
	deadlines  *repository.DeadlineRepository
}

func NewTargetHandler(targets *repository.TargetRepository, categories *repository.CategoryRepository, deadlines *repository.DeadlineRepository) *TargetHandler {
	return &TargetHandler{targets: targets, categories: categories, deadlines: deadlines}
}

// mondayOf returns the Monday (IST) of the week containing date (today when empty).
func mondayOf(date string, now time.Time) (string, error) {
	if date == "" {
		date = timezone.FormatInKolkata(now, "2006-01-02")
	}
	d, err := time.ParseInLocation("2006-01-02", date, timezone.KolkataLocation)
	if err != nil {
		return "", errors.New("week must be YYYY-MM-DD")
	}
	return d.AddDate(0, 0, -(models.TimeWeekdayToCadenceDay(d.Weekday()) - 1)).Format("2006-01-02"), nil
}

// Week handles GET /api/targets?week=YYYY-MM-DD (any day of the week; default this week).
func (h *TargetHandler) Week(w http.ResponseWriter, r *http.Request) {
	now := time.Now().UTC()
	monday, err := mondayOf(r.URL.Query().Get("week"), now)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	wt, err := h.targets.WeekTargets(r.Context(), auth.UserID(r.Context()), monday, now)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load targets"})
		return
	}
	writeJSON(w, http.StatusOK, wt)
}

// SetCategoryTarget handles PUT /api/categories/{id}/target with {"weekly_target_min": 600 | null}.
func (h *TargetHandler) SetCategoryTarget(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid category id"})
		return
	}
	var body struct {
		WeeklyTargetMin *int `json:"weekly_target_min"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	if m := body.WeeklyTargetMin; m != nil && (*m < 15 || *m > 6720) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "weekly target must be between 15 minutes and 112 hours"})
		return
	}
	uid := auth.UserID(r.Context())
	if err := h.categories.SetWeeklyTarget(r.Context(), uid, id, body.WeeklyTargetMin); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "category not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save target"})
		return
	}
	c, err := h.categories.GetByID(r.Context(), uid, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load category"})
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// ListDeadlines handles GET /api/deadlines: upcoming from today; ?all=1 includes past ones.
func (h *TargetHandler) ListDeadlines(w http.ResponseWriter, r *http.Request) {
	from := timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
	if r.URL.Query().Get("all") == "1" {
		from = ""
	}
	list, err := h.deadlines.List(r.Context(), auth.UserID(r.Context()), from)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load deadlines"})
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (h *TargetHandler) decodeDeadline(w http.ResponseWriter, r *http.Request) (*models.Deadline, bool) {
	var d models.Deadline
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&d); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return nil, false
	}
	if err := d.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return nil, false
	}
	return &d, true
}

func writeDeadlineError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, models.ErrDeadlineNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
	case errors.Is(err, models.ErrCategoryNotFound):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "CATEGORY_NOT_FOUND"})
	default:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save deadline"})
	}
}

// CreateDeadline handles POST /api/deadlines.
func (h *TargetHandler) CreateDeadline(w http.ResponseWriter, r *http.Request) {
	d, ok := h.decodeDeadline(w, r)
	if !ok {
		return
	}
	created, err := h.deadlines.Create(r.Context(), auth.UserID(r.Context()), d)
	if err != nil {
		writeDeadlineError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

// UpdateDeadline handles PUT /api/deadlines/{id}.
func (h *TargetHandler) UpdateDeadline(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid deadline id"})
		return
	}
	d, ok := h.decodeDeadline(w, r)
	if !ok {
		return
	}
	d.ID = id
	updated, err := h.deadlines.Update(r.Context(), auth.UserID(r.Context()), d)
	if err != nil {
		writeDeadlineError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

// DeleteDeadline handles DELETE /api/deadlines/{id}.
func (h *TargetHandler) DeleteDeadline(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid deadline id"})
		return
	}
	if err := h.deadlines.Delete(r.Context(), auth.UserID(r.Context()), id); err != nil {
		writeDeadlineError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
