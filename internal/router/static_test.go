package router

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStaticSite(t *testing.T) {
	tempDir := t.TempDir()

	files := map[string]string{
		"index.html":        "<html>Index</html>",
		"week.html":         "<html>Week</html>",
		"week.txt":          "week-route-data",
		"404.html":          "<html>Custom 404</html>",
		"_next/static/a.js": "console.log('asset');",
		"sw.js":             "self.addEventListener('fetch', () => {});",
		"manifest.json":     "{}",
	}

	for relPath, content := range files {
		fullPath := filepath.Join(tempDir, relPath)
		if err := os.MkdirAll(filepath.Dir(fullPath), 0755); err != nil {
			t.Fatalf("failed to create dir for %s: %v", relPath, err)
		}
		if err := os.WriteFile(fullPath, []byte(content), 0644); err != nil {
			t.Fatalf("failed to write %s: %v", relPath, err)
		}
	}

	handler := newStaticSite(tempDir)

	// 1. / serves index.html
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("expected 200 for /, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "<html>Index</html>") {
		t.Errorf("expected index.html content for /, got %s", rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("expected no-cache for index.html, got %s", rec.Header().Get("Cache-Control"))
	}

	// 2. /week serves week.html
	req = httptest.NewRequest(http.MethodGet, "/week", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("expected 200 for /week, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "<html>Week</html>") {
		t.Errorf("expected week.html content for /week, got %s", rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("expected no-cache for /week, got %s", rec.Header().Get("Cache-Control"))
	}

	// 3. /week.txt serves the txt
	req = httptest.NewRequest(http.MethodGet, "/week.txt", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("expected 200 for /week.txt, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "week-route-data") {
		t.Errorf("expected txt content for /week.txt, got %s", rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("expected no-cache for /week.txt, got %s", rec.Header().Get("Cache-Control"))
	}

	// 4. /today serves index.html
	req = httptest.NewRequest(http.MethodGet, "/today", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("expected 200 for /today, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "<html>Index</html>") {
		t.Errorf("expected index.html content for /today, got %s", rec.Body.String())
	}

	// 5. /nope returns 404 with 404.html body
	req = httptest.NewRequest(http.MethodGet, "/nope", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Errorf("expected 404 for /nope, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "<html>Custom 404</html>") {
		t.Errorf("expected 404.html content for /nope, got %s", rec.Body.String())
	}
	if !strings.Contains(rec.Header().Get("Content-Type"), "text/html") {
		t.Errorf("expected text/html for 404, got %s", rec.Header().Get("Content-Type"))
	}

	// 6. /../etc/passwd returns 404
	req = httptest.NewRequest(http.MethodGet, "/../etc/passwd", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Errorf("expected 404 for /../etc/passwd, got %d", rec.Code)
	}

	// 7. immutable cache header on /_next/static/a.js
	req = httptest.NewRequest(http.MethodGet, "/_next/static/a.js", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("expected 200 for /_next/static/a.js, got %d", rec.Code)
	}
	if rec.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" {
		t.Errorf("expected immutable cache header for /_next/static/a.js, got %s", rec.Header().Get("Cache-Control"))
	}

	// 8. service worker and manifest must always revalidate
	for _, p := range []string{"/sw.js", "/manifest.json"} {
		req = httptest.NewRequest(http.MethodGet, p, nil)
		rec = httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Errorf("expected 200 for %s, got %d", p, rec.Code)
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
			t.Errorf("expected no-cache for %s, got %q", p, got)
		}
	}
}

func TestHealthzHandler(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	rec := httptest.NewRecorder()
	healthzHandler(rec, req)

	if rec.Code != http.StatusOK {
		t.Errorf("expected 200 for /healthz, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), `{"ok":true}`) {
		t.Errorf("expected {\"ok\":true} in body, got %s", rec.Body.String())
	}
	if !strings.Contains(rec.Header().Get("Content-Type"), "application/json") {
		t.Errorf("expected application/json content-type, got %s", rec.Header().Get("Content-Type"))
	}
}
