package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

type BlockHandler struct {
	repo *repository.BlockRepository
}

func NewBlockHandler(repo *repository.BlockRepository) *BlockHandler {
	return &BlockHandler{repo: repo}
}

// List handles GET /api/blocks?date=YYYY-MM-DD or ?from=...&to=...
func (h *BlockHandler) List(w http.ResponseWriter, r *http.Request) {
	dateStr := r.URL.Query().Get("date")
	fromStr := r.URL.Query().Get("from")
	toStr := r.URL.Query().Get("to")

	var startUTC, endUTC time.Time
	var err error

	if dateStr != "" {
		startUTC, endUTC, err = timezone.DayBoundsKolkata(dateStr)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	} else if fromStr != "" && toStr != "" {
		startUTC, err = time.Parse(time.RFC3339, fromStr)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid from timestamp, expected RFC3339"})
			return
		}
		endUTC, err = time.Parse(time.RFC3339, toStr)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid to timestamp, expected RFC3339"})
			return
		}
	} else {
		// Default to today in Asia/Kolkata
		todayKolkata := timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
		startUTC, endUTC, _ = timezone.DayBoundsKolkata(todayKolkata)
	}

	blocks, err := h.repo.ListByRange(r.Context(), startUTC, endUTC)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to list blocks"})
		return
	}

	writeJSON(w, http.StatusOK, blocks)
}

// Debt handles GET /api/blocks/debt (count and list of unresolved past blocks).
func (h *BlockHandler) Debt(w http.ResponseWriter, r *http.Request) {
	now := time.Now().UTC()

	count, err := h.repo.GetDebtCount(r.Context(), now)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to calculate debt"})
		return
	}

	blocks, err := h.repo.GetDebtBlocks(r.Context(), now)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to list debt blocks"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"count":  count,
		"blocks": blocks,
	})
}

// Create handles POST /api/blocks.
func (h *BlockHandler) Create(w http.ResponseWriter, r *http.Request) {
	var b models.Block
	if err := json.NewDecoder(r.Body).Decode(&b); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	if err := b.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	if err := h.repo.Create(r.Context(), &b); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create block"})
		return
	}

	// Fetch full block with joined category info
	fullBlock, err := h.repo.GetByID(r.Context(), b.ID)
	if err == nil {
		b = *fullBlock
	}

	writeJSON(w, http.StatusCreated, b)
}

type statusUpdateRequest struct {
	Status     string  `json:"status"`
	SkipReason *string `json:"skip_reason"`
}

// UpdateStatus handles PATCH /api/blocks/{id}/status.
func (h *BlockHandler) UpdateStatus(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid block id"})
		return
	}

	var req statusUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	block, err := h.repo.UpdateStatus(r.Context(), id, req.Status, req.SkipReason)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "block not found"})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, block)
}

type moveRequest struct {
	StartAt time.Time `json:"start_at"`
	EndAt   time.Time `json:"end_at"`
}

// Move handles PATCH /api/blocks/{id}/move.
func (h *BlockHandler) Move(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid block id"})
		return
	}

	var req moveRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	block, err := h.repo.Move(r.Context(), id, req.StartAt, req.EndAt)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "block not found"})
			return
		}
		if errors.Is(err, models.ErrMaxMovesExceeded) {
			writeJSON(w, http.StatusBadRequest, map[string]any{
				"error": err.Error(),
				"code":  "MAX_MOVES_EXCEEDED",
			})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, block)
}

// Update handles PUT /api/blocks/{id}.
func (h *BlockHandler) Update(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid block id"})
		return
	}

	var b models.Block
	if err := json.NewDecoder(r.Body).Decode(&b); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	b.ID = id
	if err := b.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	if err := h.repo.Update(r.Context(), &b); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "block not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to update block"})
		return
	}

	fullBlock, err := h.repo.GetByID(r.Context(), id)
	if err == nil {
		b = *fullBlock
	}

	writeJSON(w, http.StatusOK, b)
}

// Delete handles DELETE /api/blocks/{id}.
func (h *BlockHandler) Delete(w http.ResponseWriter, r *http.Request) {
	idStr := r.PathValue("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid block id"})
		return
	}

	if err := h.repo.Delete(r.Context(), id); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "block not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to delete block"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
