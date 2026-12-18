package models

import (
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// User is one person with their own data. PartnerID is the person who may view
// this user's schedule read-only.
type User struct {
	ID            int64      `json:"id"`
	Username      string     `json:"username"`
	DisplayName   string     `json:"display_name"`
	PasswordHash  string     `json:"-"`
	PartnerID     *int64     `json:"partner_id"`
	IsDemo        bool       `json:"is_demo,omitempty"`
	DemoExpiresAt *time.Time `json:"demo_expires_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
}

// Invitation is a single-use expiring link to register a new account.
type Invitation struct {
	ID               int64      `json:"id"`
	TokenHash        string     `json:"-"`
	Username         *string    `json:"username,omitempty"`
	DisplayName      string     `json:"display_name"`
	CopyFromUserID   *int64     `json:"-"`
	CreatedByUserID  *int64     `json:"-"`
	ExpiresAt        time.Time  `json:"expires_at"`
	ConsumedAt       *time.Time `json:"consumed_at,omitempty"`
	ConsumedByUserID *int64     `json:"-"`
	CreatedAt        time.Time  `json:"created_at"`
}

// PartnerInvitation is a single-use expiring link to link two existing accounts as partners.
type PartnerInvitation struct {
	ID               int64      `json:"id"`
	TokenHash        string     `json:"-"`
	InviterUserID    int64      `json:"inviter_user_id"`
	ExpiresAt        time.Time  `json:"expires_at"`
	AcceptedByUserID *int64     `json:"-"`
	AcceptedAt       *time.Time `json:"accepted_at,omitempty"`
	DeclinedByUserID *int64     `json:"-"`
	DeclinedAt       *time.Time `json:"declined_at,omitempty"`
	RevokedAt        *time.Time `json:"revoked_at,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
}

var usernamePattern = regexp.MustCompile(`^[a-z0-9_]{2,50}$`)

var (
	ErrInvalidUsername    = errors.New("username must be 2-50 characters: lowercase letters, digits or _")
	ErrInvalidDisplayName = errors.New("display name must be at most 100 characters")
)

// NormalizeUsername trims and lowercases a username and checks its format.
func NormalizeUsername(s string) (string, error) {
	u := strings.ToLower(strings.TrimSpace(s))
	if !usernamePattern.MatchString(u) {
		return "", ErrInvalidUsername
	}
	return u, nil
}

// NormalizeDisplayName trims a display name and checks its length.
func NormalizeDisplayName(s string) (string, error) {
	d := strings.TrimSpace(s)
	if utf8.RuneCountInString(d) > 100 {
		return "", ErrInvalidDisplayName
	}
	return d, nil
}
