package models

import (
	"errors"
	"strings"
	"time"

	"cadence/internal/timezone"
)

const (
	MaxActiveHabits = 5
	// HabitMaxActiveAdvisoryLockID is the dedicated 64-bit PostgreSQL transaction advisory
	// lock identifier (pg_advisory_xact_lock) used to serialize active habit count validation
	// across concurrent create and reactivation requests, ensuring MaxActiveHabits (5) is never exceeded.
	HabitMaxActiveAdvisoryLockID int64 = 8847291
	HabitLockKey                       = HabitMaxActiveAdvisoryLockID
)

var (
	ErrMaxActiveHabitsExceeded = errors.New("maximum 5 active habits allowed; deactivate one before adding or reactivating")
	ErrHabitNotFound           = errors.New("habit not found")
	ErrHabitFutureDate         = errors.New("cannot mark habit for a future date")
	ErrHabitDateBeforeCreation = errors.New("cannot mark habit for a date before its creation")
)

type Habit struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	Active    bool      `json:"active"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`

	// Derived / date-specific fields
	Done    bool    `json:"done"`
	Streak  int     `json:"streak"`
	HitRate float64 `json:"hit_rate"` // percentage (0.0 to 100.0)
}

func (h *Habit) Validate() error {
	h.Name = strings.TrimSpace(h.Name)
	if h.Name == "" {
		return errors.New("habit name cannot be empty")
	}
	return nil
}

// CalculateStreakAndHitRate computes current streak and lifetime hit rate percentage.
// - If today isn't ticked yet, count the streak from yesterday (streak kept, pending today).
// - Hit rate denominator starts at the habit's created date (converted to Asia/Kolkata IST) up to asOfDateStr (inclusive, min 1 day).
func CalculateStreakAndHitRate(createdAt time.Time, asOfDateStr string, logsByDate map[string]bool) (streak int, hitRate float64) {
	asOfDate, err := time.Parse("2006-01-02", asOfDateStr)
	if err != nil {
		return 0, 0
	}

	createdDateStr := timezone.FormatInKolkata(createdAt, "2006-01-02")
	createdDate, err := time.Parse("2006-01-02", createdDateStr)
	if err != nil {
		createdDate = asOfDate
	}

	// 1. Streak Calculation
	todayDone := logsByDate[asOfDateStr]
	if todayDone {
		// Today is done: count backwards from today
		cur := asOfDate
		for {
			dStr := cur.Format("2006-01-02")
			if logsByDate[dStr] {
				streak++
				cur = cur.AddDate(0, 0, -1)
			} else {
				break
			}
		}
	} else {
		// Today is not ticked yet: count backwards from yesterday
		cur := asOfDate.AddDate(0, 0, -1)
		for {
			dStr := cur.Format("2006-01-02")
			if logsByDate[dStr] {
				streak++
				cur = cur.AddDate(0, 0, -1)
			} else {
				break
			}
		}
	}

	// 2. Hit Rate Calculation
	totalDays := 1
	if !asOfDate.Before(createdDate) {
		totalDays = int(asOfDate.Sub(createdDate).Hours()/24) + 1
	}
	if totalDays < 1 {
		totalDays = 1
	}

	doneCount := 0
	checkDate := createdDate
	for !checkDate.After(asOfDate) {
		dStr := checkDate.Format("2006-01-02")
		if logsByDate[dStr] {
			doneCount++
		}
		checkDate = checkDate.AddDate(0, 0, 1)
	}

	rate := (float64(doneCount) / float64(totalDays)) * 100.0
	// Round to 1 decimal place
	hitRate = float64(int(rate*10+0.5)) / 10.0

	return streak, hitRate
}
