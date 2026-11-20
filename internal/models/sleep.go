package models

import (
	"errors"
	"fmt"
	"math"
	"time"

	"cadence/internal/timezone"
)

type SleepLog struct {
	Date      string    `json:"date"` // YYYY-MM-DD (local IST wake date)
	SleepAt   time.Time `json:"sleep_at"`
	WakeAt    time.Time `json:"wake_at"`
	Quality   int       `json:"quality"` // 1 - 5
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`

	// Derived metrics
	DurationMinutes int     `json:"duration_minutes,omitempty"`
	DurationHours   float64 `json:"duration_hours,omitempty"`
	TargetGapHours  float64 `json:"target_gap_hours,omitempty"` // actual - target
	IsUnderSixHours bool    `json:"is_under_six_hours,omitempty"`
}

func (s *SleepLog) Validate(nowUTC time.Time) error {
	if s.Date == "" {
		return errors.New("date is required (wake date in YYYY-MM-DD)")
	}
	if _, err := time.Parse("2006-01-02", s.Date); err != nil {
		return fmt.Errorf("invalid date format: expected YYYY-MM-DD: %w", err)
	}

	if s.SleepAt.IsZero() || s.WakeAt.IsZero() {
		return errors.New("sleep_at and wake_at are required")
	}

	if !s.WakeAt.After(s.SleepAt) {
		return errors.New("wake_at must be strictly after sleep_at")
	}

	if wakeDate := timezone.FormatInKolkata(s.WakeAt, "2006-01-02"); wakeDate != s.Date {
		return fmt.Errorf("date must be the IST wake date (wake_at falls on %s, not %s)", wakeDate, s.Date)
	}

	if s.Quality < 1 || s.Quality > 5 {
		return errors.New("quality rating must be between 1 and 5")
	}

	duration := s.WakeAt.Sub(s.SleepAt)
	if duration < 1*time.Hour || duration > 16*time.Hour {
		return fmt.Errorf("sleep duration must be between 1 and 16 hours (got %d min)", int(duration.Minutes()))
	}

	// Disallow future sleep/wake times (with 1 minute tolerance for slight client clock drift)
	tolerance := nowUTC.Add(1 * time.Minute)
	if s.SleepAt.After(tolerance) {
		return errors.New("sleep_at cannot be in the future")
	}
	if s.WakeAt.After(tolerance) {
		return errors.New("wake_at cannot be in the future")
	}

	return nil
}

// ComputeMetrics populates duration and target gap.
func (s *SleepLog) ComputeMetrics(targetHours float64) {
	diff := s.WakeAt.Sub(s.SleepAt)
	s.DurationMinutes = int(diff.Minutes())
	s.DurationHours = math.Round((float64(s.DurationMinutes)/60.0)*10) / 10.0
	s.IsUnderSixHours = s.DurationHours < 6.0
	if targetHours > 0 {
		gap := s.DurationHours - targetHours
		s.TargetGapHours = math.Round(gap*10) / 10.0
	}
}
