package router

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

func healthzHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

func newStaticSite(webDir string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "..") {
			serveNotFound(w, r, webDir)
			return
		}

		if r.URL.Path == "/" {
			indexPath := filepath.Join(webDir, "index.html")
			if fi, err := os.Stat(indexPath); err == nil && !fi.IsDir() {
				w.Header().Set("Cache-Control", "no-cache")
				http.ServeFile(w, r, indexPath)
				return
			}
			serveNotFound(w, r, webDir)
			return
		}

		p := strings.TrimPrefix(r.URL.Path, "/")

		// 1. If webDir/p is an existing regular file, serve it
		candidate1 := filepath.Join(webDir, p)
		if fi, err := os.Stat(candidate1); err == nil && !fi.IsDir() {
			setCacheControl(w, p, candidate1)
			http.ServeFile(w, r, candidate1)
			return
		}

		// 2. Else if webDir/p + ".html" exists, serve that
		candidate2 := filepath.Join(webDir, p+".html")
		if fi, err := os.Stat(candidate2); err == nil && !fi.IsDir() {
			setCacheControl(w, p, candidate2)
			http.ServeFile(w, r, candidate2)
			return
		}

		// 3. Else if p is one of today or review, serve index.html (old bookmarks)
		if p == "today" || p == "review" {
			indexPath := filepath.Join(webDir, "index.html")
			if fi, err := os.Stat(indexPath); err == nil && !fi.IsDir() {
				setCacheControl(w, p, indexPath)
				http.ServeFile(w, r, indexPath)
				return
			}
		}

		// 4. Else respond 404 with body of webDir/404.html if it exists, or plain "not found"
		serveNotFound(w, r, webDir)
	})
}

func setCacheControl(w http.ResponseWriter, reqPath, filePath string) {
	if strings.HasPrefix(reqPath, "_next/static/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else if strings.HasSuffix(filePath, ".html") || strings.HasSuffix(filePath, ".txt") ||
		reqPath == "sw.js" || reqPath == "manifest.json" {
		// The service worker and manifest must revalidate so installed apps pick up new versions.
		w.Header().Set("Cache-Control", "no-cache")
	}
}

func serveNotFound(w http.ResponseWriter, r *http.Request, webDir string) {
	notFoundPath := filepath.Join(webDir, "404.html")
	if body, err := os.ReadFile(notFoundPath); err == nil {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write(body)
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	http.Error(w, "not found", http.StatusNotFound)
}
