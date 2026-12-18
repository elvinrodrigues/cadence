package models

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

type Template struct {
	ID            int64     `json:"id"`
	Title         string    `json:"title"`
	CategoryID    *int64    `json:"category_id"`
	CategoryName  *string   `json:"category_name,omitempty"`
	CategoryColor *string   `json:"category_color,omitempty"`
	Weekdays      []int     `json:"weekdays"`   // 1=Mon, 2=Tue, ..., 7=Sun
	StartTime     string    `json:"start_time"` // "09:00"
	EndTime       string    `json:"end_time"`   // "10:30"
	Active        bool      `json:"active"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

// TimeWeekdayToCadenceDay converts Go's time.Weekday (Sunday=0 .. Saturday=6)
// to Cadence's 1=Monday .. 7=Sunday.
func TimeWeekdayToCadenceDay(w time.Weekday) int {
	if w == time.Sunday {
		return 7
	}
	return int(w)
}

// CadenceDayToTimeWeekday converts Cadence's 1=Monday .. 7=Sunday to Go's time.Weekday.
func CadenceDayToTimeWeekday(day int) (time.Weekday, error) {
	if day < 1 || day > 7 {
		return 0, fmt.Errorf("invalid cadence weekday %d: must be between 1 (Mon) and 7 (Sun)", day)
	}
	if day == 7 {
		return time.Sunday, nil
	}
	return time.Weekday(day), nil
}

// Validate checks template field integrity and time logic.
func (t *Template) Validate() error {
	t.Title = strings.TrimSpace(t.Title)
	if t.Title == "" {
		return errors.New("template title cannot be empty")
	}

	if len(t.Weekdays) == 0 {
		return errors.New("at least one weekday must be selected (1=Mon..7=Sun)")
	}

	seen := make(map[int]bool)
	for _, day := range t.Weekdays {
		if day < 1 || day > 7 {
			return fmt.Errorf("invalid weekday %d: must be 1 (Mon) to 7 (Sun)", day)
		}
		if seen[day] {
			return fmt.Errorf("duplicate weekday %d in template", day)
		}
		seen[day] = true
	}

	t.StartTime = strings.TrimSpace(t.StartTime)
	t.EndTime = strings.TrimSpace(t.EndTime)

	if t.StartTime == "" || t.EndTime == "" {
		return errors.New("start_time and end_time are required")
	}

	// Format validation (HH:MM)
	st, err := time.Parse("15:04", t.StartTime[:5])
	if err != nil {
		return fmt.Errorf("invalid start_time format (expected HH:MM): %w", err)
	}
	et, err := time.Parse("15:04", t.EndTime[:5])
	if err != nil {
		return fmt.Errorf("invalid end_time format (expected HH:MM): %w", err)
	}

	if st == et {
		return errors.New("start_time and end_time cannot be equal")
	}

	return nil
}
