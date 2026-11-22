package models

import (
	"errors"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	TaskOpen    = "open"
	TaskDone    = "done"
	TaskDropped = "dropped"

	TaskPriorityHigh   = 1
	TaskPriorityNormal = 2
	TaskPriorityLow    = 3

	// MaxFocusTasks is how many tasks can be pinned as a day's top priorities.
	MaxFocusTasks = 3
)

var (
	ErrTaskTop3Full     = errors.New("that day already has 3 top tasks; unpin one first")
	ErrTaskHasBlocks    = errors.New("task has blocks; mark it dropped instead of deleting it")
	ErrTaskNotFound     = errors.New("task not found")
	ErrInvalidTaskState = errors.New("status must be open, done or dropped")
	ErrCategoryNotFound = errors.New("category not found")
)

var ValidTaskStatuses = map[string]bool{TaskOpen: true, TaskDone: true, TaskDropped: true}

type Task struct {
	ID          int64      `json:"id"`
	Title       string     `json:"title"`
	Notes       string     `json:"notes"`
	CategoryID  *int64     `json:"category_id"`
	Status      string     `json:"status"`
	Priority    int        `json:"priority"`
	DueDate     *string    `json:"due_date"`     // YYYY-MM-DD (IST calendar date)
	EstimateMin *int       `json:"estimate_min"` // optional effort estimate
	FocusDate   *string    `json:"focus_date"`   // day this task is pinned to the top 3
	DoneAt      *time.Time `json:"done_at"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`

	// Read-only, joined or aggregated from blocks.
	CategoryName    *string    `json:"category_name,omitempty"`
	CategoryColor   *string    `json:"category_color,omitempty"`
	CategoryType    *string    `json:"category_type,omitempty"`
	CategoryPrivate *bool      `json:"category_private,omitempty"`
	BlockCount      int        `json:"block_count"`
	PlannedMinutes  int        `json:"planned_minutes"` // planned blocks not yet resolved
	DoneMinutes     int        `json:"done_minutes"`    // done, partial (half) and logged blocks
	NextBlockStart  *time.Time `json:"next_block_start,omitempty"`
}

// Validate normalises user-editable fields and checks them. Status and focus_date are changed
// through their own endpoints, so they are not validated here.
func (t *Task) Validate() error {
	t.Title = strings.TrimSpace(t.Title)
	t.Notes = strings.TrimSpace(t.Notes)
	if t.Title == "" {
		return errors.New("title cannot be empty")
	}
	if utf8.RuneCountInString(t.Title) > 255 {
		return errors.New("title must be at most 255 characters")
	}
	if utf8.RuneCountInString(t.Notes) > 5000 {
		return errors.New("notes must be at most 5000 characters")
	}
	if t.Priority == 0 {
		t.Priority = TaskPriorityNormal
	}
	if t.Priority < TaskPriorityHigh || t.Priority > TaskPriorityLow {
		return errors.New("priority must be 1 (high), 2 (normal) or 3 (low)")
	}
	if t.EstimateMin != nil && (*t.EstimateMin < 5 || *t.EstimateMin > 1440) {
		return errors.New("estimate must be between 5 and 1440 minutes")
	}
	if t.DueDate != nil {
		d := strings.TrimSpace(*t.DueDate)
		if d == "" {
			t.DueDate = nil
		} else if _, err := time.Parse("2006-01-02", d); err != nil {
			return errors.New("due_date must be YYYY-MM-DD")
		} else {
			t.DueDate = &d
		}
	}
	return nil
}

// ValidDate reports whether s is a YYYY-MM-DD calendar date.
func ValidDate(s string) bool {
	_, err := time.Parse("2006-01-02", s)
	return err == nil
}
