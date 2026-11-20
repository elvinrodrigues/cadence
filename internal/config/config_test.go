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
	if cfg.ClientIPHeader != "" {
		t.Errorf("expected default ClientIPHeader to be empty, got %q", cfg.ClientIPHeader)
	}
	if cfg.TrustedProxyHops != 1 {
		t.Errorf("expected default TrustedProxyHops to be 1, got %d", cfg.TrustedProxyHops)
	}
}

func TestConfigTrustedProxyHopsDefaultsAndMinimum(t *testing.T) {
	os.Clearenv()
	os.Setenv("TRUSTED_PROXY_HOPS", "0")
	cfg, err := Load()
	if err != nil {
		t.Fatalf("expected no error loading config with TRUSTED_PROXY_HOPS=0, got %v", err)
	}
	if cfg.TrustedProxyHops != 1 {
		t.Errorf("expected TRUSTED_PROXY_HOPS=0 to become 1, got %d", cfg.TrustedProxyHops)
	}

	os.Clearenv()
	os.Setenv("TRUSTED_PROXY_HOPS", "-5")
	cfg, err = Load()
	if err != nil {
		t.Fatalf("expected no error loading config with negative TRUSTED_PROXY_HOPS, got %v", err)
	}
	if cfg.TrustedProxyHops != 1 {
		t.Errorf("expected negative TRUSTED_PROXY_HOPS to become 1, got %d", cfg.TrustedProxyHops)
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
