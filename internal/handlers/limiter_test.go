package handlers

import (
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
