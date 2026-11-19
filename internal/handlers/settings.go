package handlers

import (
	"encoding/json"
	"net/http"

	"cadence/internal/repository"
)

type SettingsHandler struct {
	repo *repository.SettingsRepository
}

func NewSettingsHandler(repo *repository.SettingsRepository) *SettingsHandler {
	return &SettingsHandler{repo: repo}
}

func (h *SettingsHandler) GetAll(w http.ResponseWriter, r *http.Request) {
	settings, err := h.repo.GetAll(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load settings"})
		return
	}
	writeJSON(w, http.StatusOK, settings)
}

func (h *SettingsHandler) Update(w http.ResponseWriter, r *http.Request) {
	var body map[string]string
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	for k, v := range body {
		if err := h.repo.Set(r.Context(), k, v); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save setting"})
			return
		}
	}

	settings, _ := h.repo.GetAll(r.Context())
	writeJSON(w, http.StatusOK, settings)
}
