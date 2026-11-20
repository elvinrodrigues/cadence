package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"time"

	"golang.org/x/crypto/bcrypt"

	"cadence/internal/config"
	"cadence/internal/repository"
)

const SessionCookieName = "cadence_session"
const SessionDuration = 30 * 24 * time.Hour

type AuthHandler struct {
	cfg         *config.Config
	sessionRepo *repository.SessionRepository
	limiter     *IPRateLimiter
}

func NewAuthHandler(cfg *config.Config, sessionRepo *repository.SessionRepository, limiter *IPRateLimiter) *AuthHandler {
	return &AuthHandler{
		cfg:         cfg,
		sessionRepo: sessionRepo,
		limiter:     limiter,
	}
}

type loginRequest struct {
	Password string `json:"password"`
}

func (h *AuthHandler) Login(w http.ResponseWriter, r *http.Request) {
	ip := ExtractClientIP(r, ClientIPConfig{
		TrustedProxy: h.cfg.TrustedProxy,
		Header:       h.cfg.ClientIPHeader,
		Hops:         h.cfg.TrustedProxyHops,
	})
	if !h.limiter.Allow(ip) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"error": "too many login attempts; please try again later",
		})
		return
	}

	var req loginRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	if err := bcrypt.CompareHashAndPassword([]byte(h.cfg.AuthPasswordHash), []byte(req.Password)); err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid credentials"})
		return
	}

	// Password valid -> reset rate limit
	h.limiter.Reset(ip)

	// Generate 32 bytes cryptographically secure random token
	tokenBytes := make([]byte, 32)
	if _, err := rand.Read(tokenBytes); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to generate session"})
		return
	}
	rawToken := hex.EncodeToString(tokenBytes)
	tokenHash := repository.HashToken(rawToken)

	// Persist only the token hash
	if err := h.sessionRepo.Create(r.Context(), tokenHash, SessionDuration); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to store session"})
		return
	}

	// Opportunistically purge expired sessions; failure here must not block login.
	if err := h.sessionRepo.CleanExpired(r.Context()); err != nil {
		log.Printf("failed to clean expired sessions: %v", err)
	}

	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    rawToken,
		Path:     "/",
		Expires:  time.Now().Add(SessionDuration),
		MaxAge:   int(SessionDuration.Seconds()),
		HttpOnly: true,
		Secure:   !h.cfg.IsDev(),
		SameSite: http.SameSiteLaxMode,
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"message": "logged in successfully",
	})
}

func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) {
	if cookie, err := r.Cookie(SessionCookieName); err == nil && cookie.Value != "" {
		tokenHash := repository.HashToken(cookie.Value)
		_ = h.sessionRepo.Delete(r.Context(), tokenHash)
	}

	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		Expires:  time.Unix(0, 0),
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   !h.cfg.IsDev(),
		SameSite: http.SameSiteLaxMode,
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"message": "logged out successfully",
	})
}

func (h *AuthHandler) Me(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"authenticated": true,
	})
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
