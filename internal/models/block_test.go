package models

import (
	"testing"
	"time"
)

func TestDurationWarnings(t *testing.T) {
	now := time.Now().UTC()

	// 30 min block -> under 45m warning
	bShort := Block{
		Title:   "Short read",
		StartAt: now,
		EndAt:   now.Add(30 * time.Minute),
		Status:  StatusPlanned,
	}
	warnings := bShort.CheckDurationWarnings()
	if len(warnings) == 0 {
		t.Errorf("expected warning for <45m block, got none")
	}

	// 60 min block -> no warning
	bNormal := Block{
		Title:   "Normal block",
		StartAt: now,
		EndAt:   now.Add(60 * time.Minute),
		Status:  StatusPlanned,
	}
	if w := bNormal.CheckDurationWarnings(); len(w) != 0 {
		t.Errorf("expected no warning for 60m block, got %v", w)
	}

	// 150 min block -> over 120m warning
	bLong := Block{
		Title:   "Long study",
		StartAt: now,
		EndAt:   now.Add(150 * time.Minute),
		Status:  StatusPlanned,
	}
	wLong := bLong.CheckDurationWarnings()
	if len(wLong) == 0 {
		t.Errorf("expected warning for >120m block, got none")
	}
}

func TestOmissionReasonValidation(t *testing.T) {
	now := time.Now().UTC()
	b := Block{
		Title:   "Review PRs",
		StartAt: now,
		EndAt:   now.Add(60 * time.Minute),
		Status:  StatusSkipped,
	}

	// Skipped without reason should fail validation
	if err := b.Validate(); err == nil {
		t.Fatalf("expected error when skip_reason is missing for skipped block")
	}

	// Invalid reason should fail
	badReason := "unsupported_reason"
	b.SkipReason = &badReason
	if err := b.Validate(); err == nil {
		t.Fatalf("expected error for invalid skip reason")
	}

	// Valid reason should pass
	goodReason := SkipReasonTired
	b.SkipReason = &goodReason
	if err := b.Validate(); err != nil {
		t.Fatalf("expected valid skip reason to pass, got: %v", err)
	}

	// Non-skipped status clears skip reason
	b.Status = StatusDone
	if err := b.Validate(); err != nil {
		t.Fatalf("expected status done to pass, got: %v", err)
	}
	if b.SkipReason != nil {
		t.Errorf("expected skip_reason to be cleared for status done")
	}
}

func TestBlockTitleValidation(t *testing.T) {
	now := time.Now().UTC()
	b := Block{
		Title:   "   ",
		StartAt: now,
		EndAt:   now.Add(60 * time.Minute),
		Status:  StatusPlanned,
	}
	if err := b.Validate(); err == nil {
		t.Fatalf("expected error for blank title")
	}
}
