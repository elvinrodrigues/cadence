package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRequireJSON(t *testing.T) {
	dummyHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	handler := RequireJSON(dummyHandler)

	// Non-mutating GET should pass even without Content-Type
	reqGET := httptest.NewRequest(http.MethodGet, "/api/blocks", nil)
	rrGET := httptest.NewRecorder()
	handler.ServeHTTP(rrGET, reqGET)
	if rrGET.Code != http.StatusOK {
		t.Errorf("expected GET to pass, got %d", rrGET.Code)
	}

	// Mutating POST without Content-Type should fail
	reqPOSTNoHeader := httptest.NewRequest(http.MethodPost, "/api/blocks", strings.NewReader(`{}`))
	rrPOSTNoHeader := httptest.NewRecorder()
	handler.ServeHTTP(rrPOSTNoHeader, reqPOSTNoHeader)
	if rrPOSTNoHeader.Code != http.StatusUnsupportedMediaType {
		t.Errorf("expected 415 for POST without Content-Type, got %d", rrPOSTNoHeader.Code)
	}

	// Mutating POST with application/json should pass
	reqPOSTValid := httptest.NewRequest(http.MethodPost, "/api/blocks", strings.NewReader(`{}`))
	reqPOSTValid.Header.Set("Content-Type", "application/json")
	rrPOSTValid := httptest.NewRecorder()
	handler.ServeHTTP(rrPOSTValid, reqPOSTValid)
	if rrPOSTValid.Code != http.StatusOK {
		t.Errorf("expected 200 for POST with application/json, got %d", rrPOSTValid.Code)
	}
}

func TestSecurityHeaders(t *testing.T) {
	dummyHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	handler := SecurityHeaders(dummyHandler)
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	if rr.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("expected nosniff header")
	}
	if rr.Header().Get("X-Frame-Options") != "DENY" {
		t.Errorf("expected DENY header")
	}
	if rr.Header().Get("Referrer-Policy") != "strict-origin-when-cross-origin" {
		t.Errorf("expected Referrer-Policy header")
	}
	expectedCSP := "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
	if rr.Header().Get("Content-Security-Policy") != expectedCSP {
		t.Errorf("expected CSP header %q, got %q", expectedCSP, rr.Header().Get("Content-Security-Policy"))
	}
}

func TestRequireAuthPathRules(t *testing.T) {
	mw := NewMiddleware(nil, nil, nil)
	dummyHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	handler := mw.RequireAuth(dummyHandler)

	publicPaths := []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/week"},
		{http.MethodGet, "/_next/static/x.js"},
		{http.MethodGet, "/healthz"},
		{http.MethodGet, "/api/auth/csrf"},
		{http.MethodPost, "/api/auth/login"},
		{http.MethodPost, "/api/auth/register"},
		{http.MethodPost, "/api/auth/invite/check"},
		{http.MethodPost, "/api/auth/logout"},
	}

	for _, p := range publicPaths {
		req := httptest.NewRequest(p.method, p.path, nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Errorf("expected path %s %s to pass through without cookie, got %d", p.method, p.path, rec.Code)
		}
	}

	// Protected API path without cookie should return 401
	protectedReq := httptest.NewRequest(http.MethodGet, "/api/blocks", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, protectedReq)
	if rec.Code != http.StatusUnauthorized {
		t.Errorf("expected 401 for /api/blocks without cookie, got %d", rec.Code)
	}
}

func TestRequireCSRF(t *testing.T) {
	mw := NewMiddleware(nil, nil, nil)
	okHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	handler := mw.RequireCSRF(okHandler)

	// GET passes without CSRF token
	req := httptest.NewRequest(http.MethodGet, "/api/blocks", nil)
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("GET should pass CSRF, got %d", rr.Code)
	}

	// Login POST without CSRF fails
	req = httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{}`))
	rr = httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for login without CSRF, got %d", rr.Code)
	}

	// Cross-site Sec-Fetch-Site fails even with matching double-submit tokens
	req = httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{}`))
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	req.AddCookie(&http.Cookie{Name: CSRFCookieName, Value: "abc"})
	req.Header.Set(CSRFHeaderName, "abc")
	rr = httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-site Sec-Fetch-Site, got %d", rr.Code)
	}

	// Cross-origin Origin header fails
	req = httptest.NewRequest(http.MethodPost, "/api/auth/register", strings.NewReader(`{}`))
	req.Host = "cadence.example.com"
	req.Header.Set("Origin", "https://evil.example.com")
	req.AddCookie(&http.Cookie{Name: CSRFCookieName, Value: "abc"})
	req.Header.Set(CSRFHeaderName, "abc")
	rr = httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for mismatched Origin, got %d", rr.Code)
	}

	// Same-origin with matching token passes
	req = httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{}`))
	req.Host = "localhost:8080"
	req.Header.Set("Origin", "http://localhost:8080")
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	req.AddCookie(&http.Cookie{Name: CSRFCookieName, Value: "abc"})
	req.Header.Set(CSRFHeaderName, "abc")
	rr = httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid same-origin CSRF, got %d", rr.Code)
	}
}

func TestIsPartnerReadable(t *testing.T) {
	cases := []struct {
		method, path string
		want         bool
	}{
		{"GET", "/api/blocks", true},
		{"GET", "/api/blocks/week", true},
		{"GET", "/api/tasks/12", true},
		{"GET", "/api/settings", true},
		{"GET", "/api/targets", true},
		{"GET", "/api/deadlines", true},
		{"POST", "/api/deadlines", false},
		{"PUT", "/api/categories/3/target", false},
		{"GET", "/api/push/devices", false},
		{"POST", "/api/blocks", false},
		{"PATCH", "/api/tasks/12", false},
		{"GET", "/api/tasks/12/status", false},
		{"GET", "/api/tasks/", false},
		{"GET", "/api/blocks/debt", false},
		{"GET", "/api/templates", false},
		{"GET", "/api/habits/all", false},
		{"GET", "/api/push/status", false},
		{"GET", "/api/auth/me", false},
		{"GET", "/api/blocks/", false},
	}
	for _, c := range cases {
		if got := isPartnerReadable(c.method, c.path); got != c.want {
			t.Errorf("isPartnerReadable(%s %s) = %v, want %v", c.method, c.path, got, c.want)
		}
	}
}
