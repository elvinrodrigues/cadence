package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"
	"time"

	"golang.org/x/term"

	"cadence/internal/auth"
	"cadence/internal/config"
	"cadence/internal/database"
	"cadence/internal/models"
	"cadence/internal/repository"
)

const adminUsage = `Account commands (run inside the app container):
  cadence bootstrap  -username NAME [-display "Name"]
  cadence adduser    -username NAME [-display "Name"] [-partner-of USERNAME] [-copy-from USERNAME]
  cadence invite     [-username NAME] [-display "Name"] [-copy-from USERNAME] [-created-by USERNAME] [-ttl 24h]
  cadence passwd     -username NAME
  cadence link       -a USERNAME -b USERNAME
  cadence auth-check [--allow-partial]

Demo mode command (requires DEMO_MODE=true on an empty database):
  cadence demo-init

Weekly review (used by the /weekly-review command in Claude Code):
  cadence export      -username NAME [-week YYYY-MM-DD]   print the week as JSON (read-only)
  cadence review-save -username NAME [-week YYYY-MM-DD]   save a review read from stdin

Passwords are typed at a hidden prompt; they are never passed as arguments.`

// runAdmin handles account subcommands before normal server startup checks.
// It returns false when args is not an admin subcommand.
func runAdmin(args []string) bool {
	if len(args) == 0 {
		return false
	}
	switch args[0] {
	case "bootstrap", "adduser", "invite", "passwd", "link", "auth-check", "demo-init", "export", "review-save":
	case "help", "-h", "--help":
		fmt.Println(adminUsage)
		os.Exit(0)
	default:
		return false
	}

	cfg, err := config.Load()
	if err != nil {
		fail("configuration error: %v", err)
	}
	if cfg.DemoMode && args[0] != "demo-init" {
		fail("subcommand %q is disabled when DEMO_MODE=true", args[0])
	}
	if !cfg.DemoMode && args[0] == "demo-init" {
		fail("demo-init requires DEMO_MODE=true on a dedicated demo database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	pool, err := database.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		fail("database connection error: %v", err)
	}
	defer pool.Close()
	if err := database.RunMigrations(pool); err != nil {
		fail("migration error: %v", err)
	}

	users := repository.NewUserRepository(pool)
	invites := repository.NewInviteRepository(pool)
	demos := repository.NewDemoRepository(pool)
	deps := adminDeps{
		users:   users,
		reviews: repository.NewReviewRepository(pool),
		targets: repository.NewTargetRepository(pool),
		blocks:  repository.NewBlockRepository(pool),
	}

	switch args[0] {
	case "bootstrap":
		bootstrap(ctx, users, args[1:])
	case "adduser":
		adduser(ctx, users, args[1:])
	case "invite":
		inviteUser(ctx, cfg, users, invites, args[1:])
	case "passwd":
		passwd(ctx, users, args[1:])
	case "link":
		link(ctx, users, args[1:])
	case "auth-check":
		authCheck(ctx, cfg, users, args[1:])
	case "demo-init":
		demoInit(ctx, demos)
	case "export":
		exportWeek(ctx, deps, args[1:])
	case "review-save":
		saveReview(ctx, deps, args[1:])
	}
	return true
}

func demoInit(ctx context.Context, demos *repository.DemoRepository) {
	if err := demos.InitDemoDB(ctx); err != nil {
		if errors.Is(err, repository.ErrPersonalDataPresent) {
			fail("refusing demo-init: database contains personal users or data; use a separate empty PostgreSQL database")
		}
		fail("%v", err)
	}
	fmt.Println("Demo database initialized cleanly.")
}

func bootstrap(ctx context.Context, users *repository.UserRepository, args []string) {
	fs := flag.NewFlagSet("bootstrap", flag.ExitOnError)
	name := fs.String("username", "", "login name for the initial account (lowercase letters, digits, _)")
	display := fs.String("display", "", "name shown in the app")
	_ = fs.Parse(args)

	username, err := models.NormalizeUsername(*name)
	if err != nil {
		fail("%v", err)
	}
	displayName, err := models.NormalizeDisplayName(*display)
	if err != nil {
		fail("%v", err)
	}

	hash := readNewPassword(ctx, username)
	u, err := users.BootstrapOwner(ctx, username, displayName, hash)
	if err != nil {
		if errors.Is(err, repository.ErrAlreadyBootstrapped) {
			fail("an account with a password already exists; use 'adduser', 'invite', or 'passwd' instead")
		}
		if errors.Is(err, repository.ErrUsernameTaken) {
			fail("username %q already exists", username)
		}
		fail("%v", err)
	}
	fmt.Printf("Provisioned initial account %q (id %d).\n", u.Username, u.ID)
}

func adduser(ctx context.Context, users *repository.UserRepository, args []string) {
	fs := flag.NewFlagSet("adduser", flag.ExitOnError)
	name := fs.String("username", "", "login name (lowercase letters, digits, _)")
	display := fs.String("display", "", "name shown in the app")
	partnerOf := fs.String("partner-of", "", "link as partner of this existing user")
	copyFrom := fs.String("copy-from", "", "start with a copy of this user's categories and settings")
	_ = fs.Parse(args)

	username, err := models.NormalizeUsername(*name)
	if err != nil {
		fail("%v", err)
	}
	displayName, err := models.NormalizeDisplayName(*display)
	if err != nil {
		fail("%v", err)
	}

	var copyID int64
	if *copyFrom != "" {
		copyID = mustUser(ctx, users, *copyFrom).ID
	}
	var partner *models.User
	if *partnerOf != "" {
		partner = mustUser(ctx, users, *partnerOf)
	}

	hash := readNewPassword(ctx, username)
	var u *models.User
	if copyID != 0 {
		u, err = users.Create(ctx, username, displayName, hash, copyID)
	} else {
		u, err = users.CreateWithDefaults(ctx, username, displayName, hash)
	}
	if errors.Is(err, repository.ErrUsernameTaken) {
		fail("username %q already exists", username)
	}
	if err != nil {
		fail("%v", err)
	}
	fmt.Printf("Created user %q (id %d).\n", u.Username, u.ID)

	if partner != nil {
		if err := users.LinkPartners(ctx, u.ID, partner.ID); err != nil {
			fail("user created, but linking partners failed: %v", err)
		}
		fmt.Printf("Linked %q and %q as partners.\n", u.Username, partner.Username)
	}
}

func inviteUser(ctx context.Context, cfg *config.Config, users *repository.UserRepository, invites *repository.InviteRepository, args []string) {
	fs := flag.NewFlagSet("invite", flag.ExitOnError)
	name := fs.String("username", "", "optional reserved username (lowercase letters, digits, _)")
	display := fs.String("display", "", "optional suggested display name")
	copyFrom := fs.String("copy-from", "", "optional user whose categories and settings to copy")
	createdBy := fs.String("created-by", "", "optional creator username")
	ttl := fs.Duration("ttl", 24*time.Hour, "invitation lifetime (e.g. 24h, 48h)")
	_ = fs.Parse(args)

	if *ttl <= 0 || *ttl > 30*24*time.Hour {
		fail("-ttl must be between 1s and 720h")
	}

	var reservedUsername *string
	if strings.TrimSpace(*name) != "" {
		u, err := models.NormalizeUsername(*name)
		if err != nil {
			fail("%v", err)
		}
		reservedUsername = &u
	}
	displayName, err := models.NormalizeDisplayName(*display)
	if err != nil {
		fail("%v", err)
	}

	var copyFromID *int64
	if *copyFrom != "" {
		id := mustUser(ctx, users, *copyFrom).ID
		copyFromID = &id
	}
	var createdByID *int64
	if *createdBy != "" {
		id := mustUser(ctx, users, *createdBy).ID
		createdByID = &id
	}

	rawBytes := make([]byte, 32)
	if _, err := rand.Read(rawBytes); err != nil {
		fail("failed to generate invite token: %v", err)
	}
	rawToken := hex.EncodeToString(rawBytes)
	inv, err := invites.CreateAccountInvite(
		ctx,
		repository.HashToken(rawToken),
		reservedUsername,
		displayName,
		copyFromID,
		createdByID,
		*ttl,
	)
	if err != nil {
		fail("%v", err)
	}

	baseURL := strings.TrimRight(cfg.PublicURL, "/")
	if baseURL == "" {
		baseURL = "http://localhost:" + cfg.Port
	}
	fmt.Printf("Created single-use invitation #%d (expires %s).\n", inv.ID, inv.ExpiresAt.UTC().Format(time.RFC3339))
	fmt.Printf("Link: %s/register?token=%s\n", baseURL, rawToken)
}

func passwd(ctx context.Context, users *repository.UserRepository, args []string) {
	fs := flag.NewFlagSet("passwd", flag.ExitOnError)
	name := fs.String("username", "", "user to change")
	_ = fs.Parse(args)

	u := mustUser(ctx, users, *name)
	hash := readNewPassword(ctx, u.Username)
	revoked, err := users.SetPasswordAndRevokeSessions(ctx, u.ID, hash)
	if err != nil {
		fail("%v", err)
	}
	fmt.Printf("Password updated for %q. Revoked %d active session(s).\n", u.Username, revoked)
}

func link(ctx context.Context, users *repository.UserRepository, args []string) {
	fs := flag.NewFlagSet("link", flag.ExitOnError)
	a := fs.String("a", "", "first username")
	b := fs.String("b", "", "second username")
	_ = fs.Parse(args)

	ua, ub := mustUser(ctx, users, *a), mustUser(ctx, users, *b)
	if err := users.LinkPartners(ctx, ua.ID, ub.ID); err != nil {
		fail("%v", err)
	}
	fmt.Printf("Linked %q and %q as partners.\n", ua.Username, ub.Username)
}

func authCheck(ctx context.Context, cfg *config.Config, users *repository.UserRepository, args []string) {
	fs := flag.NewFlagSet("auth-check", flag.ExitOnError)
	allowPartial := fs.Bool("allow-partial", false, "exit 0 as long as at least one account has a password")
	_ = fs.Parse(args)

	status, err := users.AuthReadiness(ctx)
	if err != nil {
		fail("%v", err)
	}
	fmt.Printf("Users total: %d | With stored password: %d | Without stored password: %d\n",
		status.TotalUsers, status.UsersWithPassword, len(status.UsersWithoutPassword))
	if len(status.UsersWithoutPassword) > 0 {
		fmt.Printf("Accounts lacking stored password: %s\n", strings.Join(status.UsersWithoutPassword, ", "))
		for _, u := range status.UsersWithoutPassword {
			fmt.Printf("  -> Provision with: cadence passwd -username %s\n", u)
		}
	}

	if status.UsersWithPassword == 0 && !cfg.AllowPublicSignup {
		fail("no accounts have stored passwords; run 'cadence bootstrap -username <name>' or 'cadence passwd -username <name>'")
	}
	if !*allowPartial && len(status.UsersWithoutPassword) > 0 {
		fail("one or more accounts lack a stored password (pass --allow-partial if intentional)")
	}
	fmt.Println("Auth readiness check passed.")
}

func mustUser(ctx context.Context, users *repository.UserRepository, name string) *models.User {
	username, err := models.NormalizeUsername(name)
	if err != nil {
		fail("%v", err)
	}
	u, err := users.GetByUsername(ctx, username)
	if errors.Is(err, repository.ErrNotFound) {
		fail("no user named %q", username)
	}
	if err != nil {
		fail("%v", err)
	}
	return u
}

// readNewPassword asks for a password twice at a hidden prompt and returns its Argon2id hash.
func readNewPassword(ctx context.Context, username string) string {
	first := readSecret(fmt.Sprintf("New password for %s: ", username))
	if err := auth.ValidatePassword(first); err != nil {
		fail("%v", err)
	}
	if strings.EqualFold(first, username) {
		fail("password cannot match username")
	}
	if readSecret("Repeat password: ") != first {
		fail("passwords do not match")
	}
	hash, err := auth.HashPassword(ctx, first)
	if err != nil {
		fail("failed to hash password: %v", err)
	}
	return hash
}

// stdin is shared so piped input (one password per line) is not lost between reads.
var stdin = bufio.NewReader(os.Stdin)

func readSecret(prompt string) string {
	fmt.Fprint(os.Stderr, prompt)
	fd := int(os.Stdin.Fd())
	if term.IsTerminal(fd) {
		b, err := term.ReadPassword(fd)
		fmt.Fprintln(os.Stderr)
		if err != nil {
			fail("failed to read password: %v", err)
		}
		return string(b)
	}
	line, err := stdin.ReadString('\n')
	if err != nil && line == "" {
		fail("failed to read password: %v", err)
	}
	return strings.TrimRight(line, "\r\n")
}

func fail(format string, args ...any) {
	fmt.Fprintf(os.Stderr, "error: "+format+"\n", args...)
	os.Exit(1)
}
