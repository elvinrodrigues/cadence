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
	templateH *handlers.TemplateHandler,
	settingsH *handlers.SettingsHandler,
	habitH *handlers.HabitHandler,
	sleepH *handlers.SleepHandler,
	reviewH *handlers.ReviewHandler,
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

	// Template endpoints
	mux.HandleFunc("GET /api/templates", templateH.List)
	mux.HandleFunc("POST /api/templates", templateH.Create)
	mux.HandleFunc("PUT /api/templates/{id}", templateH.Update)
	mux.HandleFunc("DELETE /api/templates/{id}", templateH.Delete)
	mux.HandleFunc("POST /api/templates/apply", templateH.Apply)

	// Settings endpoints
	mux.HandleFunc("GET /api/settings", settingsH.GetAll)
	mux.HandleFunc("PUT /api/settings", settingsH.Update)

	// Habit endpoints
	mux.HandleFunc("GET /api/habits", habitH.List)
	mux.HandleFunc("GET /api/habits/all", habitH.ListAll)
	mux.HandleFunc("POST /api/habits", habitH.Create)
	mux.HandleFunc("PUT /api/habits/{id}/done", habitH.SetDone)
	mux.HandleFunc("DELETE /api/habits/{id}", habitH.Deactivate)
	mux.HandleFunc("POST /api/habits/{id}/activate", habitH.Activate)

	// Sleep endpoints
	mux.HandleFunc("GET /api/sleep", sleepH.Get)
	mux.HandleFunc("POST /api/sleep", sleepH.Upsert)
	mux.HandleFunc("GET /api/sleep/summary", sleepH.Summary)

	// Daily Review endpoints
	mux.HandleFunc("GET /api/review/day", reviewH.GetDay)
	mux.HandleFunc("POST /api/review/day/close", reviewH.CloseDay)

	// Block endpoints
	mux.HandleFunc("GET /api/blocks", blockH.List)
	mux.HandleFunc("GET /api/blocks/week", blockH.Week)
	mux.HandleFunc("GET /api/blocks/upcoming", blockH.Upcoming)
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
