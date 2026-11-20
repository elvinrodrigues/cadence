package handlers

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

type IPRateLimiter struct {
	mu          sync.Mutex
	attempts    map[string][]time.Time
	maxAttempts int
	window      time.Duration
}

func NewIPRateLimiter(maxAttempts int, window time.Duration) *IPRateLimiter {
	limiter := &IPRateLimiter{
		attempts:    make(map[string][]time.Time),
		maxAttempts: maxAttempts,
		window:      window,
	}

	// Periodically prune stale entries
	go func() {
		ticker := time.NewTicker(5 * time.Minute)
		for range ticker.C {
			limiter.cleanup()
		}
	}()

	return limiter
}

func (l *IPRateLimiter) Allow(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	cutoff := now.Add(-l.window)

	// Filter attempts within the window
	valid := make([]time.Time, 0, len(l.attempts[ip]))
	for _, t := range l.attempts[ip] {
		if t.After(cutoff) {
			valid = append(valid, t)
		}
	}

	if len(valid) >= l.maxAttempts {
		l.attempts[ip] = valid
		return false
	}

	valid = append(valid, now)
	l.attempts[ip] = valid
	return true
}

func (l *IPRateLimiter) Reset(ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.attempts, ip)
}

func (l *IPRateLimiter) cleanup() {
	l.mu.Lock()
	defer l.mu.Unlock()

	cutoff := time.Now().Add(-l.window)
	for ip, timestamps := range l.attempts {
		valid := make([]time.Time, 0, len(timestamps))
		for _, t := range timestamps {
			if t.After(cutoff) {
				valid = append(valid, t)
			}
		}
		if len(valid) == 0 {
			delete(l.attempts, ip)
		} else {
			l.attempts[ip] = valid
		}
	}
}

type ClientIPConfig struct {
	TrustedProxy bool
	Header       string
	Hops         int
}

// ExtractClientIP extracts the client's IP.
//  1. If !cfg.TrustedProxy: return host part of r.RemoteAddr.
//  2. If cfg.Header != "": return canonical net.ParseIP value or fall back to RemoteAddr.
//  3. Else use X-Forwarded-For: split on ",", trim parts, drop empty parts.
//     IP is at len(parts) - cfg.Hops. If out of range or invalid, fall back to RemoteAddr.
//  4. Never read X-Real-IP.
func ExtractClientIP(r *http.Request, cfg ClientIPConfig) string {
	if !cfg.TrustedProxy {
		return remoteAddrHost(r.RemoteAddr)
	}

	if cfg.Header != "" {
		val := strings.TrimSpace(r.Header.Get(cfg.Header))
		if ip := net.ParseIP(val); ip != nil {
			return ip.String()
		}
		return remoteAddrHost(r.RemoteAddr)
	}

	xff := r.Header.Get("X-Forwarded-For")
	var parts []string
	for _, p := range strings.Split(xff, ",") {
		trimmed := strings.TrimSpace(p)
		if trimmed != "" {
			parts = append(parts, trimmed)
		}
	}

	idx := len(parts) - cfg.Hops
	if idx >= 0 && idx < len(parts) {
		if ip := net.ParseIP(parts[idx]); ip != nil {
			return ip.String()
		}
	}

	return remoteAddrHost(r.RemoteAddr)
}

func remoteAddrHost(remoteAddr string) string {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err == nil {
		return host
	}
	return remoteAddr
}
