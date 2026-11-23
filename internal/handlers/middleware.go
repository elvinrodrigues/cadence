package handlers

import (
	"log"
	"net/http"
	"strings"
	"time"

	"cadence/internal/auth"
	"cadence/internal/repository"
)

type Middleware struct {
	sessionRepo *repository.SessionRepository
	userRepo    *repository.UserRepository
}

func NewMiddleware(sessionRepo *repository.SessionRepository, userRepo *repository.UserRepository) *Middleware {
	return &Middleware{sessionRepo: sessionRepo, userRepo: userRepo}
}

// partnerReadable lists the reads a partner may make with ?as=partner. Everything else
// (all writes, templates, devices, debt, account info) stays private to its owner.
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

// RequireAuth enforces valid session authentication on protected routes.
// Authentication is required ONLY for paths starting with /api/, except /api/auth/login.
func (m *Middleware) RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path

		// Public endpoints: non-API paths and /api/auth/login
		if !strings.HasPrefix(path, "/api/") || path == "/api/auth/login" {
			next.ServeHTTP(w, r)
			return
		}

		cookie, err := r.Cookie(SessionCookieName)
		if err != nil || cookie.Value == "" {
			m.unauthorized(w, r)
			return
		}

		tokenHash := repository.HashToken(cookie.Value)
		userID, valid, err := m.sessionRepo.Validate(r.Context(), tokenHash)
		if err != nil {
			log.Printf("session validation error: %v", err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "session check failed; try again"})
			return
		}
		if !valid {
			m.unauthorized(w, r)
			return
		}

		ctx := auth.WithUserID(r.Context(), userID)
		if r.URL.Query().Get("as") == "partner" {
			if !isPartnerReadable(r.Method, path) && !isPartnerWritable(r.Method, path) {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "your partner's data is read-only", "code": "PARTNER_READ_ONLY"})
				return
			}
			u, err := m.userRepo.GetByID(r.Context(), userID)
			if err != nil {
				log.Printf("partner lookup error: %v", err)
				writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "session check failed; try again"})
				return
			}
			if u.PartnerID == nil {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "no partner linked", "code": "NO_PARTNER"})
				return
			}
			ctx = auth.WithPartnerView(r.Context(), userID, *u.PartnerID)
		}

		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (m *Middleware) unauthorized(w http.ResponseWriter, r *http.Request) {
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
