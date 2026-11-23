package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"cadence/internal/auth"
	"cadence/internal/models"
	"cadence/internal/repository"
)

// ReactionNotifier tells a block's owner about a new reaction (implemented by notify.Scheduler).
type ReactionNotifier interface {
	NotifyReaction(ctx context.Context, ownerID int64, reactorName, emoji string, b *models.Block)
}

type ReactionHandler struct {
	reactions *repository.ReactionRepository
	blocks    *repository.BlockRepository
	users     *repository.UserRepository
	notifier  ReactionNotifier // optional
}

func NewReactionHandler(reactions *repository.ReactionRepository, blocks *repository.BlockRepository, users *repository.UserRepository, notifier ReactionNotifier) *ReactionHandler {
	return &ReactionHandler{reactions: reactions, blocks: blocks, users: users, notifier: notifier}
}

// Reactions are the one write allowed in partner view: the signed-in user reacts to their
// partner's block. Both endpoints require ?as=partner, so the block owner is always the partner.
func (h *ReactionHandler) ids(w http.ResponseWriter, r *http.Request) (reactor, owner, id int64, ok bool) {
	if !auth.IsPartnerView(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "reactions are for your partner's blocks", "code": "NOT_PARTNER_VIEW"})
		return 0, 0, 0, false
	}
	id, ok = blockID(w, r)
	if !ok {
		return 0, 0, 0, false
	}
	return auth.ViewerID(r.Context()), auth.UserID(r.Context()), id, true
}

// Set handles PUT /api/blocks/{id}/reaction?as=partner {"emoji": "fire"}.
func (h *ReactionHandler) Set(w http.ResponseWriter, r *http.Request) {
	reactor, owner, id, ok := h.ids(w, r)
	if !ok {
		return
	}
	var req struct {
		Emoji string `json:"emoji"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	changed, err := h.reactions.Set(r.Context(), reactor, owner, id, req.Emoji)
	switch {
	case errors.Is(err, repository.ErrInvalidReaction):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	case errors.Is(err, repository.ErrNotReactable):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error(), "code": "NOT_REACTABLE"})
		return
	case err != nil:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save reaction"})
		return
	}
	b, err := h.blocks.GetByID(r.Context(), owner, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load block"})
		return
	}
	if changed && h.notifier != nil {
		name := "Your partner"
		if u, err := h.users.GetByID(r.Context(), reactor); err == nil && u.DisplayName != "" {
			name = u.DisplayName
		}
		// Push in the background: a slow push service must not slow down the tap.
		go func(b models.Block) {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			h.notifier.NotifyReaction(ctx, owner, name, req.Emoji, &b)
		}(*b)
	}
	writeJSON(w, http.StatusOK, b)
}

// Delete handles DELETE /api/blocks/{id}/reaction?as=partner (removes your own reaction).
func (h *ReactionHandler) Delete(w http.ResponseWriter, r *http.Request) {
	reactor, owner, id, ok := h.ids(w, r)
	if !ok {
		return
	}
	if err := h.reactions.Delete(r.Context(), reactor, owner, id); err != nil {
		log.Printf("reactions: delete: %v", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to remove reaction"})
		return
	}
	b, err := h.blocks.GetByID(r.Context(), owner, id)
	if errors.Is(err, repository.ErrNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "block not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load block"})
		return
	}
	writeJSON(w, http.StatusOK, b)
}
