package config

import (
	"os"
	"testing"
)

func TestConfigLoadDefaults(t *testing.T) {
	os.Clearenv()
	cfg, err := Load()
	if err != nil {
		t.Fatalf("expected no error loading default config, got %v", err)
	}

	if cfg.Port != "8080" {
		t.Errorf("expected port 8080, got %s", cfg.Port)
	}
	if !cfg.IsDev() {
		t.Errorf("expected IsDev to be true by default")
	}
	if cfg.AuthPasswordHash == "" {
		t.Errorf("expected fallback dev hash to be populated")
	}
}

func TestConfigProductionRequiresHash(t *testing.T) {
	os.Clearenv()
	os.Setenv("APP_ENV", "production")

	_, err := Load()
	if err == nil {
		t.Fatalf("expected error when AUTH_PASSWORD_HASH is missing in production")
	}
}

func TestConfigProductionRejectsDevHash(t *testing.T) {
	os.Clearenv()
	os.Setenv("APP_ENV", "production")
	os.Setenv("AUTH_PASSWORD_HASH", DevPasswordHash)

	_, err := Load()
	if err == nil {
		t.Fatalf("expected error when production uses the public demo hash")
	}
}
