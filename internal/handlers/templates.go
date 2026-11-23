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

type TemplateHandler struct {
	repo *repository.TemplateRepository
}

func NewTemplateHandler(repo *repository.TemplateRepository) *TemplateHandler {
	return &TemplateHandler{repo: repo}
}

func (h *TemplateHandler) List(w http.ResponseWriter, r *http.Request) {
	templates, err := h.repo.List(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to list templates"})
		return
	}
	writeJSON(w, http.StatusOK, templates)
}

func (h *TemplateHandler) Create(w http.ResponseWriter, r *http.Request) {
	var t models.Template
	if err := json.NewDecoder(r.Body).Decode(&t); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	if err := t.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	if err := h.repo.Create(r.Context(), auth.UserID(r.Context()), &t); err != nil {
		if errors.Is(err, models.ErrCategoryNotFound) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "CATEGORY_NOT_FOUND"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create template"})
		return
	}

	fullT, err := h.repo.GetByID(r.Context(), auth.UserID(r.Context()), t.ID)
	if err == nil {
		t = *fullT
	}

	writeJSON(w, http.StatusCreated, t)
}

func (h *TemplateHandler) Update(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid template id"})
		return
	}

	var t models.Template
	if err := json.NewDecoder(r.Body).Decode(&t); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	t.ID = id
	if err := t.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	if err := h.repo.Update(r.Context(), auth.UserID(r.Context()), &t); err != nil {
		if errors.Is(err, models.ErrCategoryNotFound) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "CATEGORY_NOT_FOUND"})
			return
		}
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "template not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to update template"})
		return
	}

	fullT, err := h.repo.GetByID(r.Context(), auth.UserID(r.Context()), id)
	if err == nil {
		t = *fullT
	}

	writeJSON(w, http.StatusOK, t)
}

func (h *TemplateHandler) Delete(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid template id"})
		return
	}

	if err := h.repo.Delete(r.Context(), auth.UserID(r.Context()), id); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "template not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to delete template"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// Apply handles POST /api/templates/apply?week=YYYY-MM-DD
func (h *TemplateHandler) Apply(w http.ResponseWriter, r *http.Request) {
	weekStr := r.URL.Query().Get("week")
	if weekStr == "" {
		// Default to current week in Asia/Kolkata
		weekStr = timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
	}

	nowUTC := time.Now().UTC()
	// Applying by hand is an explicit request, so it brings back occurrences deleted earlier.
	if _, err := h.repo.RestoreSkipped(r.Context(), auth.UserID(r.Context()), weekStr, nowUTC); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	createdCount, err := h.repo.ApplyTemplates(r.Context(), auth.UserID(r.Context()), weekStr, nowUTC)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":            true,
		"created_count": createdCount,
	})
}
