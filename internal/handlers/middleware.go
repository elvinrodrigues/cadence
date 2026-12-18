package handlers

import (
	"crypto/subtle"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"cadence/internal/auth"
	"cadence/internal/config"
	"cadence/internal/repository"
)

const (
	CSRFCookieName = "cadence_csrf"
	CSRFHeaderName = "X-CSRF-Token"
	ActorHeader    = "X-Cadence-Actor"
	SessionRotate  = 24 * time.Hour
)

type Middleware struct {
	sessionRepo *repository.SessionRepository
	userRepo    *repository.UserRepository
	cfg         *config.Config
}

func NewMiddleware(sessionRepo *repository.SessionRepository, userRepo *repository.UserRepository, cfg *config.Config) *Middleware {
	if cfg == nil {
		cfg = &config.Config{AppEnv: "development", PublicURL: "https://localhost"}
	}
	return &Middleware{sessionRepo: sessionRepo, userRepo: userRepo, cfg: cfg}
}

// partnerReadable lists the reads a partner may make with ?as=partner. Everything else
// (all writes, templates, devices, debt, account info, partner management) stays private to its owner.
var partnerReadable = map[string]bool{
	"/api/blocks":          true,
	"/api/blocks/week":     true,
	"/api/blocks/upcoming": true,
	"/api/blocks/running":  true,
	"/api/tasks":           true,
	"/api/categories":      true,
	"/api/habits":          true,
	"/api/sleep":           true,
	"/api/sleep/summary":   true,
	"/api/review/day":      true,
	"/api/review/week":     true,
	"/api/settings":        true, // filtered to display-only keys by the settings handler
	"/api/targets":         true,
	"/api/deadlines":       true,
}

// isPartnerWritable is the one deliberate exception to read-only partner view: reacting to a
// partner's block (PUT/DELETE /api/blocks/{id}/reaction). The handler only ever writes the
// viewer's own reaction row and checks the block belongs to the partner.
func isPartnerWritable(method, path string) bool {
	if method != http.MethodPut && method != http.MethodDelete {
		return false
	}
	rest, ok := strings.CutPrefix(path, "/api/blocks/")
	if !ok {
		return false
	}
	id, ok := strings.CutSuffix(rest, "/reaction")
	return ok && id != "" && !strings.Contains(id, "/")
}

func isPartnerReadable(method, path string) bool {
	if method != http.MethodGet {
		return false
	}
	if partnerReadable[path] {
		return true
	}
	// GET /api/tasks/{id}
	if rest, ok := strings.CutPrefix(path, "/api/tasks/"); ok && rest != "" && !strings.Contains(rest, "/") {
		return true
	}
	return false
}

func isPublicAPIPath(method, path string) bool {
	if path == "/api/auth/csrf" && method == http.MethodGet {
		return true
	}
	if path == "/api/auth/login" || path == "/api/auth/register" || path == "/api/auth/invite/check" || path == "/api/auth/logout" || path == "/api/auth/demo" {
		return method == http.MethodPost
	}
	return false
}

// RequireAuth enforces valid session authentication on protected /api/ routes.
func (m *Middleware) RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path

		if !strings.HasPrefix(path, "/api/") || isPublicAPIPath(r.Method, path) {
			next.ServeHTTP(w, r)
			return
		}

		cookie, err := r.Cookie(SessionCookieName)
		if err != nil || cookie.Value == "" {
			m.unauthorized(w, r)
			return
		}

		tokenHash := repository.HashToken(cookie.Value)
		info, valid, err := m.sessionRepo.ValidateSession(r.Context(), tokenHash)
		if err != nil {
			log.Printf("session validation error: %v", err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "session check failed; try again"})
			return
		}
		if !valid {
			m.unauthorized(w, r)
			return
		}

		// Guard offline queue replays and multi-tab races against executing under a different account.
		if actor := strings.TrimSpace(r.Header.Get(ActorHeader)); actor != "" {
			actorID, err := strconv.ParseInt(actor, 10, 64)
			if err != nil || actorID != info.UserID {
				writeJSON(w, http.StatusConflict, map[string]string{
					"error": "signed-in account changed; please reload",
					"code":  "ACCOUNT_MISMATCH",
				})
				return
			}
		}

		// Rotate active session tokens periodically, leaving a 30s grace window on prev_token_hash
		// for concurrent requests already in flight.
		if !info.UsedPrevious && time.Since(info.RotatedAt) >= SessionRotate {
			if newRaw, err := randomHexToken(32); err == nil {
				newHash := repository.HashToken(newRaw)
				nextExp := time.Now().UTC().Truncate(time.Second).Add(SessionDuration)
				if info.IsDemo && info.DemoExpiresAt != nil {
					nextExp = info.DemoExpiresAt.UTC().Truncate(time.Second)
				}
				if rotated, err := m.sessionRepo.RotateAt(r.Context(), tokenHash, newHash, nextExp); err == nil && rotated {
					tokenHash = newHash
					setSessionCookieAt(w, m.cfg, newRaw, nextExp)
					if csrfCookie, cErr := r.Cookie(CSRFCookieName); cErr == nil && csrfCookie.Value != "" {
						setCSRFCookieAt(w, m.cfg, csrfCookie.Value, nextExp)
					}
				}
			}
		}

		ctx := auth.WithUserID(r.Context(), info.UserID)
		ctx = auth.WithSessionSecurity(ctx, tokenHash, info.CSRFTokenHash)
		ctx = auth.WithDemo(ctx, info.IsDemo)

		if r.URL.Query().Get("as") == "partner" {
			if !isPartnerReadable(r.Method, path) && !isPartnerWritable(r.Method, path) {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "your partner's data is read-only", "code": "PARTNER_READ_ONLY"})
				return
			}
			u, err := m.userRepo.GetByID(r.Context(), info.UserID)
			if err != nil {
				log.Printf("partner lookup error: %v", err)
				writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "session check failed; try again"})
				return
			}
			if u.PartnerID == nil {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "no partner linked", "code": "NO_PARTNER"})
				return
			}
			ctx = auth.WithPartnerView(ctx, info.UserID, *u.PartnerID)
		}

		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// RequireCSRF enforces cross-site request forgery checks on mutating /api/ requests,
// including login, registration, and logout.
func (m *Middleware) RequireCSRF(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			next.ServeHTTP(w, r)
			return
		}

		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			next.ServeHTTP(w, r)
			return
		}

		if sfs := strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")); sfs != "" {
			if sfs != "same-origin" && sfs != "none" {
				writeJSON(w, http.StatusForbidden, map[string]string{
					"error": "cross-site request blocked",
					"code":  "CSRF_FAILED",
				})
				return
			}
		}

		if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
			if !originAllowed(origin, r, m.cfg) {
				writeJSON(w, http.StatusForbidden, map[string]string{
					"error": "cross-origin request blocked",
					"code":  "CSRF_FAILED",
				})
				return
			}
		}

		csrfCookie, err := r.Cookie(CSRFCookieName)
		csrfHeader := strings.TrimSpace(r.Header.Get(CSRFHeaderName))
		if err != nil || csrfCookie.Value == "" || csrfHeader == "" {
			writeJSON(w, http.StatusForbidden, map[string]string{
				"error": "missing CSRF token",
				"code":  "CSRF_FAILED",
			})
			return
		}

		if subtle.ConstantTimeCompare([]byte(csrfCookie.Value), []byte(csrfHeader)) != 1 {
			writeJSON(w, http.StatusForbidden, map[string]string{
				"error": "invalid CSRF token",
				"code":  "CSRF_FAILED",
			})
			return
		}

		// For authenticated sessions with a stored CSRF hash, bind the token to the server session.
		if sessionCSRFHash := auth.SessionCSRFHash(r.Context()); sessionCSRFHash != "" {
			headerHash := repository.HashToken(csrfHeader)
			if subtle.ConstantTimeCompare([]byte(headerHash), []byte(sessionCSRFHash)) != 1 {
				writeJSON(w, http.StatusForbidden, map[string]string{
					"error": "session CSRF token mismatch",
					"code":  "CSRF_FAILED",
				})
				return
			}
		}

		next.ServeHTTP(w, r)
	})
}

func originAllowed(origin string, r *http.Request, cfg *config.Config) bool {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}

	if cfg != nil && cfg.PublicURL != "" {
		if pub, err := url.Parse(cfg.PublicURL); err == nil && pub.Host != "" {
			if strings.EqualFold(u.Host, pub.Host) && strings.EqualFold(u.Scheme, pub.Scheme) {
				return true
			}
		}
	}

	host := r.Host
	if cfg != nil && cfg.TrustedProxy {
		if xfHost := strings.TrimSpace(r.Header.Get("X-Forwarded-Host")); xfHost != "" {
			host = strings.TrimSpace(strings.Split(xfHost, ",")[0])
		}
	}
	if host != "" && strings.EqualFold(u.Host, host) {
		return true
	}

	if cfg != nil && cfg.IsDev() && isLoopbackHost(u.Hostname()) && isLoopbackHost(hostOnly(host)) {
		return true
	}

	return false
}

func isLoopbackHost(h string) bool {
	return h == "localhost" || h == "127.0.0.1" || h == "::1"
}

func hostOnly(hostport string) string {
	if h, _, ok := strings.Cut(hostport, ":"); ok {
		return h
	}
	return hostport
}

func (m *Middleware) unauthorized(w http.ResponseWriter, r *http.Request) {
	if cookie, err := r.Cookie(SessionCookieName); err == nil && cookie.Value != "" {
		clearAuthCookies(w, m.cfg)
	}
	writeJSON(w, http.StatusUnauthorized, map[string]string{
		"error": "unauthorized",
	})
}

// RequireJSON ensures mutating API requests supply application/json content type.
func RequireJSON(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			method := r.Method
			if method == http.MethodPost || method == http.MethodPut || method == http.MethodPatch {
				contentType := r.Header.Get("Content-Type")
				if !strings.HasPrefix(contentType, "application/json") {
					writeJSON(w, http.StatusUnsupportedMediaType, map[string]string{
						"error": "Content-Type must be application/json",
					})
					return
				}
			}
		}
		next.ServeHTTP(w, r)
	})
}

// SecurityHeaders applies baseline HTTP security headers.
func SecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
		next.ServeHTTP(w, r)
	})
}

// RequestLogger logs incoming HTTP requests with latency.
func RequestLogger(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s %s", r.Method, r.URL.Path, time.Since(start))
	})
}
