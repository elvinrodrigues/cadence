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
}
