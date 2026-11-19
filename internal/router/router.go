package router

import (
	"net/http"
	"os"
	"path/filepath"

	"cadence/internal/config"
	"cadence/internal/handlers"
	"cadence/internal/repository"
)

func New(
	cfg *config.Config,
	authH *handlers.AuthHandler,
	catH *handlers.CategoryHandler,
	blockH *handlers.BlockHandler,
	sessionRepo *repository.SessionRepository,
	webDir string,
) http.Handler {
	mux := http.NewServeMux()

	// Public / Auth endpoints
	mux.HandleFunc("POST /api/auth/login", authH.Login)
	mux.HandleFunc("POST /api/auth/logout", authH.Logout)
	mux.HandleFunc("GET /api/auth/me", authH.Me)

	// Category endpoints
	mux.HandleFunc("GET /api/categories", catH.List)
	mux.HandleFunc("POST /api/categories", catH.Create)
	mux.HandleFunc("PUT /api/categories/{id}", catH.Update)
	mux.HandleFunc("DELETE /api/categories/{id}", catH.Delete)

	// Block endpoints
	mux.HandleFunc("GET /api/blocks", blockH.List)
	mux.HandleFunc("GET /api/blocks/debt", blockH.Debt)
	mux.HandleFunc("POST /api/blocks", blockH.Create)
	mux.HandleFunc("PATCH /api/blocks/{id}/status", blockH.UpdateStatus)
	mux.HandleFunc("PATCH /api/blocks/{id}/move", blockH.Move)
	mux.HandleFunc("PUT /api/blocks/{id}", blockH.Update)
	mux.HandleFunc("DELETE /api/blocks/{id}", blockH.Delete)

	// Static assets
	staticDir := filepath.Join(webDir, "static")
	fileServer := http.FileServer(http.Dir(staticDir))
	mux.Handle("GET /static/", http.StripPrefix("/static/", fileServer))
	mux.HandleFunc("GET /manifest.json", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, filepath.Join(staticDir, "manifest.json"))
	})

	// HTML Pages (Today SPA shell & Login)
	indexHTML := filepath.Join(webDir, "index.html")
	serveIndex := func(w http.ResponseWriter, r *http.Request) {
		if _, err := os.Stat(indexHTML); err == nil {
			http.ServeFile(w, r, indexHTML)
		} else {
			http.Error(w, "web interface not found", http.StatusNotFound)
		}
	}

	mux.HandleFunc("GET /", serveIndex)
	mux.HandleFunc("GET /login", serveIndex)
	mux.HandleFunc("GET /today", serveIndex)
	mux.HandleFunc("GET /week", serveIndex)
	mux.HandleFunc("GET /upcoming", serveIndex)
	mux.HandleFunc("GET /review", serveIndex)

	// Middleware wrapping
	mw := handlers.NewMiddleware(sessionRepo)

	var handler http.Handler = mux
	handler = mw.RequireAuth(handler)
	handler = handlers.RequireJSON(handler)
	handler = handlers.SecurityHeaders(handler)
	handler = handlers.RequestLogger(handler)

	return handler
}
