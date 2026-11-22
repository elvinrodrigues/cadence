package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// DevPasswordHash is the bcrypt hash of the public demo password "password123".
// It is only acceptable outside production.
const DevPasswordHash = "$2a$10$9799VLD4tTLkY3sr0G.wNujcNEpPyP4gtMj6AXzoRra88TmosrjMG"

type Config struct {
	Port                 string
	AppEnv               string
	DatabaseURL          string
	AuthPasswordHash     string
	RateLimitLoginMax    int
	RateLimitLoginWindow time.Duration
	TrustedProxy         bool
	ClientIPHeader       string
	TrustedProxyHops     int
	PublicURL            string
}

func Load() (*Config, error) {
	hops := getEnvInt("TRUSTED_PROXY_HOPS", 1)
	if hops < 1 {
		hops = 1
	}

	cfg := &Config{
		Port:                 getEnv("PORT", "8080"),
		AppEnv:               getEnv("APP_ENV", "development"),
		DatabaseURL:          getEnv("DATABASE_URL", "postgres://cadence:cadence@localhost:5432/cadence?sslmode=disable"),
		AuthPasswordHash:     os.Getenv("AUTH_PASSWORD_HASH"),
		RateLimitLoginMax:    getEnvInt("RATE_LIMIT_LOGIN_MAX", 5),
		RateLimitLoginWindow: 15 * time.Minute,
		TrustedProxy:         getEnvBool("TRUSTED_PROXY", false),
		ClientIPHeader:       getEnv("CLIENT_IP_HEADER", ""),
		TrustedProxyHops:     hops,
		PublicURL:            strings.TrimRight(getEnv("PUBLIC_URL", "https://localhost"), "/"),
	}

	if cfg.AuthPasswordHash == "" {
		if cfg.AppEnv == "production" {
			return nil, fmt.Errorf("AUTH_PASSWORD_HASH environment variable is required in production")
		}
		cfg.AuthPasswordHash = DevPasswordHash
	}

	if cfg.AppEnv == "production" && cfg.AuthPasswordHash == DevPasswordHash {
		return nil, fmt.Errorf("AUTH_PASSWORD_HASH is the public demo hash; generate your own with: go run cmd/hash/main.go <password>")
	}

	return cfg, nil
}

func (c *Config) IsDev() bool {
	return c.AppEnv != "production"
}

func getEnv(key, fallback string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return fallback
}

func getEnvInt(key string, fallback int) int {
	if val := os.Getenv(key); val != "" {
		if i, err := strconv.Atoi(val); err == nil {
			return i
		}
	}
	return fallback
}

func getEnvBool(key string, fallback bool) bool {
	if val := os.Getenv(key); val != "" {
		if b, err := strconv.ParseBool(val); err == nil {
			return b
		}
	}
	return fallback
}
