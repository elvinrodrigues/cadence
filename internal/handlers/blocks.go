package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"cadence/internal/auth"
	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
	"cadence/internal/workload"
)

type BlockHandler struct {
	repo         *repository.BlockRepository
	settingsRepo *repository.SettingsRepository
}

func NewBlockHandler(repo *repository.BlockRepository, settingsRepo *repository.SettingsRepository) *BlockHandler {
	return &BlockHandler{
		repo:         repo,
		settingsRepo: settingsRepo,
	}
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

	blocks, err := h.repo.ListByRange(r.Context(), auth.UserID(r.Context()), startUTC, endUTC)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to list blocks"})
		return
	}

	writeJSON(w, http.StatusOK, blocks)
}

// Debt handles GET /api/blocks/debt (count and list of unresolved past blocks).
func (h *BlockHandler) Debt(w http.ResponseWriter, r *http.Request) {
	now := time.Now().UTC()

	count, err := h.repo.GetDebtCount(r.Context(), auth.UserID(r.Context()), now)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to calculate debt"})
		return
	}

	blocks, err := h.repo.GetDebtBlocks(r.Context(), auth.UserID(r.Context()), now)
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

	// Server-owned fields: never trust the client for move history or template linkage.
	b.MoveCount = 0
	b.TemplateID = nil
	b.TemplateDate = nil

	if err := b.CheckLoggedTiming(time.Now().UTC()); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "LOGGED_IN_FUTURE"})
		return
	}

	if err := h.repo.Create(r.Context(), auth.UserID(r.Context()), &b); err != nil {
		if errors.Is(err, models.ErrTaskNotFound) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "TASK_NOT_FOUND"})
			return
		}
		if errors.Is(err, models.ErrCategoryNotFound) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "CATEGORY_NOT_FOUND"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create block"})
		return
	}

	// Fetch full block with joined category info
	fullBlock, err := h.repo.GetByID(r.Context(), auth.UserID(r.Context()), b.ID)
	if err == nil {
		b = *fullBlock
	}

	writeJSON(w, http.StatusCreated, b)
}

type statusUpdateRequest struct {
	Status     string  `json:"status"`
	SkipReason *string `json:"skip_reason"`
	SkipNote   string  `json:"skip_note"`
}

// MaxSkipNoteLen caps the optional skip note (matches the database check).
const MaxSkipNoteLen = models.MaxSkipNoteLength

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

	note := strings.TrimSpace(req.SkipNote)
	if utf8.RuneCountInString(note) > MaxSkipNoteLen {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("skip note must be at most %d characters", MaxSkipNoteLen)})
		return
	}

	block, err := h.repo.UpdateStatus(r.Context(), auth.UserID(r.Context()), id, req.Status, req.SkipReason, note)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "block not found"})
			return
		}
		if errors.Is(err, models.ErrLoggedBlock) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "LOGGED_BLOCK"})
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

	block, err := h.repo.Move(r.Context(), auth.UserID(r.Context()), id, req.StartAt, req.EndAt)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "block not found"})
			return
		}
		if errors.Is(err, models.ErrLoggedBlock) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "LOGGED_BLOCK"})
			return
		}
		if errors.Is(err, models.ErrBlockRunning) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "BLOCK_RUNNING"})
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

	if err := h.repo.Update(r.Context(), auth.UserID(r.Context()), &b); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "block not found"})
			return
		}
		if errors.Is(err, models.ErrTimeChangeRequiresMove) {
			writeJSON(w, http.StatusConflict, map[string]string{
				"error": err.Error(),
				"code":  "TIME_CHANGE_REQUIRES_MOVE",
			})
			return
		}
		if errors.Is(err, models.ErrLoggedInFuture) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "LOGGED_IN_FUTURE"})
			return
		}
		if errors.Is(err, models.ErrTaskNotFound) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "TASK_NOT_FOUND"})
			return
		}
		if errors.Is(err, models.ErrCategoryNotFound) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "CATEGORY_NOT_FOUND"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to update block"})
		return
	}

	fullBlock, err := h.repo.GetByID(r.Context(), auth.UserID(r.Context()), id)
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

	if err := h.repo.Delete(r.Context(), auth.UserID(r.Context()), id); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "block not found"})
			return
		}
		if errors.Is(err, models.ErrCannotDeleteNearOrPastBlock) {
			writeJSON(w, http.StatusConflict, map[string]string{
				"error": "blocks starting within 24 hours or in the past cannot be deleted; mark them skipped with a skip reason instead",
				"code":  "CANNOT_DELETE_NEAR_OR_PAST",
			})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to delete block"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// Week handles GET /api/blocks/week?date=YYYY-MM-DD
func (h *BlockHandler) Week(w http.ResponseWriter, r *http.Request) {
	dateStr := r.URL.Query().Get("date")
	if dateStr == "" {
		dateStr = timezone.FormatInKolkata(time.Now().UTC(), "2006-01-02")
	}

	parsedDate, err := time.ParseInLocation("2006-01-02", dateStr, timezone.KolkataLocation)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid date format"})
		return
	}

	weekday := models.TimeWeekdayToCadenceDay(parsedDate.Weekday()) // 1=Mon..7=Sun
	monday := parsedDate.AddDate(0, 0, -(weekday - 1))
	sunday := monday.AddDate(0, 0, 6)

	startUTC, _, _ := timezone.DayBoundsKolkata(monday.Format("2006-01-02"))
	_, endUTC, _ := timezone.DayBoundsKolkata(sunday.Format("2006-01-02"))

	allBlocks, err := h.repo.ListByRange(r.Context(), auth.UserID(r.Context()), startUTC, endUTC)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to list blocks for week"})
		return
	}

	// Group blocks by local day in Asia/Kolkata
	blocksByDay := make(map[string][]models.Block)
	for _, b := range allBlocks {
		dayStr := timezone.FormatInKolkata(b.StartAt, "2006-01-02")
		blocksByDay[dayStr] = append(blocksByDay[dayStr], b)
	}

	awakeHours := 16.0
	if h.settingsRepo != nil {
		awakeHours = h.settingsRepo.GetAwakeHours(r.Context(), auth.UserID(r.Context()))
	}

	var days []workload.DayWorkload
	for i := 0; i < 7; i++ {
		d := monday.AddDate(0, 0, i)
		dStr := d.Format("2006-01-02")
		dayBlocks := blocksByDay[dStr]
		if dayBlocks == nil {
			dayBlocks = []models.Block{}
		}

		wl := workload.CalculateDayWorkload(dStr, dayBlocks, awakeHours)
		days = append(days, wl)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"week_start":  monday.Format("2006-01-02"),
		"week_end":    sunday.Format("2006-01-02"),
		"awake_hours": awakeHours,
		"days":        days,
	})
}

// Upcoming handles GET /api/blocks/upcoming?days=14
func (h *BlockHandler) Upcoming(w http.ResponseWriter, r *http.Request) {
	daysCount := 14
	if dStr := r.URL.Query().Get("days"); dStr != "" {
		if d, err := strconv.Atoi(dStr); err == nil && d > 0 && d <= 30 {
			daysCount = d
		}
	}

	nowUTC := time.Now().UTC()
	todayStr := timezone.FormatInKolkata(nowUTC, "2006-01-02")
	startDate, _ := time.ParseInLocation("2006-01-02", todayStr, timezone.KolkataLocation)

	startUTC, _, _ := timezone.DayBoundsKolkata(todayStr)
	lastDateStr := startDate.AddDate(0, 0, daysCount-1).Format("2006-01-02")
	_, endUTC, _ := timezone.DayBoundsKolkata(lastDateStr)

	allBlocks, err := h.repo.ListByRange(r.Context(), auth.UserID(r.Context()), startUTC, endUTC)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to list upcoming blocks"})
		return
	}

	debtBlocks, err := h.repo.GetDebtBlocks(r.Context(), auth.UserID(r.Context()), nowUTC)
	if err != nil {
		debtBlocks = []models.Block{}
	}

	// Group upcoming blocks by day
	blocksByDay := make(map[string][]models.Block)
	for _, b := range allBlocks {
		dayStr := timezone.FormatInKolkata(b.StartAt, "2006-01-02")
		blocksByDay[dayStr] = append(blocksByDay[dayStr], b)
	}

	awakeHours := 16.0
	if h.settingsRepo != nil {
		awakeHours = h.settingsRepo.GetAwakeHours(r.Context(), auth.UserID(r.Context()))
	}

	var days []workload.DayWorkload
	for i := 0; i < daysCount; i++ {
		d := startDate.AddDate(0, 0, i)
		dStr := d.Format("2006-01-02")
		dayBlocks := blocksByDay[dStr]
		if dayBlocks == nil {
			dayBlocks = []models.Block{}
		}

		wl := workload.CalculateDayWorkload(dStr, dayBlocks, awakeHours)
		days = append(days, wl)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"start_date":  todayStr,
		"days_count":  daysCount,
		"debt_count":  len(debtBlocks),
		"debt_blocks": debtBlocks,
		"days":        days,
	})
}

func blockID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid block id"})
		return 0, false
	}
	return id, true
}

func writeActualError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, repository.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "block not found"})
	case errors.Is(err, models.ErrLoggedBlock):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "LOGGED_BLOCK"})
	case errors.Is(err, models.ErrNotStarted):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "NOT_STARTED"})
	case errors.Is(err, models.ErrAnotherRunning):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "ANOTHER_RUNNING"})
	case errors.Is(err, models.ErrInvalidActualTimes):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "INVALID_ACTUAL_TIMES"})
	default:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to update actual times"})
	}
}

// Start handles POST /api/blocks/{id}/start: records that work began now (stops any other running block).
func (h *BlockHandler) Start(w http.ResponseWriter, r *http.Request) {
	id, ok := blockID(w, r)
	if !ok {
		return
	}
	at, ok := actionTime(w, r, time.Now().UTC())
	if !ok {
		return
	}
	b, err := h.repo.Start(r.Context(), auth.UserID(r.Context()), id, at)
	if err != nil {
		writeActualError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

// Stop handles POST /api/blocks/{id}/stop: records that work ended now.
func (h *BlockHandler) Stop(w http.ResponseWriter, r *http.Request) {
	id, ok := blockID(w, r)
	if !ok {
		return
	}
	at, ok := actionTime(w, r, time.Now().UTC())
	if !ok {
		return
	}
	b, err := h.repo.Stop(r.Context(), auth.UserID(r.Context()), id, at)
	if err != nil {
		writeActualError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

type actualRequest struct {
	ActualStartAt *time.Time `json:"actual_start_at"`
	ActualEndAt   *time.Time `json:"actual_end_at"`
}

// SetActual handles PUT /api/blocks/{id}/actual to correct or clear the recorded times.
func (h *BlockHandler) SetActual(w http.ResponseWriter, r *http.Request) {
	id, ok := blockID(w, r)
	if !ok {
		return
	}
	var req actualRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	b, err := h.repo.SetActual(r.Context(), auth.UserID(r.Context()), id, req.ActualStartAt, req.ActualEndAt, time.Now().UTC())
	if err != nil {
		writeActualError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

// Running handles GET /api/blocks/running: the block being worked on now, or null.
func (h *BlockHandler) Running(w http.ResponseWriter, r *http.Request) {
	b, err := h.repo.Running(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load running block"})
		return
	}
	if b == nil {
		writeJSON(w, http.StatusOK, nil)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

type replanRequest struct {
	Moves []repository.ReplanMove `json:"moves"`
	Drops []repository.ReplanDrop `json:"drops"`
}

// Replan handles POST /api/blocks/replan: shift and drop several of today's blocks at once,
// all-or-nothing.
func (h *BlockHandler) Replan(w http.ResponseWriter, r *http.Request) {
	var req replanRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	for i := range req.Drops {
		req.Drops[i].Note = strings.TrimSpace(req.Drops[i].Note)
	}
	if err := repository.ValidateReplan(req.Moves, req.Drops); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	err := h.repo.Replan(r.Context(), auth.UserID(r.Context()), req.Moves, req.Drops, time.Now().UTC())
	var conflict *repository.ErrReplanConflict
	if errors.As(err, &conflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "code": "REPLAN_CONFLICT", "block_id": conflict.BlockID})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to re-plan"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"moved": len(req.Moves), "dropped": len(req.Drops)})
}

// MaxOfflineAge bounds how old a queued offline start/stop may be.
const MaxOfflineAge = 24 * time.Hour

// actionTime reads the optional {"at": "..."} body of start/stop: when the tap happened, for
// actions queued while offline. Without it (or with an empty body) the action happens now.
// A time in the future or more than a day old is refused.
func actionTime(w http.ResponseWriter, r *http.Request, now time.Time) (time.Time, bool) {
	var req struct {
		At *time.Time `json:"at"`
	}
	if r.Body != nil {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
			return time.Time{}, false
		}
	}
	if req.At == nil {
		return now, true
	}
	at := req.At.UTC()
	if at.After(now.Add(time.Minute)) || at.Before(now.Add(-MaxOfflineAge)) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "at must be within the last 24 hours", "code": "BAD_ACTION_TIME"})
		return time.Time{}, false
	}
	if at.After(now) {
		at = now
	}
	return at, true
}
