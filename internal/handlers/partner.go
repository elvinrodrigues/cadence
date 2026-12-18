package handlers

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"cadence/internal/auth"
	"cadence/internal/config"
	"cadence/internal/repository"
)

const partnerInviteTTL = 48 * time.Hour

type PartnerHandler struct {
	cfg        *config.Config
	userRepo   *repository.UserRepository
	inviteRepo *repository.InviteRepository
	limiter    *IPRateLimiter
}

func NewPartnerHandler(
	cfg *config.Config,
	userRepo *repository.UserRepository,
	inviteRepo *repository.InviteRepository,
	limiter *IPRateLimiter,
) *PartnerHandler {
	if limiter == nil {
		limiter = NewIPRateLimiter(15, 15*time.Minute)
	}
	return &PartnerHandler{
		cfg:        cfg,
		userRepo:   userRepo,
		inviteRepo: inviteRepo,
		limiter:    limiter,
	}
}

func (h *PartnerHandler) clientIP(r *http.Request) string {
	return ExtractClientIP(r, ClientIPConfig{
		TrustedProxy: h.cfg.TrustedProxy,
		Header:       h.cfg.ClientIPHeader,
		Hops:         h.cfg.TrustedProxyHops,
	})
}

// Get returns the user's current partner (if any) and their pending partner invitations.
func (h *PartnerHandler) Get(w http.ResponseWriter, r *http.Request) {
	uid := auth.UserID(r.Context())
	u, err := h.userRepo.GetByID(r.Context(), uid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load partner status"})
		return
	}

	var partner any
	if u.PartnerID != nil {
		if p, err := h.userRepo.GetByID(r.Context(), *u.PartnerID); err == nil {
			partner = publicUser(p)
		}
	}

	pending, err := h.inviteRepo.ListPendingPartnerInvites(r.Context(), uid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load pending invitations"})
		return
	}
	if pending == nil {
		pending = pending[:0]
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"partner":             partner,
		"pending_invitations": pending,
	})
}

// CreateInvite generates a single-use expiring partner invitation link.
func (h *PartnerHandler) CreateInvite(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode || auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "partner changes are disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
	if !h.limiter.Allow(h.clientIP(r)) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "too many requests; please try again later"})
		return
	}

	uid := auth.UserID(r.Context())
	rawToken, err := randomHexToken(32)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to generate invitation"})
		return
	}

	inv, err := h.inviteRepo.CreatePartnerInvite(r.Context(), repository.HashToken(rawToken), uid, partnerInviteTTL)
	if err != nil {
		if errors.Is(err, repository.ErrAlreadyHasPartner) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "disconnect your current partner before inviting another"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create partner invitation"})
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"invitation":  inv,
		"invite_path": "/settings?partner_invite=" + rawToken,
	})
}

// RevokeInvite cancels a pending partner invitation created by the signed-in user.
func (h *PartnerHandler) RevokeInvite(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode || auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "partner changes are disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid invitation id"})
		return
	}

	if err := h.inviteRepo.RevokePartnerInvite(r.Context(), id, auth.UserID(r.Context())); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "invitation not found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to revoke invitation"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// InspectInvite previews an incoming partner invitation so the recipient can give explicit consent.
func (h *PartnerHandler) InspectInvite(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode || auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "partner invitations are disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
	if !h.limiter.Allow(h.clientIP(r)) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "too many requests; please try again later"})
		return
	}

	var req inviteCheckRequest
	if !decodeAuthJSON(w, r, &req) {
		return
	}
	token := strings.TrimSpace(req.Token)
	if token == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "partner invitation token is required"})
		return
	}

	preview, err := h.inviteRepo.InspectPartnerInvite(r.Context(), repository.HashToken(token))
	if err != nil {
		if errors.Is(err, repository.ErrAlreadyHasPartner) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "this invitation is no longer available"})
			return
		}
		writeInviteError(w, err)
		return
	}

	uid := auth.UserID(r.Context())
	u, err := h.userRepo.GetByID(r.Context(), uid)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load account"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"invitation":         preview,
		"is_self":            preview.InviterID == uid,
		"viewer_has_partner": u.PartnerID != nil,
	})
}

// AcceptInvite links the signed-in user and the inviter as reciprocal partners after explicit consent.
func (h *PartnerHandler) AcceptInvite(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode || auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "partner changes are disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
	if !h.limiter.Allow(h.clientIP(r)) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "too many requests; please try again later"})
		return
	}

	var req inviteCheckRequest
	if !decodeAuthJSON(w, r, &req) {
		return
	}
	token := strings.TrimSpace(req.Token)
	if token == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "partner invitation token is required"})
		return
	}

	inviter, err := h.inviteRepo.AcceptPartnerInvite(r.Context(), repository.HashToken(token), auth.UserID(r.Context()))
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrSelfLink):
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "you cannot link your own account as partner"})
		case errors.Is(err, repository.ErrAlreadyHasPartner):
			writeJSON(w, http.StatusConflict, map[string]string{"error": "one of the accounts already has a partner"})
		default:
			writeInviteError(w, err)
		}
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"partner": publicUser(inviter),
	})
}

// DeclineInvite marks a partner invitation as declined so it cannot be accepted later.
func (h *PartnerHandler) DeclineInvite(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode || auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "partner changes are disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
	if !h.limiter.Allow(h.clientIP(r)) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "too many requests; please try again later"})
		return
	}

	var req inviteCheckRequest
	if !decodeAuthJSON(w, r, &req) {
		return
	}
	token := strings.TrimSpace(req.Token)
	if token == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "partner invitation token is required"})
		return
	}

	if err := h.inviteRepo.DeclinePartnerInvite(r.Context(), repository.HashToken(token), auth.UserID(r.Context())); err != nil {
		if errors.Is(err, repository.ErrSelfLink) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "use revoke to cancel your own invitation"})
			return
		}
		writeInviteError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// Disconnect removes the current reciprocal partner relationship.
func (h *PartnerHandler) Disconnect(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode || auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "partner changes are disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
	if err := h.userRepo.UnlinkPartner(r.Context(), auth.UserID(r.Context())); err != nil {
		if errors.Is(err, repository.ErrNoPartner) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "no partner is currently linked"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to disconnect partner"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
