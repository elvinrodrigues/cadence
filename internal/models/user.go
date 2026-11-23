package models

import (
	"errors"
	"regexp"
	"strings"
	"time"
)

// User is one person with their own data. PartnerID is the person who may view
// this user's schedule read-only.
type User struct {
	ID           int64     `json:"id"`
	Username     string    `json:"username"`
	DisplayName  string    `json:"display_name"`
	PasswordHash string    `json:"-"`
	PartnerID    *int64    `json:"partner_id"`
	CreatedAt    time.Time `json:"created_at"`
}

var usernamePattern = regexp.MustCompile(`^[a-z0-9_]{2,50}$`)

var ErrInvalidUsername = errors.New("username must be 2-50 characters: lowercase letters, digits or _")

// NormalizeUsername trims and lowercases a username and checks its format.
func NormalizeUsername(s string) (string, error) {
	u := strings.ToLower(strings.TrimSpace(s))
	if !usernamePattern.MatchString(u) {
		return "", ErrInvalidUsername
	}
	return u, nil
}
