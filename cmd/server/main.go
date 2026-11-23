package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"cadence/internal/config"
	"cadence/internal/database"
	"cadence/internal/handlers"
	"cadence/internal/notify"
	"cadence/internal/repository"
	"cadence/internal/router"
)

func main() {
	if runAdmin(os.Args[1:]) {
		return
	}
	log.Println("Starting Cadence...")

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("Configuration error: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	pool, err := database.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("Database connection error: %v", err)
	}
	defer pool.Close()
	log.Println("Database connection pool established")

	log.Println("Running database migrations...")
	if err := database.RunMigrations(pool); err != nil {
		log.Fatalf("Migration error: %v", err)
	}
	log.Println("Database migrations applied successfully")

	// Repositories
	sessionRepo := repository.NewSessionRepository(pool)
	userRepo := repository.NewUserRepository(pool)
	categoryRepo := repository.NewCategoryRepository(pool)
	blockRepo := repository.NewBlockRepository(pool)
	templateRepo := repository.NewTemplateRepository(pool)
	settingsRepo := repository.NewSettingsRepository(pool)
	habitRepo := repository.NewHabitRepository(pool)
	sleepRepo := repository.NewSleepRepository(pool)
	reviewRepo := repository.NewReviewRepository(pool)
	taskRepo := repository.NewTaskRepository(pool)
	pushRepo := repository.NewPushRepository(pool)
	targetRepo := repository.NewTargetRepository(pool)
	deadlineRepo := repository.NewDeadlineRepository(pool)

	// Reminders: VAPID keys are generated once and stored in the database.
	vapidKeys, err := notify.LoadOrCreateKeys(ctx, pushRepo)
	if err != nil {
		log.Fatalf("Push key setup error: %v", err)
	}
	scheduler := &notify.Scheduler{
		Store:     pushRepo,
		Settings:  settingsRepo,
		Templates: templateRepo,
		Pusher: notify.WebPusher{
			Keys:       vapidKeys,
			Subscriber: cfg.PublicURL,
			Client:     &http.Client{Timeout: 15 * time.Second},
		},
	}

	// Rate limiter for login
	loginLimiter := handlers.NewIPRateLimiter(cfg.RateLimitLoginMax, cfg.RateLimitLoginWindow)

	// Handlers
	authHandler := handlers.NewAuthHandler(cfg, sessionRepo, userRepo, loginLimiter)
	categoryHandler := handlers.NewCategoryHandler(categoryRepo)
	blockHandler := handlers.NewBlockHandler(blockRepo, settingsRepo)
	templateHandler := handlers.NewTemplateHandler(templateRepo)
	settingsHandler := handlers.NewSettingsHandler(settingsRepo)
	habitHandler := handlers.NewHabitHandler(habitRepo)
	sleepHandler := handlers.NewSleepHandler(sleepRepo, settingsRepo)
	reviewHandler := handlers.NewReviewHandler(reviewRepo)
	taskHandler := handlers.NewTaskHandler(taskRepo)
	pushHandler := handlers.NewPushHandler(pushRepo, scheduler, vapidKeys.Public)
	targetHandler := handlers.NewTargetHandler(targetRepo, categoryRepo, deadlineRepo)
	reactionHandler := handlers.NewReactionHandler(repository.NewReactionRepository(pool), blockRepo, userRepo, scheduler)

	// Web directory
	webDir := os.Getenv("WEB_DIR")
	if webDir == "" {
		if _, err := os.Stat("frontend/out"); err == nil {
			webDir = "frontend/out"
		} else {
			webDir = "/app/web"
		}
	}
	log.Printf("Serving static frontend from %s", webDir)

	appHandler := router.New(
		cfg, authHandler, categoryHandler, blockHandler,
		templateHandler, settingsHandler, habitHandler,
		sleepHandler, reviewHandler, taskHandler, pushHandler, targetHandler, reactionHandler, sessionRepo, userRepo, webDir,
	)

	server := &http.Server{
		Addr:         ":" + cfg.Port,
		Handler:      appHandler,
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	// Graceful shutdown channel
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)

	schedCtx, stopScheduler := context.WithCancel(context.Background())
	defer stopScheduler()
	go scheduler.Run(schedCtx)

	go func() {
		log.Printf("Cadence server listening on :%s (env: %s)", cfg.Port, cfg.AppEnv)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("Server error: %v", err)
		}
	}()

	<-stop
	log.Println("Shutting down gracefully...")
	stopScheduler()

	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer shutdownCancel()

	if err := server.Shutdown(shutdownCtx); err != nil {
		log.Printf("Server shutdown warning: %v", err)
	}
	log.Println("Cadence server stopped.")
}
