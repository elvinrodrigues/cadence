package models

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	StatusPlanned = "planned"
	StatusDone    = "done"
	StatusPartial = "partial"
	StatusSkipped = "skipped"
	StatusMoved   = "moved"

	SkipReasonTired             = "tired"
	SkipReasonDistracted        = "distracted"
	SkipReasonOverran           = "overran"
	SkipReasonPrioritiesChanged = "priorities_changed"
	SkipReasonOther             = "other"

	MinBlockDuration = 45 * time.Minute
	MaxBlockDuration = 120 * time.Minute

	MaxMoveAttempts = 2

	// KindPlanned is time reserved in advance; KindLogged is time already spent, recorded afterwards.
	KindPlanned = "planned"
	KindLogged  = "logged"

	// LoggedFutureTolerance allows a logged block to end slightly after "now" (client clock drift).
	LoggedFutureTolerance = 2 * time.Minute
)

var (
	ErrMaxMovesExceeded            = errors.New("block has reached maximum moves (2); drop or shrink instead")
	ErrInvalidStatus               = errors.New("invalid block status")
	ErrInvalidSkip                 = errors.New("invalid skip reason")
	ErrTimeChangeRequiresMove      = errors.New("start_at and end_at cannot be changed here; use the move endpoint")
	ErrLoggedBlock                 = errors.New("logged blocks are records of past time; edit or delete them instead")
	ErrLoggedInFuture              = errors.New("logged time cannot end in the future")
	ErrInvalidKind                 = errors.New("kind must be planned or logged")
	ErrNotStarted                  = errors.New("block has not been started")
	ErrBlockRunning                = errors.New("stop the block before moving it")
	ErrAnotherRunning              = errors.New("another block is already running; stop it first")
	ErrInvalidActualTimes          = errors.New("actual end must be after actual start, and neither can be in the future")
	ErrCannotDeleteNearOrPastBlock = errors.New("blocks starting within 24 hours or in the past cannot be deleted; mark them skipped with a skip reason instead")
)

var ValidStatuses = map[string]bool{
	StatusPlanned: true,
	StatusDone:    true,
	StatusPartial: true,
	StatusSkipped: true,
	StatusMoved:   true,
}

var ValidSkipReasons = map[string]bool{
	SkipReasonTired:             true,
	SkipReasonDistracted:        true,
	SkipReasonOverran:           true,
	SkipReasonPrioritiesChanged: true,
	SkipReasonOther:             true,
}

type Block struct {
	ID              int64      `json:"id"`
	Title           string     `json:"title"`
	CategoryID      *int64     `json:"category_id"`
	CategoryName    *string    `json:"category_name,omitempty"`
	CategoryColor   *string    `json:"category_color,omitempty"`
	StartAt         time.Time  `json:"start_at"`
	EndAt           time.Time  `json:"end_at"`
	Status          string     `json:"status"`
	Kind            string     `json:"kind"`
	CategoryType    *string    `json:"category_type,omitempty"`
	CategoryPrivate *bool      `json:"category_private,omitempty"`
	TaskID          *int64     `json:"task_id"`
	TaskTitle       *string    `json:"task_title,omitempty"`
	ActualStartAt   *time.Time `json:"actual_start_at"`
	ActualEndAt     *time.Time `json:"actual_end_at"`
	SkipReason      *string    `json:"skip_reason"`
	SkipNote        string     `json:"skip_note"`
	MoveCount       int        `json:"move_count"`
	Note            string     `json:"note"`
	TemplateID      *int64     `json:"template_id"`
	TemplateDate    *string    `json:"template_date,omitempty"`
	CreatedAt       time.Time  `json:"created_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
	Warnings        []string   `json:"warnings,omitempty"`
}

// Duration returns the total duration of the block.
func (b *Block) Duration() time.Duration {
	return b.EndAt.Sub(b.StartAt)
}

// CheckDurationWarnings calculates soft warnings for durations under 45m or over 120m.
func (b *Block) CheckDurationWarnings() []string {
	var warnings []string
	d := b.Duration()

	if d < MinBlockDuration {
		warnings = append(warnings, fmt.Sprintf("Duration is under 45 minutes (%d min)", int(d.Minutes())))
	} else if d > MaxBlockDuration {
		warnings = append(warnings, fmt.Sprintf("Duration exceeds 120 minutes (%d min); consider splitting into smaller blocks", int(d.Minutes())))
	}

	return warnings
}

// Validate checks standard field integrity.
func (b *Block) Validate() error {
	b.Title = strings.TrimSpace(b.Title)
	if b.Title == "" {
		return errors.New("title cannot be empty")
	}

	if b.StartAt.IsZero() || b.EndAt.IsZero() {
		return errors.New("start_at and end_at are required")
	}

	if !b.EndAt.After(b.StartAt) {
		return errors.New("end_at must be strictly after start_at")
	}

	if b.Kind == "" {
		b.Kind = KindPlanned
	}
	if b.Kind != KindPlanned && b.Kind != KindLogged {
		return ErrInvalidKind
	}
	if b.Kind == KindLogged {
		// A logged block records what happened, so it is always done.
		b.Status = StatusDone
	}

	if b.Status == "" {
		b.Status = StatusPlanned
	}

	if !ValidStatuses[b.Status] {
		return fmt.Errorf("%w: %s", ErrInvalidStatus, b.Status)
	}

	if b.Status == StatusSkipped {
		if b.SkipReason == nil || strings.TrimSpace(*b.SkipReason) == "" {
			return errors.New("skip_reason is required when block status is skipped")
		}
		reason := strings.TrimSpace(*b.SkipReason)
		if !ValidSkipReasons[reason] {
			return fmt.Errorf("%w: %s", ErrInvalidSkip, reason)
		}
		b.SkipReason = &reason
	} else {
		// Non-skipped blocks clear any residual skip_reason
		b.SkipReason = nil
	}

	b.Warnings = b.CheckDurationWarnings()
	return nil
}

// CheckLoggedTiming rejects logged blocks that end in the future.
func (b *Block) CheckLoggedTiming(now time.Time) error {
	if b.Kind == KindLogged && b.EndAt.After(now.Add(LoggedFutureTolerance)) {
		return ErrLoggedInFuture
	}
	return nil
}

// CanMove returns whether this block can still be moved (under 2 moves).
func (b *Block) CanMove() bool {
	return b.MoveCount < MaxMoveAttempts
}

// AttemptMove applies a move to a new time window, checking the move limit.
func (b *Block) AttemptMove(newStart, newEnd time.Time) error {
	if !b.CanMove() {
		return ErrMaxMovesExceeded
	}

	if !newEnd.After(newStart) {
		return errors.New("end_at must be strictly after start_at")
	}

	b.StartAt = newStart
	b.EndAt = newEnd
	b.MoveCount++
	b.Status = StatusPlanned // Remains planned in new slot
	b.SkipReason = nil
	b.Warnings = b.CheckDurationWarnings()

	return nil
}
