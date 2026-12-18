package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"runtime/debug"
	"strings"
	"syscall"
	"time"

	"cadence/internal/config"
	"cadence/internal/database"
	"cadence/internal/handlers"
	"cadence/internal/notify"
	"cadence/internal/repository"
	"cadence/internal/router"
)

func checkServerAuthReadiness(ctx context.Context, cfg *config.Config, userRepo *repository.UserRepository, demoRepo *repository.DemoRepository) error {
	if demoRepo != nil {
		demoInit, err := demoRepo.IsDemoInitialized(ctx)
		if err != nil {
			return fmt.Errorf("failed to verify demo database marker: %w", err)
		}
		if cfg.DemoMode {
			if !demoInit {
				return errors.New("DEMO_MODE=true requires explicit initialization: run 'cadence demo-init' on an empty demo database")
			}
			hasPersonal, err := demoRepo.HasPersonalUsers(ctx)
			if err != nil {
				return fmt.Errorf("failed to verify demo database isolation: %w", err)
			}
			if hasPersonal {
				return errors.New("refusing DEMO_MODE=true startup: database contains non-demo personal users")
			}
			return nil
		}
		if demoInit {
			return errors.New("refusing private startup: this database is initialized for DEMO_MODE")
		}
	} else if cfg.DemoMode {
		return errors.New("demo repository is required when DEMO_MODE=true")
	}

	status, err := userRepo.AuthReadiness(ctx)
	if err != nil {
		return fmt.Errorf("failed to check account readiness: %w", err)
	}

	if status.UsersWithPassword == 0 {
		if cfg.AllowPublicSignup {
			log.Println("Notice: no accounts have passwords yet, but ALLOW_PUBLIC_SIGNUP=true is enabled; register the first account at /register.")
			return nil
		}
		if status.FreshSeededOnly {
			return errors.New("no accounts are provisioned yet. Run 'cadence bootstrap -username <name>' (or 'cadence passwd -username admin') before starting the server, or set ALLOW_PUBLIC_SIGNUP=true")
		}
		return fmt.Errorf(
			"no accounts have stored passwords (unprovisioned users: %s). Run 'cadence passwd -username <name>' to provision an account before starting",
			strings.Join(status.UsersWithoutPassword, ", "),
		)
	}

	if len(status.UsersWithoutPassword) > 0 {
		log.Printf("Notice: accounts without stored passwords cannot sign in until provisioned with 'cadence passwd -username <name>': %s",
			strings.Join(status.UsersWithoutPassword, ", "))
	}
	return nil
}

func main() {
	if os.Getenv("GOMEMLIMIT") == "" {
		// Keep Go heap + Argon2id scratch allocations comfortably inside a 128 MB container limit.
		debug.SetMemoryLimit(96 * 1024 * 1024)
	}

	if runAdmin(os.Args[1:]) {
		return
	}
	log.Println("Starting Cadence...")

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("Configuration error: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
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
	inviteRepo := repository.NewInviteRepository(pool)
	demoRepo := repository.NewDemoRepository(pool)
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

	if err := checkServerAuthReadiness(ctx, cfg, userRepo, demoRepo); err != nil {
		log.Fatalf("Auth readiness error: %v", err)
	}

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

	// Rate limiters
	authLimiters := handlers.AuthLimiters{
		Login:     handlers.NewIPRateLimiter(cfg.RateLimitLoginMax, cfg.RateLimitLoginWindow),
		Register:  handlers.NewIPRateLimiter(5, time.Hour),
		Invite:    handlers.NewIPRateLimiter(15, 15*time.Minute),
		Sensitive: handlers.NewIPRateLimiter(5, 15*time.Minute),
		Demo:      handlers.NewIPRateLimiter(10, 15*time.Minute),
	}

	// Handlers
	authHandler := handlers.NewAuthHandler(cfg, sessionRepo, userRepo, inviteRepo, authLimiters)
	if cfg.DemoMode {
		authHandler.SetDemoRepo(demoRepo)
	}
	partnerHandler := handlers.NewPartnerHandler(cfg, userRepo, inviteRepo, authLimiters.Invite)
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
		cfg, authHandler, partnerHandler, categoryHandler, blockHandler,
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
	if cfg.DemoMode {
		log.Println("DEMO_MODE=true: real Web Push delivery disabled; running periodic demo cleanup")
		go func() {
			ticker := time.NewTicker(10 * time.Minute)
			defer ticker.Stop()
			for {
				select {
				case <-schedCtx.Done():
					return
				case <-ticker.C:
					cCtx, cCancel := context.WithTimeout(schedCtx, 15*time.Second)
					if n, err := demoRepo.CleanupExpired(cCtx); err != nil {
						log.Printf("demo cleanup warning: %v", err)
					} else if n > 0 {
						log.Printf("demo cleanup removed %d expired account(s)", n)
					}
					cCancel()
				}
			}
		}()
	} else {
		go scheduler.Run(schedCtx)
	}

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
