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
	if cfg.AllowPublicSignup {
		t.Errorf("expected AllowPublicSignup to be false by default")
	}
	if cfg.DemoMode {
		t.Errorf("expected DemoMode to be false by default")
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

func TestConfigAllowPublicSignup(t *testing.T) {
	os.Clearenv()
	os.Setenv("APP_ENV", "production")
	cfg, err := Load()
	if err != nil {
		t.Fatalf("expected production config without AUTH_PASSWORD_HASH to load, got %v", err)
	}
	if cfg.AllowPublicSignup {
		t.Errorf("expected AllowPublicSignup false in production by default")
	}

	os.Setenv("ALLOW_PUBLIC_SIGNUP", "true")
	cfg, err = Load()
	if err != nil {
		t.Fatalf("expected Load to succeed, got %v", err)
	}
	if !cfg.AllowPublicSignup {
		t.Errorf("expected AllowPublicSignup true when env set")
	}
}

func TestConfigDemoModeMutuallyExclusiveWithPublicSignup(t *testing.T) {
	os.Clearenv()
	os.Setenv("DEMO_MODE", "true")
	os.Setenv("ALLOW_PUBLIC_SIGNUP", "true")
	if _, err := Load(); err == nil {
		t.Fatalf("expected error when DEMO_MODE and ALLOW_PUBLIC_SIGNUP are both true")
	}

	os.Setenv("ALLOW_PUBLIC_SIGNUP", "false")
	cfg, err := Load()
	if err != nil || !cfg.DemoMode {
		t.Fatalf("expected valid DEMO_MODE=true config, got cfg=%+v err=%v", cfg, err)
	}
}
