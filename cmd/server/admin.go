package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
	"golang.org/x/term"

	"cadence/internal/config"
	"cadence/internal/database"
	"cadence/internal/models"
	"cadence/internal/repository"
)

const adminUsage = `Account commands (run inside the app container):
  cadence adduser -username NAME [-display "Name"] [-partner-of USERNAME] [-copy-from USERNAME]
  cadence passwd  -username NAME
  cadence link    -a USERNAME -b USERNAME

Weekly review (used by the /weekly-review command in Claude Code):
  cadence export      -username NAME [-week YYYY-MM-DD]   print the week as JSON (read-only)
  cadence review-save -username NAME [-week YYYY-MM-DD]   save a review read from stdin

Passwords are typed at a hidden prompt; they are never passed as arguments.`

// runAdmin handles account subcommands. It returns false when args is not one.
func runAdmin(args []string) bool {
	if len(args) == 0 {
		return false
	}
	switch args[0] {
	case "adduser", "passwd", "link", "export", "review-save":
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
	deps := adminDeps{
		users:   users,
		reviews: repository.NewReviewRepository(pool),
		targets: repository.NewTargetRepository(pool),
		blocks:  repository.NewBlockRepository(pool),
	}

	switch args[0] {
	case "adduser":
		adduser(ctx, users, args[1:])
	case "passwd":
		passwd(ctx, users, args[1:])
	case "link":
		link(ctx, users, args[1:])
	case "export":
		exportWeek(ctx, deps, args[1:])
	case "review-save":
		saveReview(ctx, deps, args[1:])
	}
	return true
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
	var copyID int64
	if *copyFrom != "" {
		copyID = mustUser(ctx, users, *copyFrom).ID
	}
	var partner *models.User
	if *partnerOf != "" {
		partner = mustUser(ctx, users, *partnerOf)
	}

	hash := readNewPassword(username)
	u, err := users.Create(ctx, username, strings.TrimSpace(*display), hash, copyID)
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

func passwd(ctx context.Context, users *repository.UserRepository, args []string) {
	fs := flag.NewFlagSet("passwd", flag.ExitOnError)
	name := fs.String("username", "", "user to change")
	_ = fs.Parse(args)

	u := mustUser(ctx, users, *name)
	hash := readNewPassword(u.Username)
	if err := users.SetPassword(ctx, u.ID, hash); err != nil {
		fail("%v", err)
	}
	fmt.Printf("Password updated for %q. Existing sessions stay signed in.\n", u.Username)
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

// readNewPassword asks for a password twice at a hidden prompt and returns its bcrypt hash.
func readNewPassword(username string) string {
	first := readSecret(fmt.Sprintf("New password for %s: ", username))
	if len(first) < 8 {
		fail("password must be at least 8 characters")
	}
	if readSecret("Repeat password: ") != first {
		fail("passwords do not match")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(first), bcrypt.DefaultCost)
	if err != nil {
		fail("failed to hash password: %v", err)
	}
	return string(hash)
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
