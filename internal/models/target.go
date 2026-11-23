package models

import (
	"errors"
	"strings"
	"time"
)

// TargetProgress is one category's weekly target and how far along it is.
type TargetProgress struct {
	CategoryID   int64  `json:"category_id"`
	Name         string `json:"name"`
	Color        string `json:"color"`
	Private      bool   `json:"private"`
	TargetMin    int    `json:"target_min"`
	DoneMin      int    `json:"done_min"`    // done planned time (partial = half) + logged time
	PlannedMin   int    `json:"planned_min"` // still planned (not yet resolved) this week
	RemainingMin int    `json:"remaining_min"`
	ExpectedMin  int    `json:"expected_min"` // where you'd be on an even pace by now
	BehindPace   bool   `json:"behind_pace"`
}

// WeekTargets is the target progress for one Mon–Sun week.
type WeekTargets struct {
	WeekStart string           `json:"week_start"`
	WeekEnd   string           `json:"week_end"`
	DaysLeft  int              `json:"days_left"` // including today; 0 for past weeks
	Targets   []TargetProgress `json:"targets"`
}

// Pace fills the derived fields from target, done and how much of the week has passed (0..1).
func (t *TargetProgress) Pace(elapsed float64) {
	if elapsed < 0 {
		elapsed = 0
	}
	if elapsed > 1 {
		elapsed = 1
	}
	t.RemainingMin = t.TargetMin - t.DoneMin
	if t.RemainingMin < 0 {
		t.RemainingMin = 0
	}
	t.ExpectedMin = int(float64(t.TargetMin)*elapsed + 0.5)
	t.BehindPace = t.DoneMin < t.ExpectedMin && t.RemainingMin > 0
}

// Deadline is a date to count down to (an exam, a submission).
type Deadline struct {
	ID            int64     `json:"id"`
	Title         string    `json:"title"`
	Date          string    `json:"date"` // YYYY-MM-DD (IST)
	CategoryID    *int64    `json:"category_id"`
	CategoryName  *string   `json:"category_name,omitempty"`
	CategoryColor *string   `json:"category_color,omitempty"`
	CreatedAt     time.Time `json:"created_at"`
}

var ErrDeadlineNotFound = errors.New("deadline not found")

// Validate trims and checks a deadline.
func (d *Deadline) Validate() error {
	d.Title = strings.TrimSpace(d.Title)
	if d.Title == "" {
		return errors.New("title is required")
	}
	if len([]rune(d.Title)) > 120 {
		return errors.New("title must be at most 120 characters")
	}
	if !ValidDate(d.Date) {
		return errors.New("date must be YYYY-MM-DD")
	}
	return nil
}
