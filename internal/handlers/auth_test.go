package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"

	"cadence/internal/auth"
	"cadence/internal/config"
	"cadence/internal/handlers"
	"cadence/internal/repository"
)

func mustBcryptHash(t *testing.T, pw string) string {
	t.Helper()
	h, err := bcrypt.GenerateFromPassword([]byte(pw), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	return string(h)
}

func mustArgonHash(t *testing.T, pw string) string {
	t.Helper()
	h, err := auth.HashPassword(context.Background(), pw)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func cookieValue(rr *httptest.ResponseRecorder, name string) string {
	for _, c := range rr.Result().Cookies() {
		if c.Name == name {
			return c.Value
		}
	}
	return ""
}

func TestLoginWithUsernameAndBcryptUpgrade(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	sessions := repository.NewSessionRepository(pool)
	users := repository.NewUserRepository(pool)
	invites := repository.NewInviteRepository(pool)
	cfg := &config.Config{AppEnv: "development"}
	h := handlers.NewAuthHandler(cfg, sessions, users, invites, handlers.AuthLimiters{
		Login:     handlers.NewIPRateLimiter(1000, time.Minute),
		Register:  handlers.NewIPRateLimiter(1000, time.Minute),
		Invite:    handlers.NewIPRateLimiter(1000, time.Minute),
		Sensitive: handlers.NewIPRateLimiter(1000, time.Minute),
	})
	mw := handlers.NewMiddleware(sessions, users, cfg)

	partner, err := users.Create(ctx, "partner", "Partner", mustArgonHash(t, "partner-pw-123"), 1)
	if err != nil {
		t.Fatalf("create partner: %v", err)
	}
	if err := users.LinkPartners(ctx, 1, partner.ID); err != nil {
		t.Fatalf("link: %v", err)
	}
	if _, err := users.Create(ctx, "nopassword", "", "", 0); err != nil {
		t.Fatalf("create user without password: %v", err)
	}

	login := func(username, password string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]string{"username": username, "password": password})
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(body))
		rr := httptest.NewRecorder()
		h.Login(rr, req)
		return rr
	}
	sessionUser := func(rr *httptest.ResponseRecorder) int64 {
		t.Helper()
		tok := cookieValue(rr, handlers.SessionCookieName)
		if tok == "" {
			t.Fatalf("no session cookie set")
		}
		var got int64
		req := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
		req.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: tok})
		mw.RequireAuth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			got = auth.UserID(r.Context())
		})).ServeHTTP(httptest.NewRecorder(), req)
		return got
	}

	// User 1 has password_hash = NULL by default and must NOT log in without a provisioned hash.
	if rr := login("admin", "password123"); rr.Code != http.StatusUnauthorized {
		t.Fatalf("owner without stored hash must be rejected, got %d", rr.Code)
	}

	// Provision legacy bcrypt hash for user 1; login succeeds and upgrades to Argon2id.
	legacyBcrypt := mustBcryptHash(t, "owner-legacy-pw")
	if err := users.SetPassword(ctx, 1, legacyBcrypt); err != nil {
		t.Fatal(err)
	}
	rr := login("Admin ", "owner-legacy-pw")
	if rr.Code != http.StatusOK {
		t.Fatalf("owner login: expected 200, got %d: %s", rr.Code, rr.Body.String())
	}
	if id := sessionUser(rr); id != 1 {
		t.Errorf("owner session should belong to user 1, got %d", id)
	}
	upgraded, err := users.GetByID(ctx, 1)
	if err != nil || !strings.HasPrefix(upgraded.PasswordHash, "$argon2id$") {
		t.Fatalf("expected bcrypt hash to be upgraded to argon2id, got %q (%v)", upgraded.PasswordHash, err)
	}

	rr = login("partner", "partner-pw-123")
	if rr.Code != http.StatusOK {
		t.Fatalf("partner login: expected 200, got %d", rr.Code)
	}
	if id := sessionUser(rr); id != partner.ID {
		t.Errorf("partner session should belong to user %d, got %d", partner.ID, id)
	}

	// Wrong password, a password that belongs to someone else, unknown user, user
	// without a password, and an empty username all fail the same way.
	for _, c := range []struct{ user, pw string }{
		{"partner", "wrong"},
		{"partner", "owner-legacy-pw"},
		{"admin", "partner-pw-123"},
		{"ghost", "partner-pw-123"},
		{"nopassword", ""},
		{"", "owner-legacy-pw"},
	} {
		if rr := login(c.user, c.pw); rr.Code != http.StatusUnauthorized {
			t.Errorf("login(%q): expected 401, got %d", c.user, rr.Code)
		}
	}

	// Verify SetPasswordIfMatch does not overwrite a concurrent password change.
	if err := users.SetPassword(ctx, 1, mustArgonHash(t, "owner-new-pw")); err != nil {
		t.Fatal(err)
	}
	swapped, err := users.SetPasswordIfMatch(ctx, 1, legacyBcrypt, mustArgonHash(t, "stale-upgrade"))
	if err != nil || swapped {
		t.Fatalf("expected stale rehash conditional update to return false, got swapped=%v err=%v", swapped, err)
	}
	if rr := login("admin", "owner-new-pw"); rr.Code != http.StatusOK {
		t.Errorf("new owner password should still work, got %d", rr.Code)
	}

	// /api/auth/me returns the user and their partner.
	req := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil).WithContext(auth.WithUserID(ctx, partner.ID))
	me := httptest.NewRecorder()
	h.Me(me, req)
	var body struct {
		User    struct{ Username string }  `json:"user"`
		Partner *struct{ Username string } `json:"partner"`
	}
	if err := json.NewDecoder(me.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if body.User.Username != "partner" || body.Partner == nil || body.Partner.Username != "admin" {
		t.Errorf("unexpected /me response: %+v", body)
	}
}

func TestInviteAndPublicRegistrationFlows(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	sessions := repository.NewSessionRepository(pool)
	users := repository.NewUserRepository(pool)
	invites := repository.NewInviteRepository(pool)

	newMux := func(publicSignup bool, loginMax int) http.Handler {
		cfg := &config.Config{
			AppEnv:               "development",
			AllowPublicSignup:    publicSignup,
			RateLimitLoginMax:    loginMax,
			RateLimitLoginWindow: time.Minute,
			PublicURL:            "http://localhost:8080",
		}
		ah := handlers.NewAuthHandler(cfg, sessions, users, invites, handlers.AuthLimiters{
			Login:     handlers.NewIPRateLimiter(loginMax, time.Minute),
			Register:  handlers.NewIPRateLimiter(10, time.Minute),
			Invite:    handlers.NewIPRateLimiter(20, time.Minute),
			Sensitive: handlers.NewIPRateLimiter(10, time.Minute),
		})
		mw := handlers.NewMiddleware(sessions, users, cfg)
		mux := http.NewServeMux()
		mux.HandleFunc("GET /api/auth/csrf", ah.CSRF)
		mux.HandleFunc("POST /api/auth/invite/check", ah.CheckInvite)
		mux.HandleFunc("POST /api/auth/register", ah.Register)
		mux.HandleFunc("POST /api/auth/login", ah.Login)
		mux.HandleFunc("GET /api/auth/me", ah.Me)
		mux.HandleFunc("POST /api/auth/password", ah.ChangePassword)
		mux.HandleFunc("POST /api/auth/logout-all", ah.LogoutAll)
		mux.HandleFunc("POST /api/auth/logout", ah.Logout)
		return handlers.RequireJSON(mw.RequireAuth(mw.RequireCSRF(mux)))
	}

	app := newMux(false, 3)

	getCSRF := func(h http.Handler) string {
		req := httptest.NewRequest(http.MethodGet, "/api/auth/csrf", nil)
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Fatalf("csrf failed: %d", rr.Code)
		}
		return cookieValue(rr, handlers.CSRFCookieName)
	}
	postJSON := func(h http.Handler, path, csrf string, cookies []*http.Cookie, payload any) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(payload)
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		if csrf != "" {
			req.AddCookie(&http.Cookie{Name: handlers.CSRFCookieName, Value: csrf})
			req.Header.Set(handlers.CSRFHeaderName, csrf)
		}
		for _, c := range cookies {
			req.AddCookie(c)
		}
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		return rr
	}

	csrf := getCSRF(app)

	// Open registration blocked when ALLOW_PUBLIC_SIGNUP=false.
	if rr := postJSON(app, "/api/auth/register", csrf, nil, map[string]string{
		"username": "alice", "password": "strong-password-1",
	}); rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for open signup when disabled, got %d: %s", rr.Code, rr.Body.String())
	}

	// Expired invitation fails.
	expiredTok := "expired-token-123"
	if _, err := invites.CreateAccountInvite(ctx, repository.HashToken(expiredTok), nil, "", nil, nil, -time.Minute); err != nil {
		t.Fatal(err)
	}
	if rr := postJSON(app, "/api/auth/invite/check", csrf, nil, map[string]string{"token": expiredTok}); rr.Code != http.StatusGone {
		t.Fatalf("expected 410 for expired invite, got %d", rr.Code)
	}
	if rr := postJSON(app, "/api/auth/register", csrf, nil, map[string]string{
		"token": expiredTok, "username": "alice", "password": "strong-password-1",
	}); rr.Code != http.StatusGone {
		t.Fatalf("expected 410 registering with expired invite, got %d", rr.Code)
	}

	// Valid invite: duplicate username ("admin") fails WITHOUT consuming the invite.
	validTok := "valid-invite-tok-1"
	if _, err := invites.CreateAccountInvite(ctx, repository.HashToken(validTok), nil, "Alice", nil, nil, time.Hour); err != nil {
		t.Fatal(err)
	}
	if rr := postJSON(app, "/api/auth/register", csrf, nil, map[string]string{
		"token": validTok, "username": "ADMIN", "password": "strong-password-1",
	}); rr.Code != http.StatusConflict {
		t.Fatalf("expected 409 for duplicate normalized username, got %d: %s", rr.Code, rr.Body.String())
	}

	// Same valid invite now succeeds with normalized unique username.
	rr := postJSON(app, "/api/auth/register", csrf, nil, map[string]string{
		"token": validTok, "username": " Alice_01 ", "password": "strong-password-1",
	})
	if rr.Code != http.StatusCreated {
		t.Fatalf("expected 201 on valid invite registration, got %d: %s", rr.Code, rr.Body.String())
	}
	aliceSession := cookieValue(rr, handlers.SessionCookieName)
	aliceCSRF := cookieValue(rr, handlers.CSRFCookieName)
	if aliceSession == "" || aliceCSRF == "" {
		t.Fatalf("expected session and csrf cookies on registration")
	}

	// Reusing the consumed invite fails.
	if rr := postJSON(app, "/api/auth/register", csrf, nil, map[string]string{
		"token": validTok, "username": "bob", "password": "strong-password-1",
	}); rr.Code != http.StatusGone {
		t.Fatalf("expected 410 for reused invite, got %d", rr.Code)
	}

	// Public signup enabled: creates independent user with default categories/settings & no partner.
	pubApp := newMux(true, 3)
	pubCSRF := getCSRF(pubApp)
	rr = postJSON(pubApp, "/api/auth/register", pubCSRF, nil, map[string]string{
		"username": "Bob_Public", "display_name": "Bob", "password": "bob-password-123",
	})
	if rr.Code != http.StatusCreated {
		t.Fatalf("expected 201 for public signup, got %d: %s", rr.Code, rr.Body.String())
	}
	bob, err := users.GetByUsername(ctx, "bob_public")
	if err != nil || bob.PartnerID != nil {
		t.Fatalf("expected independent bob_public without partner, got %+v err=%v", bob, err)
	}
	var catCount int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM categories WHERE user_id = $1`, bob.ID).Scan(&catCount)
	if catCount == 0 {
		t.Errorf("expected default categories seeded for public signup user")
	}

	// Password change revokes old sessions (including another device's session) and rotates current session.
	otherLogin := postJSON(app, "/api/auth/login", csrf, nil, map[string]string{
		"username": "alice_01", "password": "strong-password-1",
	})
	if otherLogin.Code != http.StatusOK {
		t.Fatalf("expected second device login 200, got %d", otherLogin.Code)
	}
	otherSession := cookieValue(otherLogin, handlers.SessionCookieName)

	pwChange := postJSON(app, "/api/auth/password", aliceCSRF, []*http.Cookie{
		{Name: handlers.SessionCookieName, Value: aliceSession},
	}, map[string]string{
		"current_password": "strong-password-1",
		"new_password":     "even-stronger-password-2",
	})
	if pwChange.Code != http.StatusOK {
		t.Fatalf("expected password change 200, got %d: %s", pwChange.Code, pwChange.Body.String())
	}
	newAliceSession := cookieValue(pwChange, handlers.SessionCookieName)
	newAliceCSRF := cookieValue(pwChange, handlers.CSRFCookieName)

	// Old sessions (both aliceSession and otherSession) must be revoked.
	for _, stale := range []string{aliceSession, otherSession} {
		req := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
		req.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: stale})
		check := httptest.NewRecorder()
		app.ServeHTTP(check, req)
		if check.Code != http.StatusUnauthorized {
			t.Errorf("expected revoked session to return 401, got %d", check.Code)
		}
	}
	// New session stays valid and can trigger logout-all.
	req := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
	req.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: newAliceSession})
	req.AddCookie(&http.Cookie{Name: handlers.CSRFCookieName, Value: newAliceCSRF})
	check := httptest.NewRecorder()
	app.ServeHTTP(check, req)
	if check.Code != http.StatusOK {
		t.Fatalf("expected new rotated session to be valid, got %d", check.Code)
	}

	// Logout-all revokes the remaining session.
	la := postJSON(app, "/api/auth/logout-all", newAliceCSRF, []*http.Cookie{
		{Name: handlers.SessionCookieName, Value: newAliceSession},
	}, map[string]any{})
	if la.Code != http.StatusOK {
		t.Fatalf("logout-all failed: %d %s", la.Code, la.Body.String())
	}
	req = httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
	req.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: newAliceSession})
	check = httptest.NewRecorder()
	app.ServeHTTP(check, req)
	if check.Code != http.StatusUnauthorized {
		t.Errorf("expected session after logout-all to return 401, got %d", check.Code)
	}

	// Login rate limiting throttles after 3 bad attempts.
	for i := 0; i < 3; i++ {
		if rr := postJSON(app, "/api/auth/login", csrf, nil, map[string]string{
			"username": "alice_01", "password": "wrong-password",
		}); rr.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: expected 401, got %d", i+1, rr.Code)
		}
	}
	if rr := postJSON(app, "/api/auth/login", csrf, nil, map[string]string{
		"username": "alice_01", "password": "even-stronger-password-2",
	}); rr.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 when throttled, got %d", rr.Code)
	}
}

func TestPartnerInvitationWorkflowAndAccessControl(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	users := repository.NewUserRepository(pool)
	sessions := repository.NewSessionRepository(pool)
	invites := repository.NewInviteRepository(pool)
	cfg := &config.Config{AppEnv: "development", PublicURL: "http://localhost:8080"}

	alice, err := users.CreateWithDefaults(ctx, "alice", "Alice", mustArgonHash(t, "alice-pw-123"))
	if err != nil {
		t.Fatal(err)
	}
	bob, err := users.CreateWithDefaults(ctx, "bob", "Bob", mustArgonHash(t, "bob-pw-123"))
	if err != nil {
		t.Fatal(err)
	}
	charlie, err := users.CreateWithDefaults(ctx, "charlie", "Charlie", mustArgonHash(t, "charlie-pw-123"))
	if err != nil {
		t.Fatal(err)
	}

	ph := handlers.NewPartnerHandler(cfg, users, invites, handlers.NewIPRateLimiter(100, time.Minute))
	mw := handlers.NewMiddleware(sessions, users, cfg)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/partner", ph.Get)
	mux.HandleFunc("POST /api/partner/invitations", ph.CreateInvite)
	mux.HandleFunc("DELETE /api/partner/invitations/{id}", ph.RevokeInvite)
	mux.HandleFunc("POST /api/partner/invitations/inspect", ph.InspectInvite)
	mux.HandleFunc("POST /api/partner/invitations/accept", ph.AcceptInvite)
	mux.HandleFunc("POST /api/partner/invitations/decline", ph.DeclineInvite)
	mux.HandleFunc("POST /api/partner/disconnect", ph.Disconnect)
	app := handlers.RequireJSON(mw.RequireAuth(mw.RequireCSRF(mux)))

	makeCookies := func(uid int64) []*http.Cookie {
		rawSess := "sess-" + time.Now().Format("150405.000000000") + string(rune('a'+uid))
		rawCSRF := "csrf-" + rawSess
		if err := sessions.CreateWithCSRF(ctx, repository.HashToken(rawSess), repository.HashToken(rawCSRF), uid, time.Hour); err != nil {
			t.Fatal(err)
		}
		return []*http.Cookie{
			{Name: handlers.SessionCookieName, Value: rawSess},
			{Name: handlers.CSRFCookieName, Value: rawCSRF},
		}
	}
	aliceC := makeCookies(alice.ID)
	bobC := makeCookies(bob.ID)
	charlieC := makeCookies(charlie.ID)

	call := func(cookies []*http.Cookie, method, path string, body any) *httptest.ResponseRecorder {
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req := httptest.NewRequest(method, path, &buf)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		for _, c := range cookies {
			req.AddCookie(c)
			if c.Name == handlers.CSRFCookieName {
				req.Header.Set(handlers.CSRFHeaderName, c.Value)
			}
		}
		rr := httptest.NewRecorder()
		app.ServeHTTP(rr, req)
		return rr
	}

	// Alice generates invite 1 and revokes it.
	rr := call(aliceC, http.MethodPost, "/api/partner/invitations", map[string]any{})
	if rr.Code != http.StatusCreated {
		t.Fatalf("create invite 1: %d %s", rr.Code, rr.Body.String())
	}
	var created struct {
		Invitation struct{ ID int64 } `json:"invitation"`
		InvitePath string             `json:"invite_path"`
	}
	_ = json.NewDecoder(rr.Body).Decode(&created)
	tok1 := strings.TrimPrefix(created.InvitePath, "/settings?partner_invite=")

	// Bob cannot revoke Alice's invite.
	if rr := call(bobC, http.MethodDelete, "/api/partner/invitations/"+itoa(created.Invitation.ID), nil); rr.Code != http.StatusNotFound {
		t.Fatalf("bob should not revoke alice's invite, got %d", rr.Code)
	}
	// Alice revokes invite 1.
	if rr := call(aliceC, http.MethodDelete, "/api/partner/invitations/"+itoa(created.Invitation.ID), nil); rr.Code != http.StatusOK {
		t.Fatalf("alice revoke failed: %d", rr.Code)
	}
	// Revoked invite cannot be accepted.
	if rr := call(bobC, http.MethodPost, "/api/partner/invitations/accept", map[string]string{"token": tok1}); rr.Code != http.StatusGone {
		t.Fatalf("expected 410 accepting revoked invite, got %d", rr.Code)
	}

	// Alice creates invite 2 -> inspects do NOT auto-link -> Bob declines -> invite 2 is dead.
	rr = call(aliceC, http.MethodPost, "/api/partner/invitations", map[string]any{})
	_ = json.NewDecoder(rr.Body).Decode(&created)
	tok2 := strings.TrimPrefix(created.InvitePath, "/settings?partner_invite=")

	if rr := call(bobC, http.MethodPost, "/api/partner/invitations/inspect", map[string]string{"token": tok2}); rr.Code != http.StatusOK {
		t.Fatalf("inspect invite 2 failed: %d", rr.Code)
	}
	aCheck, _ := users.GetByID(ctx, alice.ID)
	if aCheck.PartnerID != nil {
		t.Fatalf("inspect must not link partners without explicit consent")
	}
	if rr := call(bobC, http.MethodPost, "/api/partner/invitations/decline", map[string]string{"token": tok2}); rr.Code != http.StatusOK {
		t.Fatalf("decline invite 2 failed: %d", rr.Code)
	}
	if rr := call(bobC, http.MethodPost, "/api/partner/invitations/accept", map[string]string{"token": tok2}); rr.Code != http.StatusGone {
		t.Fatalf("declined invite must not be accepted later, got %d", rr.Code)
	}

	// Alice creates invite 3 -> self-accept fails -> Bob accepts -> linked!
	rr = call(aliceC, http.MethodPost, "/api/partner/invitations", map[string]any{})
	_ = json.NewDecoder(rr.Body).Decode(&created)
	tok3 := strings.TrimPrefix(created.InvitePath, "/settings?partner_invite=")

	if rr := call(aliceC, http.MethodPost, "/api/partner/invitations/accept", map[string]string{"token": tok3}); rr.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on self-link, got %d", rr.Code)
	}
	if rr := call(bobC, http.MethodPost, "/api/partner/invitations/accept", map[string]string{"token": tok3}); rr.Code != http.StatusOK {
		t.Fatalf("expected 200 accepting invite 3, got %d: %s", rr.Code, rr.Body.String())
	}

	// Charlie cannot invite or steal link while Alice/Bob are paired.
	if rr := call(aliceC, http.MethodPost, "/api/partner/invitations", map[string]any{}); rr.Code != http.StatusConflict {
		t.Fatalf("expected 409 creating invite while partnered, got %d", rr.Code)
	}
	rr = call(charlieC, http.MethodPost, "/api/partner/invitations", map[string]any{})
	_ = json.NewDecoder(rr.Body).Decode(&created)
	tokC := strings.TrimPrefix(created.InvitePath, "/settings?partner_invite=")
	if rr := call(bobC, http.MethodPost, "/api/partner/invitations/accept", map[string]string{"token": tokC}); rr.Code != http.StatusConflict {
		t.Fatalf("expected 409 accepting invite while already partnered, got %d", rr.Code)
	}

	// Disconnect clears both sides cleanly.
	if rr := call(bobC, http.MethodPost, "/api/partner/disconnect", map[string]any{}); rr.Code != http.StatusOK {
		t.Fatalf("disconnect failed: %d", rr.Code)
	}
	aAfter, _ := users.GetByID(ctx, alice.ID)
	bAfter, _ := users.GetByID(ctx, bob.ID)
	if aAfter.PartnerID != nil || bAfter.PartnerID != nil {
		t.Fatalf("expected both partner_id nil after disconnect, got %v / %v", aAfter.PartnerID, bAfter.PartnerID)
	}
}

func itoa(n int64) string {
	return strconv.FormatInt(n, 10)
}

func TestSessionRotationGraceWindowAndActorGuard(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	sessions := repository.NewSessionRepository(pool)
	users := repository.NewUserRepository(pool)
	cfg := &config.Config{AppEnv: "development"}
	mw := handlers.NewMiddleware(sessions, users, cfg)

	u2, err := users.CreateWithDefaults(ctx, "user_b", "User B", mustArgonHash(t, "userb-pw-123"))
	if err != nil {
		t.Fatal(err)
	}

	rawSess := "initial-session-token-32bytes-xx"
	rawCSRF := "initial-csrf-token-32bytes-xxxxx"
	if err := sessions.CreateWithCSRF(ctx, repository.HashToken(rawSess), repository.HashToken(rawCSRF), 1, 24*time.Hour); err != nil {
		t.Fatal(err)
	}

	// Age rotated_at past 24h so the next authenticated request rotates the token.
	if _, err := pool.Exec(ctx, `UPDATE sessions SET rotated_at = NOW() - INTERVAL '25 hours' WHERE token_hash = $1`, repository.HashToken(rawSess)); err != nil {
		t.Fatal(err)
	}

	app := mw.RequireAuth(mw.RequireCSRF(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})))

	req1 := httptest.NewRequest(http.MethodGet, "/api/blocks", nil)
	req1.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: rawSess})
	rr1 := httptest.NewRecorder()
	app.ServeHTTP(rr1, req1)
	if rr1.Code != http.StatusOK {
		t.Fatalf("expected 200 on rotating request, got %d", rr1.Code)
	}
	rotatedSess := cookieValue(rr1, handlers.SessionCookieName)
	if rotatedSess == "" || rotatedSess == rawSess {
		t.Fatalf("expected new rotated session cookie, got %q", rotatedSess)
	}

	// Concurrent in-flight request still carrying old token succeeds during 30s grace window.
	req2 := httptest.NewRequest(http.MethodGet, "/api/blocks", nil)
	req2.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: rawSess})
	rr2 := httptest.NewRecorder()
	app.ServeHTTP(rr2, req2)
	if rr2.Code != http.StatusOK {
		t.Fatalf("expected 200 during rotation grace window, got %d", rr2.Code)
	}

	// Mismatched X-Cadence-Actor header (e.g. User B's offline replay under User A's cookie) is rejected with 409.
	reqMismatch := httptest.NewRequest(http.MethodPatch, "/api/blocks/1/status", nil)
	reqMismatch.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: rotatedSess})
	reqMismatch.AddCookie(&http.Cookie{Name: handlers.CSRFCookieName, Value: rawCSRF})
	reqMismatch.Header.Set(handlers.CSRFHeaderName, rawCSRF)
	reqMismatch.Header.Set(handlers.ActorHeader, itoa(u2.ID))
	rrMismatch := httptest.NewRecorder()
	app.ServeHTTP(rrMismatch, reqMismatch)
	if rrMismatch.Code != http.StatusConflict {
		t.Fatalf("expected 409 ACCOUNT_MISMATCH on actor header mismatch, got %d: %s", rrMismatch.Code, rrMismatch.Body.String())
	}
}

func TestAtomicPasswordChangeRaceAndCSRFRecovery(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	sessions := repository.NewSessionRepository(pool)
	users := repository.NewUserRepository(pool)
	invites := repository.NewInviteRepository(pool)
	cfg := &config.Config{AppEnv: "development"}
	ah := handlers.NewAuthHandler(cfg, sessions, users, invites, handlers.AuthLimiters{
		Login:     handlers.NewIPRateLimiter(100, time.Minute),
		Register:  handlers.NewIPRateLimiter(100, time.Minute),
		Invite:    handlers.NewIPRateLimiter(100, time.Minute),
		Sensitive: handlers.NewIPRateLimiter(100, time.Minute),
	})
	mw := handlers.NewMiddleware(sessions, users, cfg)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/auth/csrf", ah.CSRF)
	mux.HandleFunc("GET /api/auth/me", ah.Me)
	mux.HandleFunc("POST /api/auth/login", ah.Login)
	mux.HandleFunc("POST /api/auth/password", ah.ChangePassword)
	mux.HandleFunc("PATCH /api/auth/account", ah.UpdateAccount)
	app := handlers.RequireJSON(mw.RequireAuth(mw.RequireCSRF(mux)))

	oldHash := mustArgonHash(t, "initial-secret-123")
	if err := users.SetPassword(ctx, 1, oldHash); err != nil {
		t.Fatal(err)
	}

	// Regression 1: In-flight login cannot mint a session once a concurrent password change commits.
	newHash := mustArgonHash(t, "changed-secret-456")
	if _, err := users.SetPasswordAndRevokeSessions(ctx, 1, newHash); err != nil {
		t.Fatal(err)
	}
	minted, err := sessions.CreateIfPasswordMatches(ctx, 1, oldHash, "", "stale-sess", "stale-csrf", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if minted {
		t.Fatalf("expected CreateIfPasswordMatches to reject stale password hash after concurrent password change")
	}

	// Regression 2: Two concurrent ChangePasswordAtomic calls with same expectedOldHash — only one succeeds.
	okCh := make(chan error, 2)
	for i := 0; i < 2; i++ {
		idx := i
		go func() {
			_, err := users.ChangePasswordAtomic(
				ctx,
				1,
				newHash,
				mustArgonHash(t, "next-secret-"+itoa(int64(idx))),
				"sess-"+itoa(int64(idx)),
				"csrf-"+itoa(int64(idx)),
				time.Hour,
			)
			okCh <- err
		}()
	}
	err1, err2 := <-okCh, <-okCh
	successCount := 0
	if err1 == nil {
		successCount++
	}
	if err2 == nil {
		successCount++
	}
	if successCount != 1 {
		t.Fatalf("expected exactly 1 concurrent ChangePasswordAtomic to succeed, got %d (err1=%v, err2=%v)", successCount, err1, err2)
	}

	// Regression 3: CSRF recovery when session cookie is valid but cadence_csrf is missing or mismatched.
	rawSess := "valid-session-for-csrf-recovery"
	rawCSRF := "valid-csrf-for-session"
	if err := sessions.CreateWithCSRF(ctx, repository.HashToken(rawSess), repository.HashToken(rawCSRF), 1, time.Hour); err != nil {
		t.Fatal(err)
	}

	// Mismatched cookie -> mutation fails 403 CSRF_FAILED
	badReq := httptest.NewRequest(http.MethodPatch, "/api/auth/account", bytes.NewBufferString(`{"display_name":"Test"}`))
	badReq.Header.Set("Content-Type", "application/json")
	badReq.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: rawSess})
	badReq.AddCookie(&http.Cookie{Name: handlers.CSRFCookieName, Value: "stale-mismatched-csrf"})
	badReq.Header.Set(handlers.CSRFHeaderName, "stale-mismatched-csrf")
	badRR := httptest.NewRecorder()
	app.ServeHTTP(badRR, badReq)
	if badRR.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on mismatched CSRF cookie, got %d", badRR.Code)
	}

	// GET /api/auth/csrf heals the mismatched CSRF cookie and updates sessions.csrf_token_hash
	healReq := httptest.NewRequest(http.MethodGet, "/api/auth/csrf", nil)
	healReq.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: rawSess})
	healReq.AddCookie(&http.Cookie{Name: handlers.CSRFCookieName, Value: "stale-mismatched-csrf"})
	healRR := httptest.NewRecorder()
	app.ServeHTTP(healRR, healReq)
	if healRR.Code != http.StatusOK {
		t.Fatalf("expected 200 healing CSRF, got %d", healRR.Code)
	}
	healedCSRF := cookieValue(healRR, handlers.CSRFCookieName)
	if healedCSRF == "" || healedCSRF == "stale-mismatched-csrf" {
		t.Fatalf("expected fresh healed CSRF cookie, got %q", healedCSRF)
	}

	// Subsequent mutation with healed CSRF succeeds!
	goodReq := httptest.NewRequest(http.MethodPatch, "/api/auth/account", bytes.NewBufferString(`{"display_name":"Recovered"}`))
	goodReq.Header.Set("Content-Type", "application/json")
	goodReq.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: rawSess})
	goodReq.AddCookie(&http.Cookie{Name: handlers.CSRFCookieName, Value: healedCSRF})
	goodReq.Header.Set(handlers.CSRFHeaderName, healedCSRF)
	goodRR := httptest.NewRecorder()
	app.ServeHTTP(goodRR, goodReq)
	if goodRR.Code != http.StatusOK {
		t.Fatalf("expected 200 after CSRF recovery, got %d: %s", goodRR.Code, goodRR.Body.String())
	}

	// Also verify GET /api/auth/me heals missing CSRF cookie.
	meReq := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
	meReq.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: rawSess})
	meRR := httptest.NewRecorder()
	app.ServeHTTP(meRR, meReq)
	if meRR.Code != http.StatusOK || cookieValue(meRR, handlers.CSRFCookieName) == "" {
		t.Fatalf("expected /api/auth/me to heal missing CSRF cookie, code=%d cookie=%q", meRR.Code, cookieValue(meRR, handlers.CSRFCookieName))
	}
}

func TestDemoModeTwoVisitorsIsolationRestrictionsAndDisabledMode(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	sessions := repository.NewSessionRepository(pool)
	users := repository.NewUserRepository(pool)
	invites := repository.NewInviteRepository(pool)
	demos := repository.NewDemoRepository(pool)

	if err := demos.InitDemoDB(ctx); err != nil {
		t.Fatalf("InitDemoDB: %v", err)
	}

	// Disabled demo mode returns 404.
	disabledCfg := &config.Config{AppEnv: "development", DemoMode: false}
	disabledH := handlers.NewAuthHandler(disabledCfg, sessions, users, invites, handlers.AuthLimiters{})
	disabledReq := httptest.NewRequest(http.MethodPost, "/api/auth/demo", nil)
	disabledRR := httptest.NewRecorder()
	disabledH.StartDemo(disabledRR, disabledReq)
	if disabledRR.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when DemoMode=false, got %d", disabledRR.Code)
	}

	cfg := &config.Config{
		AppEnv:          "development",
		DemoMode:        true,
		DemoSessionTTL:  time.Hour,
		DemoMaxVisitors: 10,
	}
	ah := handlers.NewAuthHandler(cfg, sessions, users, invites, handlers.AuthLimiters{
		Demo: handlers.NewIPRateLimiter(100, time.Minute),
	})
	ah.SetDemoRepo(demos)
	ph := handlers.NewPartnerHandler(cfg, users, invites, handlers.NewIPRateLimiter(100, time.Minute))
	pushH := handlers.NewPushHandler(repository.NewPushRepository(pool), nil, "pub")
	blockH := handlers.NewBlockHandler(repository.NewBlockRepository(pool), repository.NewSettingsRepository(pool))
	mw := handlers.NewMiddleware(sessions, users, cfg)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/auth/csrf", ah.CSRF)
	mux.HandleFunc("POST /api/auth/demo", ah.StartDemo)
	mux.HandleFunc("POST /api/auth/demo/reset", ah.ResetDemo)
	mux.HandleFunc("POST /api/auth/login", ah.Login)
	mux.HandleFunc("POST /api/auth/register", ah.Register)
	mux.HandleFunc("POST /api/auth/password", ah.ChangePassword)
	mux.HandleFunc("PATCH /api/auth/account", ah.UpdateAccount)
	mux.HandleFunc("GET /api/auth/me", ah.Me)
	mux.HandleFunc("POST /api/partner/invitations", ph.CreateInvite)
	mux.HandleFunc("POST /api/partner/disconnect", ph.Disconnect)
	mux.HandleFunc("POST /api/push/test", pushH.Test)
	mux.HandleFunc("POST /api/push/subscriptions", pushH.Subscribe)
	mux.HandleFunc("GET /api/blocks", blockH.List)
	mux.HandleFunc("POST /api/blocks", blockH.Create)
	app := handlers.RequireJSON(mw.RequireAuth(mw.RequireCSRF(mux)))

	getCSRF := func() string {
		req := httptest.NewRequest(http.MethodGet, "/api/auth/csrf", nil)
		rr := httptest.NewRecorder()
		app.ServeHTTP(rr, req)
		return cookieValue(rr, handlers.CSRFCookieName)
	}
	startVisitor := func() ([]*http.Cookie, int64) {
		csrf := getCSRF()
		req := httptest.NewRequest(http.MethodPost, "/api/auth/demo", bytes.NewBufferString(`{}`))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: handlers.CSRFCookieName, Value: csrf})
		req.Header.Set(handlers.CSRFHeaderName, csrf)
		rr := httptest.NewRecorder()
		app.ServeHTTP(rr, req)
		if rr.Code != http.StatusCreated {
			t.Fatalf("StartDemo failed: %d %s", rr.Code, rr.Body.String())
		}
		var out struct {
			Demo bool `json:"demo"`
			User struct {
				ID int64 `json:"id"`
			} `json:"user"`
		}
		_ = json.NewDecoder(rr.Body).Decode(&out)
		if !out.Demo || out.User.ID == 0 {
			t.Fatalf("unexpected StartDemo payload: %+v", out)
		}
		return []*http.Cookie{
			{Name: handlers.SessionCookieName, Value: cookieValue(rr, handlers.SessionCookieName)},
			{Name: handlers.CSRFCookieName, Value: cookieValue(rr, handlers.CSRFCookieName)},
		}, out.User.ID
	}

	c1, uid1 := startVisitor()
	c2, uid2 := startVisitor()
	if uid1 == uid2 {
		t.Fatalf("two demo visitors must have separate user IDs")
	}

	callAs := func(cookies []*http.Cookie, method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		for _, c := range cookies {
			req.AddCookie(c)
			if c.Name == handlers.CSRFCookieName {
				req.Header.Set(handlers.CSRFHeaderName, c.Value)
			}
		}
		rr := httptest.NewRecorder()
		app.ServeHTTP(rr, req)
		return rr
	}

	// Visitor 1 creates a custom block; Visitor 2 must NOT see it.
	if rr := callAs(c1, http.MethodPost, "/api/blocks", `{"title":"Visitor1 Custom Block","start_at":"2026-12-18T10:00:00Z","end_at":"2026-12-18T11:00:00Z"}`); rr.Code != http.StatusCreated {
		t.Fatalf("visitor 1 create block failed: %d %s", rr.Code, rr.Body.String())
	}
	v2Blocks := callAs(c2, http.MethodGet, "/api/blocks?from=2026-12-18T00:00:00Z&to=2026-12-19T00:00:00Z", "")
	if strings.Contains(v2Blocks.Body.String(), "Visitor1 Custom Block") {
		t.Fatalf("cross-visitor demo leak detected!")
	}

	// Reset wipes Visitor 1's custom block.
	if rr := callAs(c1, http.MethodPost, "/api/auth/demo/reset", `{}`); rr.Code != http.StatusOK {
		t.Fatalf("demo reset failed: %d %s", rr.Code, rr.Body.String())
	}
	v1Blocks := callAs(c1, http.MethodGet, "/api/blocks?from=2026-12-18T00:00:00Z&to=2026-12-19T00:00:00Z", "")
	if strings.Contains(v1Blocks.Body.String(), "Visitor1 Custom Block") {
		t.Fatalf("expected demo reset to wipe Visitor 1 custom block")
	}

	// Blocked sensitive actions in demo mode.
	for _, tc := range []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodPost, "/api/auth/login", `{"username":"x","password":"y"}`},
		{http.MethodPost, "/api/auth/register", `{"username":"x","password":"y"}`},
		{http.MethodPost, "/api/auth/password", `{"current_password":"a","new_password":"b"}`},
		{http.MethodPatch, "/api/auth/account", `{"display_name":"hack"}`},
		{http.MethodPost, "/api/partner/invitations", `{}`},
		{http.MethodPost, "/api/partner/disconnect", `{}`},
		{http.MethodPost, "/api/push/test", `{}`},
		{http.MethodPost, "/api/push/subscriptions", `{"endpoint":"https://push.example/1","keys":{"p256dh":"a","auth":"b"}}`},
	} {
		if rr := callAs(c1, tc.method, tc.path, tc.body); rr.Code != http.StatusForbidden {
			t.Errorf("%s %s in demo mode: expected 403, got %d (%s)", tc.method, tc.path, rr.Code, rr.Body.String())
		}
	}
}

func cookieByName(rr *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, c := range rr.Result().Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}

func assertWithin2Seconds(t *testing.T, label string, got, want time.Time) {
	t.Helper()
	diff := got.UTC().Sub(want.UTC())
	if diff < 0 {
		diff = -diff
	}
	if diff > 2*time.Second {
		t.Fatalf("%s mismatch: got=%s want=%s (diff=%s)", label, got.UTC(), want.UTC(), diff)
	}
}

func TestDemoExpirationConsistencyResetLogoutAndCleanup(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	sessions := repository.NewSessionRepository(pool)
	users := repository.NewUserRepository(pool)
	invites := repository.NewInviteRepository(pool)
	demos := repository.NewDemoRepository(pool)

	if err := demos.InitDemoDB(ctx); err != nil {
		t.Fatalf("InitDemoDB: %v", err)
	}

	const demoTTL = 45 * time.Minute
	cfg := &config.Config{
		AppEnv:          "development",
		DemoMode:        true,
		DemoSessionTTL:  demoTTL,
		DemoMaxVisitors: 2,
	}
	ah := handlers.NewAuthHandler(cfg, sessions, users, invites, handlers.AuthLimiters{
		Demo: handlers.NewIPRateLimiter(100, time.Minute),
	})
	ah.SetDemoRepo(demos)
	mw := handlers.NewMiddleware(sessions, users, cfg)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/auth/csrf", ah.CSRF)
	mux.HandleFunc("POST /api/auth/demo", ah.StartDemo)
	mux.HandleFunc("POST /api/auth/demo/reset", ah.ResetDemo)
	mux.HandleFunc("POST /api/auth/logout", ah.Logout)
	mux.HandleFunc("GET /api/auth/me", ah.Me)
	app := handlers.RequireJSON(mw.RequireAuth(mw.RequireCSRF(mux)))

	startDemo := func() (visitorID int64, partnerID int64, sessCookie, csrfCookie *http.Cookie, demoExp time.Time) {
		req := httptest.NewRequest(http.MethodGet, "/api/auth/csrf", nil)
		rr := httptest.NewRecorder()
		app.ServeHTTP(rr, req)
		initCSRF := cookieByName(rr, handlers.CSRFCookieName)

		sReq := httptest.NewRequest(http.MethodPost, "/api/auth/demo", bytes.NewBufferString(`{}`))
		sReq.Header.Set("Content-Type", "application/json")
		sReq.AddCookie(&http.Cookie{Name: handlers.CSRFCookieName, Value: initCSRF.Value})
		sReq.Header.Set(handlers.CSRFHeaderName, initCSRF.Value)
		sRR := httptest.NewRecorder()
		app.ServeHTTP(sRR, sReq)
		if sRR.Code != http.StatusCreated {
			t.Fatalf("StartDemo failed: %d %s", sRR.Code, sRR.Body.String())
		}
		var out struct {
			DemoExpiresAt time.Time `json:"demo_expires_at"`
			User          struct {
				ID int64 `json:"id"`
			} `json:"user"`
			Partner struct {
				ID int64 `json:"id"`
			} `json:"partner"`
		}
		if err := json.NewDecoder(sRR.Body).Decode(&out); err != nil {
			t.Fatal(err)
		}
		return out.User.ID, out.Partner.ID, cookieByName(sRR, handlers.SessionCookieName), cookieByName(sRR, handlers.CSRFCookieName), out.DemoExpiresAt
	}

	// 1. Start Visitor 1 and verify users (visitor + partner), session, and browser cookies share identical expiry.
	v1, p1, s1, c1, exp1 := startDemo()
	var v1Exp, p1Exp, sess1Exp time.Time
	if err := pool.QueryRow(ctx, `SELECT demo_expires_at FROM users WHERE id = $1`, v1).Scan(&v1Exp); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT demo_expires_at FROM users WHERE id = $1`, p1).Scan(&p1Exp); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT expires_at FROM sessions WHERE token_hash = $1`, repository.HashToken(s1.Value)).Scan(&sess1Exp); err != nil {
		t.Fatal(err)
	}
	assertWithin2Seconds(t, "visitor.demo_expires_at", v1Exp, exp1)
	assertWithin2Seconds(t, "partner.demo_expires_at", p1Exp, exp1)
	assertWithin2Seconds(t, "sessions.expires_at", sess1Exp, exp1)
	assertWithin2Seconds(t, "session cookie Expires", s1.Expires, exp1)
	assertWithin2Seconds(t, "csrf cookie Expires", c1.Expires, exp1)
	if s1.MaxAge <= 0 || s1.MaxAge > int(demoTTL.Seconds())+2 || c1.MaxAge != s1.MaxAge {
		t.Fatalf("expected demo cookie MaxAge aligned to ~%ds, got sess=%d csrf=%d", int(demoTTL.Seconds()), s1.MaxAge, c1.MaxAge)
	}

	// 2. Healing missing CSRF cookie via /api/auth/me must keep the demo expiry (not extend to 30d).
	healReq := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
	healReq.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: s1.Value})
	healRR := httptest.NewRecorder()
	app.ServeHTTP(healRR, healReq)
	if healRR.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/auth/me, got %d", healRR.Code)
	}
	healedCSRF := cookieByName(healRR, handlers.CSRFCookieName)
	if healedCSRF == nil || healedCSRF.Value == "" {
		t.Fatalf("expected healed CSRF cookie")
	}
	assertWithin2Seconds(t, "healed csrf cookie Expires", healedCSRF.Expires, exp1)

	// 3. Reset demo extends visitor, partner, session, AND refreshed cookies together.
	if _, err := pool.Exec(ctx, `UPDATE users SET demo_expires_at = NOW() + INTERVAL '5 minutes' WHERE id IN ($1, $2)`, v1, p1); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE sessions SET expires_at = NOW() + INTERVAL '5 minutes' WHERE user_id = $1`, v1); err != nil {
		t.Fatal(err)
	}
	resetReq := httptest.NewRequest(http.MethodPost, "/api/auth/demo/reset", bytes.NewBufferString(`{}`))
	resetReq.Header.Set("Content-Type", "application/json")
	resetReq.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: s1.Value})
	resetReq.AddCookie(&http.Cookie{Name: handlers.CSRFCookieName, Value: healedCSRF.Value})
	resetReq.Header.Set(handlers.CSRFHeaderName, healedCSRF.Value)
	resetRR := httptest.NewRecorder()
	app.ServeHTTP(resetRR, resetReq)
	if resetRR.Code != http.StatusOK {
		t.Fatalf("ResetDemo failed: %d %s", resetRR.Code, resetRR.Body.String())
	}
	var resetBody struct {
		DemoExpiresAt time.Time `json:"demo_expires_at"`
	}
	if err := json.NewDecoder(resetRR.Body).Decode(&resetBody); err != nil {
		t.Fatal(err)
	}
	var v1After, p1After, sessAfter time.Time
	_ = pool.QueryRow(ctx, `SELECT demo_expires_at FROM users WHERE id = $1`, v1).Scan(&v1After)
	_ = pool.QueryRow(ctx, `SELECT demo_expires_at FROM users WHERE id = $1`, p1).Scan(&p1After)
	_ = pool.QueryRow(ctx, `SELECT expires_at FROM sessions WHERE user_id = $1`, v1).Scan(&sessAfter)
	if time.Until(resetBody.DemoExpiresAt) < 40*time.Minute {
		t.Fatalf("expected ResetDemo to extend expiry to ~45m, got %s", resetBody.DemoExpiresAt)
	}
	assertWithin2Seconds(t, "reset visitor.demo_expires_at", v1After, resetBody.DemoExpiresAt)
	assertWithin2Seconds(t, "reset partner.demo_expires_at", p1After, resetBody.DemoExpiresAt)
	assertWithin2Seconds(t, "reset sessions.expires_at", sessAfter, resetBody.DemoExpiresAt)
	resetSessC := cookieByName(resetRR, handlers.SessionCookieName)
	resetCSRFC := cookieByName(resetRR, handlers.CSRFCookieName)
	if resetSessC == nil || resetCSRFC == nil {
		t.Fatalf("expected refreshed session and csrf cookies on demo reset")
	}
	assertWithin2Seconds(t, "reset session cookie Expires", resetSessC.Expires, resetBody.DemoExpiresAt)
	assertWithin2Seconds(t, "reset csrf cookie Expires", resetCSRFC.Expires, resetBody.DemoExpiresAt)

	// 4. Logout (Exit demo) clears cookies, removes session, and frees both demo users immediately.
	v2, p2, s2, c2, _ := startDemo()
	logReq := httptest.NewRequest(http.MethodPost, "/api/auth/logout", bytes.NewBufferString(`{}`))
	logReq.Header.Set("Content-Type", "application/json")
	logReq.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: s2.Value})
	logReq.AddCookie(&http.Cookie{Name: handlers.CSRFCookieName, Value: c2.Value})
	logReq.Header.Set(handlers.CSRFHeaderName, c2.Value)
	logRR := httptest.NewRecorder()
	app.ServeHTTP(logRR, logReq)
	if logRR.Code != http.StatusOK {
		t.Fatalf("demo logout failed: %d %s", logRR.Code, logRR.Body.String())
	}
	if cleared := cookieByName(logRR, handlers.SessionCookieName); cleared == nil || cleared.MaxAge >= 0 {
		t.Fatalf("expected expired session cookie on logout, got %+v", cleared)
	}
	var countV2 int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM users WHERE id IN ($1, $2)`, v2, p2).Scan(&countV2)
	if countV2 != 0 {
		t.Fatalf("expected Exit demo to remove both visitor and partner rows immediately, found %d", countV2)
	}

	// Capacity slot freed by Exit demo allows a new visitor right away.
	v3, _, _, _, _ := startDemo()
	if v3 == 0 {
		t.Fatal("expected freed capacity slot to admit new demo visitor")
	}

	// 5. Expired demo session is rejected cleanly with 401 and cleared on CleanupExpired.
	if _, err := pool.Exec(ctx, `UPDATE users SET demo_expires_at = NOW() - INTERVAL '1 minute' WHERE id IN ($1, $2)`, v1, p1); err != nil {
		t.Fatal(err)
	}
	expReq := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
	expReq.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: s1.Value})
	expRR := httptest.NewRecorder()
	app.ServeHTTP(expRR, expReq)
	if expRR.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on expired demo session, got %d", expRR.Code)
	}
	if cleared := cookieByName(expRR, handlers.SessionCookieName); cleared == nil || cleared.MaxAge >= 0 {
		t.Fatalf("expected expired demo request to clear stale session cookie, got %+v", cleared)
	}

	deleted, err := demos.CleanupExpired(ctx)
	if err != nil || deleted != 2 {
		t.Fatalf("expected CleanupExpired to remove 2 rows (expired visitor + partner), got %d err=%v", deleted, err)
	}
}
