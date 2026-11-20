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
	tests := []struct {
		name       string
		remoteAddr string
		headers    map[string]string
		cfg        ClientIPConfig
		expected   string
	}{
		{
			name:       "untrusted ignores headers",
			remoteAddr: "203.0.113.195:44321",
			headers: map[string]string{
				"X-Forwarded-For": "198.51.100.1, 192.0.2.1",
				"X-Real-IP":       "198.51.100.2",
			},
			cfg: ClientIPConfig{
				TrustedProxy: false,
				Hops:         1,
			},
			expected: "203.0.113.195",
		},
		{
			name:       "trusted + hops=1 picks the rightmost XFF entry",
			remoteAddr: "203.0.113.195:44321",
			headers: map[string]string{
				"X-Forwarded-For": "198.51.100.1, 192.0.2.1",
			},
			cfg: ClientIPConfig{
				TrustedProxy: true,
				Hops:         1,
			},
			expected: "192.0.2.1",
		},
		{
			name:       "hops=2 picks second from right",
			remoteAddr: "203.0.113.195:44321",
			headers: map[string]string{
				"X-Forwarded-For": "198.51.100.1, 192.0.2.1, 192.0.2.2",
			},
			cfg: ClientIPConfig{
				TrustedProxy: true,
				Hops:         2,
			},
			expected: "192.0.2.1",
		},
		{
			name:       "spoofed leftmost entry is ignored",
			remoteAddr: "203.0.113.195:44321",
			headers: map[string]string{
				"X-Forwarded-For": "1.1.1.1, 198.51.100.1, 192.0.2.1",
			},
			cfg: ClientIPConfig{
				TrustedProxy: true,
				Hops:         1,
			},
			expected: "192.0.2.1",
		},
		{
			name:       "header mode returns the header value",
			remoteAddr: "203.0.113.195:44321",
			headers: map[string]string{
				"True-Client-IP":  "198.51.100.5",
				"X-Forwarded-For": "192.0.2.1",
			},
			cfg: ClientIPConfig{
				TrustedProxy: true,
				Header:       "True-Client-IP",
				Hops:         1,
			},
			expected: "198.51.100.5",
		},
		{
			name:       "header mode with garbage value falls back to RemoteAddr",
			remoteAddr: "203.0.113.195:44321",
			headers: map[string]string{
				"True-Client-IP":  "not-an-ip",
				"X-Forwarded-For": "192.0.2.1",
			},
			cfg: ClientIPConfig{
				TrustedProxy: true,
				Header:       "True-Client-IP",
				Hops:         1,
			},
			expected: "203.0.113.195",
		},
		{
			name:       "X-Real-IP is ignored",
			remoteAddr: "203.0.113.195:44321",
			headers: map[string]string{
				"X-Real-IP": "198.51.100.2",
			},
			cfg: ClientIPConfig{
				TrustedProxy: true,
				Hops:         1,
			},
			expected: "203.0.113.195",
		},
		{
			name:       "hops larger than the list falls back to RemoteAddr",
			remoteAddr: "203.0.113.195:44321",
			headers: map[string]string{
				"X-Forwarded-For": "192.0.2.1",
			},
			cfg: ClientIPConfig{
				TrustedProxy: true,
				Hops:         3,
			},
			expected: "203.0.113.195",
		},
		{
			name:       "empty XFF falls back to RemoteAddr",
			remoteAddr: "203.0.113.195:44321",
			headers: map[string]string{
				"X-Forwarded-For": "   ,   ",
			},
			cfg: ClientIPConfig{
				TrustedProxy: true,
				Hops:         1,
			},
			expected: "203.0.113.195",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "/api/auth/login", nil)
			req.RemoteAddr = tt.remoteAddr
			for k, v := range tt.headers {
				req.Header.Set(k, v)
			}

			actual := ExtractClientIP(req, tt.cfg)
			if actual != tt.expected {
				t.Errorf("expected %s, got %s", tt.expected, actual)
			}
		})
	}
}
