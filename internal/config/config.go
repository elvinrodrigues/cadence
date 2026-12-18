package config

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Port                 string
	AppEnv               string
	DatabaseURL          string
	AllowPublicSignup    bool
	DemoMode             bool
	DemoSessionTTL       time.Duration
	DemoMaxVisitors      int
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

	demoTTL := getEnvDuration("DEMO_SESSION_TTL", 2*time.Hour)
	if demoTTL < 5*time.Minute {
		demoTTL = 5 * time.Minute
	}

	demoMax := getEnvInt("DEMO_MAX_VISITORS", 40)
	if demoMax < 1 {
		demoMax = 1
	}

	cfg := &Config{
		Port:                 getEnv("PORT", "8080"),
		AppEnv:               getEnv("APP_ENV", "development"),
		DatabaseURL:          getEnv("DATABASE_URL", "postgres://cadence:cadence@localhost:5432/cadence?sslmode=disable"),
		AllowPublicSignup:    getEnvBool("ALLOW_PUBLIC_SIGNUP", false),
		DemoMode:             getEnvBool("DEMO_MODE", false),
		DemoSessionTTL:       demoTTL,
		DemoMaxVisitors:      demoMax,
		RateLimitLoginMax:    getEnvInt("RATE_LIMIT_LOGIN_MAX", 5),
		RateLimitLoginWindow: 15 * time.Minute,
		TrustedProxy:         getEnvBool("TRUSTED_PROXY", false),
		ClientIPHeader:       getEnv("CLIENT_IP_HEADER", ""),
		TrustedProxyHops:     hops,
		PublicURL:            strings.TrimRight(getEnv("PUBLIC_URL", "https://localhost"), "/"),
	}

	if cfg.DemoMode && cfg.AllowPublicSignup {
		return nil, errors.New("DEMO_MODE and ALLOW_PUBLIC_SIGNUP are mutually exclusive")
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

func getEnvDuration(key string, fallback time.Duration) time.Duration {
	if val := os.Getenv(key); val != "" {
		if d, err := time.ParseDuration(val); err == nil {
			return d
		}
	}
	return fallback
}
