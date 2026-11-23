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
}

func NewMiddleware(sessionRepo *repository.SessionRepository) *Middleware {
	return &Middleware{sessionRepo: sessionRepo}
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

		next.ServeHTTP(w, r.WithContext(auth.WithUserID(r.Context(), userID)))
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
