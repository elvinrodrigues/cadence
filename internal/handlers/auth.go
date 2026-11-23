package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"golang.org/x/crypto/bcrypt"

	"cadence/internal/auth"
	"cadence/internal/config"
	"cadence/internal/models"
	"cadence/internal/repository"
)

const SessionCookieName = "cadence_session"
const SessionDuration = 30 * 24 * time.Hour

type AuthHandler struct {
	cfg         *config.Config
	sessionRepo *repository.SessionRepository
	userRepo    *repository.UserRepository
	limiter     *IPRateLimiter
}

func NewAuthHandler(cfg *config.Config, sessionRepo *repository.SessionRepository, userRepo *repository.UserRepository, limiter *IPRateLimiter) *AuthHandler {
	return &AuthHandler{
		cfg:         cfg,
		sessionRepo: sessionRepo,
		userRepo:    userRepo,
		limiter:     limiter,
	}
}

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// legacyOwnerID is the original single user; until they set their own password
// they keep signing in with AUTH_PASSWORD_HASH.
const legacyOwnerID int64 = 1

// dummyHash is compared against when the username is unknown, so a wrong username
// and a wrong password take the same time and give the same answer.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("cadence-unknown-user"), bcrypt.DefaultCost)

// passwordHashFor returns the hash to check for a user ("" when they cannot sign in).
func (h *AuthHandler) passwordHashFor(u *models.User) string {
	if u.PasswordHash != "" {
		return u.PasswordHash
	}
	if u.ID == legacyOwnerID {
		return h.cfg.AuthPasswordHash
	}
	return ""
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

	var user *models.User
	hash := dummyHash
	if username, err := models.NormalizeUsername(req.Username); err == nil {
		u, err := h.userRepo.GetByUsername(r.Context(), username)
		if err != nil && !errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to check credentials"})
			return
		}
		if u != nil {
			if stored := h.passwordHashFor(u); stored != "" {
				user, hash = u, []byte(stored)
			}
		}
	}
	if err := bcrypt.CompareHashAndPassword(hash, []byte(req.Password)); err != nil || user == nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid username or password"})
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
	if err := h.sessionRepo.Create(r.Context(), tokenHash, user.ID, SessionDuration); err != nil {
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
		"user":    publicUser(user),
	})
}

// publicUser is what the client sees about a person.
func publicUser(u *models.User) map[string]any {
	return map[string]any{"id": u.ID, "username": u.Username, "display_name": u.DisplayName}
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

// Me returns the signed-in user and their partner (if linked).
func (h *AuthHandler) Me(w http.ResponseWriter, r *http.Request) {
	u, err := h.userRepo.GetByID(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load user"})
		return
	}
	resp := map[string]any{"authenticated": true, "user": publicUser(u), "partner": nil}
	if u.PartnerID != nil {
		if p, err := h.userRepo.GetByID(r.Context(), *u.PartnerID); err == nil {
			resp["partner"] = publicUser(p)
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
