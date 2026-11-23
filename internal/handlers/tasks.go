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

type TaskHandler struct {
	repo *repository.TaskRepository
}

func NewTaskHandler(repo *repository.TaskRepository) *TaskHandler {
	return &TaskHandler{repo: repo}
}

func taskID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid task id"})
		return 0, false
	}
	return id, true
}

func writeTaskError(w http.ResponseWriter, err error, fallback string) {
	switch {
	case errors.Is(err, models.ErrTaskNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
	case errors.Is(err, models.ErrTaskTop3Full):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "TOP3_FULL"})
	case errors.Is(err, models.ErrTaskHasBlocks):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "TASK_HAS_BLOCKS"})
	default:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": fallback})
	}
}

// List handles GET /api/tasks?status=open|done|dropped|all|overdue&focus_date=YYYY-MM-DD
func (h *TaskHandler) List(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	tasks, err := h.repo.List(r.Context(), auth.UserID(r.Context()), repository.TaskFilter{
		Status:    q.Get("status"),
		FocusDate: q.Get("focus_date"),
		Today:     timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02"),
	})
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, tasks)
}

func (h *TaskHandler) Get(w http.ResponseWriter, r *http.Request) {
	id, ok := taskID(w, r)
	if !ok {
		return
	}
	t, err := h.repo.GetByID(r.Context(), auth.UserID(r.Context()), id)
	if err != nil {
		writeTaskError(w, err, "failed to get task")
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (h *TaskHandler) Create(w http.ResponseWriter, r *http.Request) {
	var t models.Task
	if err := json.NewDecoder(r.Body).Decode(&t); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	if err := t.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	created, err := h.repo.Create(r.Context(), auth.UserID(r.Context()), &t)
	if err != nil {
		if errors.Is(err, models.ErrCategoryNotFound) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeTaskError(w, err, "failed to create task")
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

// Update handles PUT /api/tasks/{id}: title, notes, category_id, priority, due_date, estimate_min.
func (h *TaskHandler) Update(w http.ResponseWriter, r *http.Request) {
	id, ok := taskID(w, r)
	if !ok {
		return
	}
	var t models.Task
	if err := json.NewDecoder(r.Body).Decode(&t); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	t.ID = id
	if err := t.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	updated, err := h.repo.Update(r.Context(), auth.UserID(r.Context()), &t)
	if err != nil {
		if errors.Is(err, models.ErrCategoryNotFound) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeTaskError(w, err, "failed to update task")
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

// SetStatus handles PATCH /api/tasks/{id}/status with {"status": "open"|"done"|"dropped"}.
func (h *TaskHandler) SetStatus(w http.ResponseWriter, r *http.Request) {
	id, ok := taskID(w, r)
	if !ok {
		return
	}
	var body struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	if !models.ValidTaskStatuses[body.Status] {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": models.ErrInvalidTaskState.Error()})
		return
	}
	t, err := h.repo.SetStatus(r.Context(), auth.UserID(r.Context()), id, body.Status, time.Now().UTC())
	if err != nil {
		writeTaskError(w, err, "failed to update task status")
		return
	}
	writeJSON(w, http.StatusOK, t)
}

// SetFocus handles PUT /api/tasks/{id}/focus with {"date": "YYYY-MM-DD"} or {"date": null}.
func (h *TaskHandler) SetFocus(w http.ResponseWriter, r *http.Request) {
	id, ok := taskID(w, r)
	if !ok {
		return
	}
	var body struct {
		Date *string `json:"date"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	if body.Date != nil && !models.ValidDate(*body.Date) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "date must be YYYY-MM-DD"})
		return
	}
	t, err := h.repo.SetFocus(r.Context(), auth.UserID(r.Context()), id, body.Date)
	if err != nil {
		if errors.Is(err, models.ErrTaskNotFound) || errors.Is(err, models.ErrTaskTop3Full) {
			writeTaskError(w, err, "")
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (h *TaskHandler) Delete(w http.ResponseWriter, r *http.Request) {
	id, ok := taskID(w, r)
	if !ok {
		return
	}
	if err := h.repo.Delete(r.Context(), auth.UserID(r.Context()), id); err != nil {
		writeTaskError(w, err, "failed to delete task")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
