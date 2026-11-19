package models

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

type DailyReview struct {
	Date            string    `json:"date"` // YYYY-MM-DD
	Rating          int       `json:"rating"` // 1 - 5
	Wins            string    `json:"wins"`
	Misses          string    `json:"misses"`
	// CountUnresolved is purely informational (for user reflection and audit history).
	// It is NOT used for scoring; accountability scores are computed dynamically from
	// blocks at read time.
	CountUnresolved int       `json:"count_unresolved"`
	ClosedAt        time.Time `json:"closed_at"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
}

// Validate ensures:
// 1. Valid YYYY-MM-DD format.
// 2. Reject future dates (cannot close tomorrow or beyond).
// 3. Date within last 7 days of todayIST.
// 4. Rating between 1 and 5.
func (r *DailyReview) Validate(todayIST string) error {
	r.Date = strings.TrimSpace(r.Date)
	if r.Date == "" {
		return errors.New("date is required (YYYY-MM-DD)")
	}

	reviewDate, err := time.Parse("2006-01-02", r.Date)
	if err != nil {
		return fmt.Errorf("invalid date format: %w", err)
	}

	todayDate, err := time.Parse("2006-01-02", todayIST)
	if err != nil {
		return fmt.Errorf("invalid server today date: %w", err)
	}

	// Reject future dates
	if reviewDate.After(todayDate) {
		return errors.New("cannot close a future day")
	}

	// Only allow past dates within last 7 days
	earliestAllowed := todayDate.AddDate(0, 0, -7)
	if reviewDate.Before(earliestAllowed) {
		return errors.New("cannot close dates older than 7 days")
	}

	if r.Rating < 1 || r.Rating > 5 {
		return errors.New("rating must be between 1 and 5")
	}

	r.Wins = strings.TrimSpace(r.Wins)
	r.Misses = strings.TrimSpace(r.Misses)

	return nil
}
