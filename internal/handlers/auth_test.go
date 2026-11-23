package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"

	"cadence/internal/auth"
	"cadence/internal/config"
	"cadence/internal/handlers"
	"cadence/internal/repository"
)

func mustHash(t *testing.T, pw string) string {
	t.Helper()
	h, err := bcrypt.GenerateFromPassword([]byte(pw), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	return string(h)
}

func TestLoginWithUsername(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	sessions := repository.NewSessionRepository(pool)
	users := repository.NewUserRepository(pool)
	cfg := &config.Config{AppEnv: "development", AuthPasswordHash: mustHash(t, "owner-legacy-pw")}
	h := handlers.NewAuthHandler(cfg, sessions, users, handlers.NewIPRateLimiter(1000, time.Minute))
	mw := handlers.NewMiddleware(sessions, users)

	partner, err := users.Create(ctx, "partner", "Partner", mustHash(t, "partner-pw-123"), 1)
	if err != nil {
		t.Fatalf("create partner: %v", err)
	}
	if err := users.LinkPartners(ctx, 1, partner.ID); err != nil {
		t.Fatalf("link: %v", err)
	}
	noPw, err := users.Create(ctx, "nopassword", "", "", 0)
	if err != nil {
		t.Fatalf("create user without password: %v", err)
	}
	_ = noPw

	login := func(username, password string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]string{"username": username, "password": password})
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(body))
		rr := httptest.NewRecorder()
		h.Login(rr, req)
		return rr
	}
	sessionUser := func(rr *httptest.ResponseRecorder) int64 {
		t.Helper()
		var cookie *http.Cookie
		for _, c := range rr.Result().Cookies() {
			if c.Name == handlers.SessionCookieName {
				cookie = c
			}
		}
		if cookie == nil {
			t.Fatalf("no session cookie set")
		}
		var got int64
		req := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
		req.AddCookie(cookie)
		mw.RequireAuth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			got = auth.UserID(r.Context())
		})).ServeHTTP(httptest.NewRecorder(), req)
		return got
	}

	// The original owner still signs in with the legacy password until they set their own.
	rr := login("Elvin ", "owner-legacy-pw")
	if rr.Code != http.StatusOK {
		t.Fatalf("owner login: expected 200, got %d: %s", rr.Code, rr.Body.String())
	}
	if id := sessionUser(rr); id != 1 {
		t.Errorf("owner session should belong to user 1, got %d", id)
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
		{"elvin", "partner-pw-123"},
		{"ghost", "partner-pw-123"},
		{"nopassword", ""},
		{"", "owner-legacy-pw"},
	} {
		if rr := login(c.user, c.pw); rr.Code != http.StatusUnauthorized {
			t.Errorf("login(%q): expected 401, got %d", c.user, rr.Code)
		}
	}

	// Setting their own password replaces the legacy one for the owner.
	if err := users.SetPassword(ctx, 1, mustHash(t, "owner-new-pw")); err != nil {
		t.Fatal(err)
	}
	if rr := login("elvin", "owner-legacy-pw"); rr.Code != http.StatusUnauthorized {
		t.Errorf("legacy password should stop working once a password is set, got %d", rr.Code)
	}
	if rr := login("elvin", "owner-new-pw"); rr.Code != http.StatusOK {
		t.Errorf("new owner password: expected 200, got %d", rr.Code)
	}

	// /api/auth/me returns the user and their partner.
	req := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil).WithContext(auth.WithUserID(ctx, partner.ID))
	me := httptest.NewRecorder()
	h.Me(me, req)
	var body struct {
		User    struct{ Username string } `json:"user"`
		Partner *struct{ Username string } `json:"partner"`
	}
	if err := json.NewDecoder(me.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if body.User.Username != "partner" || body.Partner == nil || body.Partner.Username != "elvin" {
		t.Errorf("unexpected /me response: %+v", body)
	}
}
