package router

import (
	"net/http"

	"cadence/internal/config"
	"cadence/internal/handlers"
	"cadence/internal/repository"
)

func New(
	cfg *config.Config,
	authH *handlers.AuthHandler,
	partnerH *handlers.PartnerHandler,
	catH *handlers.CategoryHandler,
	blockH *handlers.BlockHandler,
	templateH *handlers.TemplateHandler,
	settingsH *handlers.SettingsHandler,
	habitH *handlers.HabitHandler,
	sleepH *handlers.SleepHandler,
	reviewH *handlers.ReviewHandler,
	taskH *handlers.TaskHandler,
	pushH *handlers.PushHandler,
	targetH *handlers.TargetHandler,
	reactionH *handlers.ReactionHandler,
	sessionRepo *repository.SessionRepository,
	userRepo *repository.UserRepository,
	webDir string,
) http.Handler {
	mux := http.NewServeMux()

	// Public / Auth & Account endpoints
	mux.HandleFunc("GET /api/auth/csrf", authH.CSRF)
	mux.HandleFunc("POST /api/auth/login", authH.Login)
	mux.HandleFunc("POST /api/auth/demo", authH.StartDemo)
	mux.HandleFunc("POST /api/auth/demo/reset", authH.ResetDemo)
	mux.HandleFunc("POST /api/auth/invite/check", authH.CheckInvite)
	mux.HandleFunc("POST /api/auth/register", authH.Register)
	mux.HandleFunc("POST /api/auth/logout", authH.Logout)
	mux.HandleFunc("POST /api/auth/logout-all", authH.LogoutAll)
	mux.HandleFunc("GET /api/auth/me", authH.Me)
	mux.HandleFunc("PATCH /api/auth/account", authH.UpdateAccount)
	mux.HandleFunc("POST /api/auth/password", authH.ChangePassword)

	// Partner management endpoints (owner-only; excluded from ?as=partner)
	if partnerH != nil {
		mux.HandleFunc("GET /api/partner", partnerH.Get)
		mux.HandleFunc("POST /api/partner/invitations", partnerH.CreateInvite)
		mux.HandleFunc("DELETE /api/partner/invitations/{id}", partnerH.RevokeInvite)
		mux.HandleFunc("POST /api/partner/invitations/inspect", partnerH.InspectInvite)
		mux.HandleFunc("POST /api/partner/invitations/accept", partnerH.AcceptInvite)
		mux.HandleFunc("POST /api/partner/invitations/decline", partnerH.DeclineInvite)
		mux.HandleFunc("POST /api/partner/disconnect", partnerH.Disconnect)
	}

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
	mux.HandleFunc("GET /api/review/week", reviewH.GetWeek)
	mux.HandleFunc("POST /api/review/day/close", reviewH.CloseDay)

	// Task endpoints
	mux.HandleFunc("GET /api/tasks", taskH.List)
	mux.HandleFunc("POST /api/tasks", taskH.Create)
	mux.HandleFunc("GET /api/tasks/{id}", taskH.Get)
	mux.HandleFunc("PUT /api/tasks/{id}", taskH.Update)
	mux.HandleFunc("PATCH /api/tasks/{id}/status", taskH.SetStatus)
	mux.HandleFunc("PUT /api/tasks/{id}/focus", taskH.SetFocus)
	mux.HandleFunc("DELETE /api/tasks/{id}", taskH.Delete)

	// Reminder (Web Push) endpoints
	mux.HandleFunc("GET /api/push/key", pushH.Key)
	mux.HandleFunc("GET /api/push/status", pushH.Status)
	mux.HandleFunc("POST /api/push/subscriptions", pushH.Subscribe)
	mux.HandleFunc("DELETE /api/push/subscriptions", pushH.Unsubscribe)
	mux.HandleFunc("POST /api/push/test", pushH.Test)
	mux.HandleFunc("GET /api/targets", targetH.Week)
	mux.HandleFunc("PUT /api/categories/{id}/target", targetH.SetCategoryTarget)
	mux.HandleFunc("GET /api/deadlines", targetH.ListDeadlines)
	mux.HandleFunc("POST /api/deadlines", targetH.CreateDeadline)
	mux.HandleFunc("PUT /api/deadlines/{id}", targetH.UpdateDeadline)
	mux.HandleFunc("DELETE /api/deadlines/{id}", targetH.DeleteDeadline)
	mux.HandleFunc("GET /api/push/devices", pushH.Devices)
	mux.HandleFunc("DELETE /api/push/devices/{id}", pushH.DeleteDevice)

	// Block endpoints
	mux.HandleFunc("GET /api/blocks", blockH.List)
	mux.HandleFunc("GET /api/blocks/week", blockH.Week)
	mux.HandleFunc("GET /api/blocks/upcoming", blockH.Upcoming)
	mux.HandleFunc("GET /api/blocks/debt", blockH.Debt)
	mux.HandleFunc("GET /api/blocks/running", blockH.Running)
	mux.HandleFunc("POST /api/blocks", blockH.Create)
	mux.HandleFunc("PATCH /api/blocks/{id}/status", blockH.UpdateStatus)
	mux.HandleFunc("PATCH /api/blocks/{id}/move", blockH.Move)
	mux.HandleFunc("POST /api/blocks/replan", blockH.Replan)
	mux.HandleFunc("PUT /api/blocks/{id}/reaction", reactionH.Set)
	mux.HandleFunc("DELETE /api/blocks/{id}/reaction", reactionH.Delete)
	mux.HandleFunc("POST /api/blocks/{id}/start", blockH.Start)
	mux.HandleFunc("POST /api/blocks/{id}/stop", blockH.Stop)
	mux.HandleFunc("PUT /api/blocks/{id}/actual", blockH.SetActual)
	mux.HandleFunc("PUT /api/blocks/{id}", blockH.Update)
	mux.HandleFunc("DELETE /api/blocks/{id}", blockH.Delete)

	// Health check
	mux.HandleFunc("GET /healthz", healthzHandler)

	// Static site
	mux.Handle("GET /", newStaticSite(webDir))

	// Middleware wrapping:
	// RequestLogger -> SecurityHeaders -> RequireJSON -> RequireAuth -> RequireCSRF -> mux
	mw := handlers.NewMiddleware(sessionRepo, userRepo, cfg)

	var handler http.Handler = mux
	handler = mw.RequireCSRF(handler)
	handler = mw.RequireAuth(handler)
	handler = handlers.RequireJSON(handler)
	handler = handlers.SecurityHeaders(handler)
	handler = handlers.RequestLogger(handler)

	return handler
}
