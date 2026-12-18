package handlers

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"math"
	"net/http"
	"strings"
	"time"

	"cadence/internal/auth"
	"cadence/internal/config"
	"cadence/internal/models"
	"cadence/internal/repository"
)

const (
	SessionCookieName = "cadence_session"
	SessionDuration   = 30 * 24 * time.Hour
	maxAuthBodyBytes  = 16 << 10
)

type AuthLimiters struct {
	Login     *IPRateLimiter
	Register  *IPRateLimiter
	Invite    *IPRateLimiter
	Sensitive *IPRateLimiter
	Demo      *IPRateLimiter
}

type AuthHandler struct {
	cfg         *config.Config
	sessionRepo *repository.SessionRepository
	userRepo    *repository.UserRepository
	inviteRepo  *repository.InviteRepository
	demoRepo    *repository.DemoRepository
	limiters    AuthLimiters
}

func NewAuthHandler(
	cfg *config.Config,
	sessionRepo *repository.SessionRepository,
	userRepo *repository.UserRepository,
	inviteRepo *repository.InviteRepository,
	limiters AuthLimiters,
) *AuthHandler {
	if limiters.Login == nil {
		limiters.Login = NewIPRateLimiter(5, 15*time.Minute)
	}
	if limiters.Register == nil {
		limiters.Register = NewIPRateLimiter(5, time.Hour)
	}
	if limiters.Invite == nil {
		limiters.Invite = NewIPRateLimiter(15, 15*time.Minute)
	}
	if limiters.Sensitive == nil {
		limiters.Sensitive = NewIPRateLimiter(5, 15*time.Minute)
	}
	if limiters.Demo == nil {
		limiters.Demo = NewIPRateLimiter(10, 15*time.Minute)
	}
	return &AuthHandler{
		cfg:         cfg,
		sessionRepo: sessionRepo,
		userRepo:    userRepo,
		inviteRepo:  inviteRepo,
		limiters:    limiters,
	}
}

// SetDemoRepo attaches the demo sandbox repository when demo mode is enabled.
func (h *AuthHandler) SetDemoRepo(d *repository.DemoRepository) {
	h.demoRepo = d
}

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type registerRequest struct {
	Token       string `json:"token"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Password    string `json:"password"`
}

type inviteCheckRequest struct {
	Token string `json:"token"`
}

type updateAccountRequest struct {
	DisplayName string `json:"display_name"`
}

type changePasswordRequest struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

func (h *AuthHandler) clientIP(r *http.Request) string {
	return ExtractClientIP(r, ClientIPConfig{
		TrustedProxy: h.cfg.TrustedProxy,
		Header:       h.cfg.ClientIPHeader,
		Hops:         h.cfg.TrustedProxyHops,
	})
}

func decodeAuthJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxAuthBodyBytes)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return false
	}
	return true
}

func randomHexToken(numBytes int) (string, error) {
	b := make([]byte, numBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func cookieMaxAge(expiresAt time.Time) int {
	d := time.Until(expiresAt)
	if d <= 0 {
		return 0
	}
	return int(math.Ceil(d.Seconds()))
}

func setSessionCookieAt(w http.ResponseWriter, cfg *config.Config, rawToken string, expiresAt time.Time) {
	exp := expiresAt.UTC().Truncate(time.Second)
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    rawToken,
		Path:     "/",
		Expires:  exp,
		MaxAge:   cookieMaxAge(exp),
		HttpOnly: true,
		Secure:   !cfg.IsDev(),
		SameSite: http.SameSiteLaxMode,
	})
}

func setSessionCookie(w http.ResponseWriter, cfg *config.Config, rawToken string) {
	setSessionCookieAt(w, cfg, rawToken, time.Now().UTC().Truncate(time.Second).Add(SessionDuration))
}

func setCSRFCookieAt(w http.ResponseWriter, cfg *config.Config, rawCSRF string, expiresAt time.Time) {
	exp := expiresAt.UTC().Truncate(time.Second)
	http.SetCookie(w, &http.Cookie{
		Name:     CSRFCookieName,
		Value:    rawCSRF,
		Path:     "/",
		Expires:  exp,
		MaxAge:   cookieMaxAge(exp),
		HttpOnly: false,
		Secure:   !cfg.IsDev(),
		SameSite: http.SameSiteLaxMode,
	})
}

func setCSRFCookie(w http.ResponseWriter, cfg *config.Config, rawCSRF string) {
	setCSRFCookieAt(w, cfg, rawCSRF, time.Now().UTC().Truncate(time.Second).Add(SessionDuration))
}

func clearAuthCookies(w http.ResponseWriter, cfg *config.Config) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		Expires:  time.Unix(0, 0),
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   !cfg.IsDev(),
		SameSite: http.SameSiteLaxMode,
	})
	http.SetCookie(w, &http.Cookie{
		Name:     CSRFCookieName,
		Value:    "",
		Path:     "/",
		Expires:  time.Unix(0, 0),
		MaxAge:   -1,
		HttpOnly: false,
		Secure:   !cfg.IsDev(),
		SameSite: http.SameSiteLaxMode,
	})
}

func (h *AuthHandler) issueSessionAt(w http.ResponseWriter, r *http.Request, userID int64, expiresAt time.Time) (string, error) {
	exp := expiresAt.UTC().Truncate(time.Second)
	rawSession, err := randomHexToken(32)
	if err != nil {
		return "", err
	}
	rawCSRF, err := randomHexToken(32)
	if err != nil {
		return "", err
	}
	if err := h.sessionRepo.CreateWithCSRFAt(
		r.Context(),
		repository.HashToken(rawSession),
		repository.HashToken(rawCSRF),
		userID,
		exp,
	); err != nil {
		return "", err
	}

	if err := h.sessionRepo.CleanExpired(r.Context()); err != nil {
		log.Printf("failed to clean expired sessions: %v", err)
	}

	setSessionCookieAt(w, h.cfg, rawSession, exp)
	setCSRFCookieAt(w, h.cfg, rawCSRF, exp)
	return rawCSRF, nil
}

func (h *AuthHandler) issueSession(w http.ResponseWriter, r *http.Request, userID int64) (string, error) {
	return h.issueSessionAt(w, r, userID, time.Now().UTC().Truncate(time.Second).Add(SessionDuration))
}

// CSRF issues or heals a double-submit CSRF token (bound to the active session when signed in)
// and returns non-sensitive auth capability flags.
func (h *AuthHandler) CSRF(w http.ResponseWriter, r *http.Request) {
	if cookie, err := r.Cookie(SessionCookieName); err == nil && cookie.Value != "" {
		sessTokenHash := repository.HashToken(cookie.Value)
		if info, valid, err := h.sessionRepo.ValidateSession(r.Context(), sessTokenHash); err == nil && valid {
			var token string
			if c, cErr := r.Cookie(CSRFCookieName); cErr == nil && c.Value != "" {
				if info.CSRFTokenHash == "" {
					token = c.Value
					_ = h.sessionRepo.SetCSRFHash(r.Context(), sessTokenHash, repository.HashToken(token))
				} else if subtle.ConstantTimeCompare([]byte(repository.HashToken(c.Value)), []byte(info.CSRFTokenHash)) == 1 {
					token = c.Value
				}
			}
			if token == "" {
				var genErr error
				token, genErr = randomHexToken(32)
				if genErr != nil {
					writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to initialize session security"})
					return
				}
				if err := h.sessionRepo.UpdateCSRFHash(r.Context(), sessTokenHash, repository.HashToken(token)); err != nil {
					writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to refresh session security"})
					return
				}
				csrfExpiry := info.ExpiresAt
				if info.IsDemo && info.DemoExpiresAt != nil {
					csrfExpiry = *info.DemoExpiresAt
				}
				setCSRFCookieAt(w, h.cfg, token, csrfExpiry)
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"csrf_token":    token,
				"public_signup": h.cfg.AllowPublicSignup,
				"demo_mode":     h.cfg.DemoMode,
			})
			return
		}
	}

	token := ""
	if c, err := r.Cookie(CSRFCookieName); err == nil && c.Value != "" {
		token = c.Value
	}
	if token == "" {
		var err error
		token, err = randomHexToken(32)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to initialize session security"})
			return
		}
		setCSRFCookie(w, h.cfg, token)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"csrf_token":    token,
		"public_signup": h.cfg.AllowPublicSignup,
		"demo_mode":     h.cfg.DemoMode,
	})
}

func (h *AuthHandler) Login(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "account sign-in is disabled in demo mode; use Try Demo",
			"code":  "DEMO_RESTRICTED",
		})
		return
	}
	ip := h.clientIP(r)
	if !h.limiters.Login.Allow(ip) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"error": "too many login attempts; please try again later",
		})
		return
	}

	var req loginRequest
	if !decodeAuthJSON(w, r, &req) {
		return
	}

	var user *models.User
	hash := auth.DummyHash()
	if username, err := models.NormalizeUsername(req.Username); err == nil {
		u, err := h.userRepo.GetByUsername(r.Context(), username)
		if err != nil && !errors.Is(err, repository.ErrNotFound) {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to check credentials"})
			return
		}
		if u != nil && u.PasswordHash != "" {
			user, hash = u, u.PasswordHash
		}
	}

	valid, needsRehash, err := auth.VerifyPassword(r.Context(), hash, req.Password)
	if err != nil {
		if errors.Is(err, auth.ErrHashBusy) {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
			return
		}
		if user != nil {
			log.Printf("password verification error for user %d: %v", user.ID, err)
		}
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid username or password"})
		return
	}
	if !valid || user == nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid username or password"})
		return
	}

	var upgraded string
	if needsRehash {
		if uHash, err := auth.HashPassword(r.Context(), req.Password); err == nil {
			upgraded = uHash
		}
	}

	rawSession, err := randomHexToken(32)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to store session"})
		return
	}
	rawCSRF, err := randomHexToken(32)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to store session"})
		return
	}

	ok, err := h.sessionRepo.CreateIfPasswordMatches(
		r.Context(),
		user.ID,
		user.PasswordHash,
		upgraded,
		repository.HashToken(rawSession),
		repository.HashToken(rawCSRF),
		SessionDuration,
	)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to store session"})
		return
	}
	if !ok {
		// Password changed concurrently while login verification was in flight.
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid username or password"})
		return
	}

	h.limiters.Login.Reset(ip)

	if err := h.sessionRepo.CleanExpired(r.Context()); err != nil {
		log.Printf("failed to clean expired sessions: %v", err)
	}
	setSessionCookie(w, h.cfg, rawSession)
	setCSRFCookie(w, h.cfg, rawCSRF)

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"message":    "logged in successfully",
		"user":       publicUser(user),
		"csrf_token": rawCSRF,
	})
}

func (h *AuthHandler) CheckInvite(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "invitations are disabled in demo mode",
			"code":  "DEMO_RESTRICTED",
		})
		return
	}
	ip := h.clientIP(r)
	if !h.limiters.Invite.Allow(ip) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"error": "too many requests; please try again later",
		})
		return
	}

	var req inviteCheckRequest
	if !decodeAuthJSON(w, r, &req) {
		return
	}
	token := strings.TrimSpace(req.Token)
	if token == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invitation token is required"})
		return
	}

	inv, err := h.inviteRepo.InspectAccountInvite(r.Context(), repository.HashToken(token))
	if err != nil {
		writeInviteError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"valid":        true,
		"username":     inv.Username,
		"display_name": inv.DisplayName,
		"expires_at":   inv.ExpiresAt,
	})
}

func (h *AuthHandler) Register(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "registration is disabled in demo mode",
			"code":  "DEMO_RESTRICTED",
		})
		return
	}
	ip := h.clientIP(r)
	if !h.limiters.Register.Allow(ip) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"error": "too many registration attempts; please try again later",
		})
		return
	}

	var req registerRequest
	if !decodeAuthJSON(w, r, &req) {
		return
	}

	token := strings.TrimSpace(req.Token)
	if token == "" && !h.cfg.AllowPublicSignup {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "registration is invite-only",
		})
		return
	}

	username, err := models.NormalizeUsername(req.Username)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	displayName, err := models.NormalizeDisplayName(req.DisplayName)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := auth.ValidatePassword(req.Password); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if strings.EqualFold(req.Password, username) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "password cannot match username"})
		return
	}

	pwHash, err := auth.HashPassword(r.Context(), req.Password)
	if err != nil {
		if errors.Is(err, auth.ErrHashBusy) {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to process password"})
		return
	}

	var u *models.User
	if token != "" {
		u, err = h.inviteRepo.ConsumeAndCreateUser(r.Context(), repository.HashToken(token), username, displayName, pwHash)
		if err != nil {
			if errors.Is(err, repository.ErrUsernameTaken) {
				writeJSON(w, http.StatusConflict, map[string]string{"error": "username already exists"})
				return
			}
			writeInviteError(w, err)
			return
		}
	} else {
		u, err = h.userRepo.CreateWithDefaults(r.Context(), username, displayName, pwHash)
		if err != nil {
			if errors.Is(err, repository.ErrUsernameTaken) {
				writeJSON(w, http.StatusConflict, map[string]string{"error": "username already exists"})
				return
			}
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create account"})
			return
		}
	}

	rawCSRF, err := h.issueSession(w, r, u.ID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "account created, but failed to start session"})
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"ok":         true,
		"message":    "account created successfully",
		"user":       publicUser(u),
		"csrf_token": rawCSRF,
	})
}

func writeInviteError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, repository.ErrInviteInvalid):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "invitation link is invalid", "code": "INVITE_INVALID"})
	case errors.Is(err, repository.ErrInviteExpired):
		writeJSON(w, http.StatusGone, map[string]string{"error": "invitation link has expired", "code": "INVITE_EXPIRED"})
	case errors.Is(err, repository.ErrInviteConsumed):
		writeJSON(w, http.StatusGone, map[string]string{"error": "invitation link has already been used", "code": "INVITE_USED"})
	case errors.Is(err, repository.ErrInviteRevoked):
		writeJSON(w, http.StatusGone, map[string]string{"error": "invitation link was revoked", "code": "INVITE_REVOKED"})
	default:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to verify invitation"})
	}
}

// publicUser is what the client sees about a person.
func publicUser(u *models.User) map[string]any {
	return map[string]any{"id": u.ID, "username": u.Username, "display_name": u.DisplayName}
}

func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) {
	if cookie, err := r.Cookie(SessionCookieName); err == nil && cookie.Value != "" {
		tokenHash := repository.HashToken(cookie.Value)
		var demoUserID int64
		var isDemo bool
		if h.cfg.DemoMode && h.demoRepo != nil {
			if uid, demo, found, lookupErr := h.sessionRepo.LookupSessionUser(r.Context(), tokenHash); lookupErr == nil && found && demo {
				demoUserID = uid
				isDemo = true
			}
		}
		_ = h.sessionRepo.Delete(r.Context(), tokenHash)
		if isDemo {
			if err := h.demoRepo.DeleteDemoVisitorPair(r.Context(), demoUserID); err != nil {
				log.Printf("failed to delete demo visitor on logout: %v", err)
			}
		}
	}

	clearAuthCookies(w, h.cfg)

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"message": "logged out successfully",
	})
}

// StartDemo provisions an isolated temporary demo visitor + partner sandbox in one click.
func (h *AuthHandler) StartDemo(w http.ResponseWriter, r *http.Request) {
	if !h.cfg.DemoMode || h.demoRepo == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "demo mode is not enabled"})
		return
	}
	ip := h.clientIP(r)
	if !h.limiters.Demo.Allow(ip) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"error": "too many demo sessions requested; please try again shortly",
		})
		return
	}

	visitor, partner, err := h.demoRepo.CreateDemoVisitor(r.Context(), h.cfg.DemoSessionTTL, h.cfg.DemoMaxVisitors)
	if err != nil {
		if errors.Is(err, repository.ErrDemoCapacityReached) {
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to initialize demo session"})
		return
	}

	demoExpiry := time.Now().UTC().Truncate(time.Second).Add(h.cfg.DemoSessionTTL)
	if visitor.DemoExpiresAt != nil {
		demoExpiry = visitor.DemoExpiresAt.UTC()
	}
	rawCSRF, err := h.issueSessionAt(w, r, visitor.ID, demoExpiry)
	if err != nil {
		_ = h.demoRepo.DeleteDemoVisitorPair(r.Context(), visitor.ID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to store demo session"})
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"ok":              true,
		"demo":            true,
		"demo_expires_at": demoExpiry,
		"user":            publicUser(visitor),
		"partner":         publicUser(partner),
		"csrf_token":      rawCSRF,
	})
}

// ResetDemo wipes and re-seeds the active visitor's temporary demo sandbox,
// extending visitor, partner, session, and browser cookie expiration consistently.
func (h *AuthHandler) ResetDemo(w http.ResponseWriter, r *http.Request) {
	if !h.cfg.DemoMode || h.demoRepo == nil || !auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "demo reset is only available in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
	if !h.limiters.Demo.Allow(h.clientIP(r)) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"error": "too many demo resets; please try again shortly",
		})
		return
	}

	expiresAt, err := h.demoRepo.ResetDemoVisitor(r.Context(), auth.UserID(r.Context()), h.cfg.DemoSessionTTL)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to reset demo data"})
		return
	}

	if sessCookie, err := r.Cookie(SessionCookieName); err == nil && sessCookie.Value != "" {
		setSessionCookieAt(w, h.cfg, sessCookie.Value, expiresAt)
	}
	var csrfOut string
	if csrfCookie, err := r.Cookie(CSRFCookieName); err == nil && csrfCookie.Value != "" {
		setCSRFCookieAt(w, h.cfg, csrfCookie.Value, expiresAt)
		csrfOut = csrfCookie.Value
	}

	resp := map[string]any{
		"ok":              true,
		"message":         "demo data reset to fresh sample state",
		"demo_expires_at": expiresAt,
	}
	if csrfOut != "" {
		resp["csrf_token"] = csrfOut
	}
	writeJSON(w, http.StatusOK, resp)
}

// LogoutAll revokes all active sessions for the signed-in user.
func (h *AuthHandler) LogoutAll(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode || auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "disabled in demo mode", "code": "DEMO_RESTRICTED"})
		return
	}
	ip := h.clientIP(r)
	if !h.limiters.Sensitive.Allow(ip) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"error": "too many requests; please try again later",
		})
		return
	}

	uid := auth.UserID(r.Context())
	if _, err := h.sessionRepo.DeleteByUserID(r.Context(), uid); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to revoke sessions"})
		return
	}

	clearAuthCookies(w, h.cfg)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"message": "signed out from all devices",
	})
}

// Me returns the signed-in user, their partner (if linked), and ensures a valid CSRF cookie.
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

	// Ensure the client has a valid session-bound CSRF cookie (recovering automatically if
	// the cookie is missing or mismatched with the active session).
	var csrfOut string
	sessionCSRFHash := auth.SessionCSRFHash(r.Context())
	sessionTokenHash := auth.SessionTokenHash(r.Context())
	csrfCookie, cookieErr := r.Cookie(CSRFCookieName)
	if cookieErr == nil && csrfCookie.Value != "" && (sessionCSRFHash == "" || subtle.ConstantTimeCompare([]byte(repository.HashToken(csrfCookie.Value)), []byte(sessionCSRFHash)) == 1) {
		csrfOut = csrfCookie.Value
		if sessionCSRFHash == "" && sessionTokenHash != "" {
			_ = h.sessionRepo.SetCSRFHash(r.Context(), sessionTokenHash, repository.HashToken(csrfCookie.Value))
		}
	} else if sessionTokenHash != "" {
		if rawCSRF, err := randomHexToken(32); err == nil {
			if err := h.sessionRepo.UpdateCSRFHash(r.Context(), sessionTokenHash, repository.HashToken(rawCSRF)); err == nil {
				if u.IsDemo && u.DemoExpiresAt != nil {
					setCSRFCookieAt(w, h.cfg, rawCSRF, *u.DemoExpiresAt)
				} else {
					setCSRFCookie(w, h.cfg, rawCSRF)
				}
				csrfOut = rawCSRF
			}
		}
	}

	resp := map[string]any{
		"authenticated":   true,
		"user":            publicUser(u),
		"partner":         nil,
		"demo":            u.IsDemo,
		"demo_expires_at": u.DemoExpiresAt,
	}
	if csrfOut != "" {
		resp["csrf_token"] = csrfOut
	}
	if u.PartnerID != nil {
		if p, err := h.userRepo.GetByID(r.Context(), *u.PartnerID); err == nil {
			resp["partner"] = publicUser(p)
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func (h *AuthHandler) UpdateAccount(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode || auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "profile edits are disabled in demo mode",
			"code":  "DEMO_RESTRICTED",
		})
		return
	}
	var req updateAccountRequest
	if !decodeAuthJSON(w, r, &req) {
		return
	}
	displayName, err := models.NormalizeDisplayName(req.DisplayName)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	u, err := h.userRepo.UpdateProfile(r.Context(), auth.UserID(r.Context()), displayName)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to update profile"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":   true,
		"user": publicUser(u),
	})
}

func (h *AuthHandler) ChangePassword(w http.ResponseWriter, r *http.Request) {
	if h.cfg.DemoMode || auth.IsDemo(r.Context()) {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error": "password changes are disabled in demo mode",
			"code":  "DEMO_RESTRICTED",
		})
		return
	}
	ip := h.clientIP(r)
	if !h.limiters.Sensitive.Allow(ip) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"error": "too many password change attempts; please try again later",
		})
		return
	}

	var req changePasswordRequest
	if !decodeAuthJSON(w, r, &req) {
		return
	}
	if err := auth.ValidatePassword(req.NewPassword); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	u, err := h.userRepo.GetByID(r.Context(), auth.UserID(r.Context()))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to load account"})
		return
	}
	if strings.EqualFold(req.NewPassword, u.Username) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "password cannot match username"})
		return
	}

	hashToCheck := auth.DummyHash()
	if u.PasswordHash != "" {
		hashToCheck = u.PasswordHash
	}
	valid, _, err := auth.VerifyPassword(r.Context(), hashToCheck, req.CurrentPassword)
	if err != nil {
		if errors.Is(err, auth.ErrHashBusy) {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "current password is incorrect"})
		return
	}
	if !valid || u.PasswordHash == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "current password is incorrect"})
		return
	}

	newHash, err := auth.HashPassword(r.Context(), req.NewPassword)
	if err != nil {
		if errors.Is(err, auth.ErrHashBusy) {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to hash password"})
		return
	}

	rawSession, err := randomHexToken(32)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to generate session"})
		return
	}
	rawCSRF, err := randomHexToken(32)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to generate session"})
		return
	}

	if _, err := h.userRepo.ChangePasswordAtomic(
		r.Context(),
		u.ID,
		u.PasswordHash,
		newHash,
		repository.HashToken(rawSession),
		repository.HashToken(rawCSRF),
		SessionDuration,
	); err != nil {
		if errors.Is(err, repository.ErrPasswordMismatch) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "current password is incorrect"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to update password"})
		return
	}

	setSessionCookie(w, h.cfg, rawSession)
	setCSRFCookie(w, h.cfg, rawCSRF)

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"message":    "password updated and other sessions signed out",
		"csrf_token": rawCSRF,
	})
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
