package handlers

import (
	"net/http/httptest"
	"testing"
	"time"
)

func TestIPRateLimiter(t *testing.T) {
	limiter := NewIPRateLimiter(3, 50*time.Millisecond)

	ip := "192.168.1.1"

	// First 3 should pass
	for i := 1; i <= 3; i++ {
		if !limiter.Allow(ip) {
			t.Fatalf("attempt %d should be allowed", i)
		}
	}

	// 4th should be blocked
	if limiter.Allow(ip) {
		t.Fatalf("attempt 4 should be blocked")
	}

	// Wait for window to expire
	time.Sleep(60 * time.Millisecond)

	// Should be allowed again
	if !limiter.Allow(ip) {
		t.Fatalf("attempt after window expiration should be allowed")
	}
}

func TestIPRateLimiterReset(t *testing.T) {
	limiter := NewIPRateLimiter(2, time.Minute)
	ip := "10.0.0.1"

	limiter.Allow(ip)
	limiter.Allow(ip)
	if limiter.Allow(ip) {
		t.Fatalf("expected blocked")
	}

	limiter.Reset(ip)
	if !limiter.Allow(ip) {
		t.Fatalf("expected allowed after reset")
	}
}

func TestExtractClientIP(t *testing.T) {
	req := httptest.NewRequest("GET", "/api/auth/login", nil)
	req.RemoteAddr = "203.0.113.195:44321"
	req.Header.Set("X-Forwarded-For", "198.51.100.1, 192.0.2.1")
	req.Header.Set("X-Real-IP", "198.51.100.2")

	// Untrusted proxy (default): must ignore headers and return RemoteAddr host
	untrustedIP := ExtractClientIP(req, false)
	if untrustedIP != "203.0.113.195" {
		t.Errorf("expected 203.0.113.195 when trustedProxy=false, got %s", untrustedIP)
	}

	// Trusted proxy: must extract client IP from X-Forwarded-For
	trustedIP := ExtractClientIP(req, true)
	if trustedIP != "198.51.100.1" {
		t.Errorf("expected 198.51.100.1 when trustedProxy=true, got %s", trustedIP)
	}

	// Trusted proxy fallback to X-Real-IP when X-Forwarded-For is absent
	reqNoXFF := httptest.NewRequest("GET", "/api/auth/login", nil)
	reqNoXFF.RemoteAddr = "203.0.113.195:44321"
	reqNoXFF.Header.Set("X-Real-IP", "198.51.100.2")
	realIP := ExtractClientIP(reqNoXFF, true)
	if realIP != "198.51.100.2" {
		t.Errorf("expected 198.51.100.2, got %s", realIP)
	}
}
