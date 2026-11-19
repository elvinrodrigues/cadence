package models

import (
	"testing"
	"time"
)

func TestHabitValidation(t *testing.T) {
	h := Habit{Name: "  Read 10 pages  "}
	if err := h.Validate(); err != nil {
		t.Fatalf("expected valid habit to pass, got: %v", err)
	}
	if h.Name != "Read 10 pages" {
		t.Errorf("expected trimmed name, got %q", h.Name)
	}

	hEmpty := Habit{Name: "   "}
	if err := hEmpty.Validate(); err == nil {
		t.Fatalf("expected error for empty habit name")
	}
}

func TestCalculateStreakAndHitRate(t *testing.T) {
	// Reference date: Thursday, 2026-11-19
	asOfDateStr := "2026-11-19"
	asOfDate, _ := time.Parse("2006-01-02", asOfDateStr)

	// 1. New habit created today (totalDays = 1)
	// Not done yet
	createdAtToday := asOfDate
	streak, hitRate := CalculateStreakAndHitRate(createdAtToday, asOfDateStr, map[string]bool{})
	if streak != 0 {
		t.Errorf("expected streak 0 for new unticked habit, got %d", streak)
	}
	if hitRate != 0.0 {
		t.Errorf("expected hitRate 0.0, got %f", hitRate)
	}

	// Done today
	streak, hitRate = CalculateStreakAndHitRate(createdAtToday, asOfDateStr, map[string]bool{
		"2026-11-19": true,
	})
	if streak != 1 {
		t.Errorf("expected streak 1 for new ticked habit, got %d", streak)
	}
	if hitRate != 100.0 {
		t.Errorf("expected hitRate 100.0, got %f", hitRate)
	}

	// 2. Today-Pending Streak:
	// Habit created 4 days ago (2026-11-15): 5 days total (15, 16, 17, 18, 19)
	// Done on 16, 17, 18 (yesterday). Today (19) NOT ticked yet!
	createdAtOld := asOfDate.AddDate(0, 0, -4)
	logsPending := map[string]bool{
		"2026-11-16": true,
		"2026-11-17": true,
		"2026-11-18": true,
	}
	streak, hitRate = CalculateStreakAndHitRate(createdAtOld, asOfDateStr, logsPending)
	// If today isn't ticked yet, count streak from yesterday -> streak = 3!
	if streak != 3 {
		t.Errorf("expected streak 3 for today-pending habit, got %d", streak)
	}
	// Hit rate: 3 done out of 5 days = 60.0%
	if hitRate != 60.0 {
		t.Errorf("expected hit rate 60.0%%, got %f", hitRate)
	}

	// 3. Gap in streak:
	// Done on Mon (16), Tue (17), missed Wed (18), done Thu (19)
	logsWithGap := map[string]bool{
		"2026-11-16": true,
		"2026-11-17": true,
		"2026-11-18": false,
		"2026-11-19": true,
	}
	streak, hitRate = CalculateStreakAndHitRate(createdAtOld, asOfDateStr, logsWithGap)
	// Today (19) is done, yesterday (18) is missed -> streak resets to 1!
	if streak != 1 {
		t.Errorf("expected streak 1 after gap, got %d", streak)
	}
	// Hit rate: 3 done out of 5 days = 60.0%
	if hitRate != 60.0 {
		t.Errorf("expected hit rate 60.0%%, got %f", hitRate)
	}

	// 4. Broken streak when yesterday was also missed and today is unticked:
	logsBroken := map[string]bool{
		"2026-11-16": true,
		"2026-11-17": true,
		"2026-11-18": false,
		"2026-11-19": false,
	}
	streak, _ = CalculateStreakAndHitRate(createdAtOld, asOfDateStr, logsBroken)
	if streak != 0 {
		t.Errorf("expected streak 0 when yesterday was missed and today is unticked, got %d", streak)
	}

	// 5. Habit created at 02:00 IST (which is previous calendar day 20:30 UTC):
	// Created: 2026-11-20 02:00:00 IST == 2026-11-19 20:30:00 UTC
	// Evaluated asOfDateStr: "2026-11-20"
	// Denominator must be 1 day (not 2 days from naive UTC format).
	createdEarlyIST := time.Date(2026, 11, 19, 20, 30, 0, 0, time.UTC)
	logsEarly := map[string]bool{
		"2026-11-20": true,
	}
	streakEarly, hitRateEarly := CalculateStreakAndHitRate(createdEarlyIST, "2026-11-20", logsEarly)
	if streakEarly != 1 {
		t.Errorf("expected streak 1 for habit created at 02:00 IST, got %d", streakEarly)
	}
	if hitRateEarly != 100.0 {
		t.Errorf("expected hit rate 100.0%% for habit created at 02:00 IST evaluated on same day, got %f", hitRateEarly)
	}
}
