package models

import (
	"testing"
	"time"
)

func TestSleepLogValidation(t *testing.T) {
	now := time.Now().UTC()

	// 1. Valid midnight-crossing sleep log:
	// Sleep: yesterday 23:30 IST (18:00 UTC)
	// Wake: today 07:00 IST (01:30 UTC)
	// Duration: 7.5 hours
	wakeAt := now.Add(-1 * time.Hour)
	sleepAt := wakeAt.Add(-7*time.Hour - 30*time.Minute)

	log := SleepLog{
		Date:    "2026-11-20", // Wake date
		SleepAt: sleepAt,
		WakeAt:  wakeAt,
		Quality: 4,
	}

	if err := log.Validate(now); err != nil {
		t.Fatalf("expected valid midnight-crossing sleep log to pass, got: %v", err)
	}

	log.ComputeMetrics(8.0) // Target 8h sleep
	if log.DurationHours != 7.5 {
		t.Errorf("expected 7.5h duration, got %f", log.DurationHours)
	}
	if log.TargetGapHours != -0.5 {
		t.Errorf("expected -0.5h target gap, got %f", log.TargetGapHours)
	}
	if log.IsUnderSixHours {
		t.Errorf("expected is_under_six_hours to be false for 7.5h")
	}

	// 2. Short sleep log (< 6h) correctly sets IsUnderSixHours
	shortLog := SleepLog{
		Date:    "2026-11-19",
		SleepAt: wakeAt.Add(-5 * time.Hour),
		WakeAt:  wakeAt,
		Quality: 2,
	}
	if err := shortLog.Validate(now); err != nil {
		t.Fatalf("expected 5h sleep log to pass, got: %v", err)
	}
	shortLog.ComputeMetrics(8.0)
	if !shortLog.IsUnderSixHours {
		t.Errorf("expected is_under_six_hours to be true for 5h")
	}

	// 3. Wake before sleep
	invalidOrder := log
	invalidOrder.WakeAt = sleepAt.Add(-1 * time.Hour)
	if err := invalidOrder.Validate(now); err == nil {
		t.Errorf("expected error when wake_at is before sleep_at")
	}

	// 4. Duration under 1 hour
	underOneHour := log
	underOneHour.WakeAt = sleepAt.Add(30 * time.Minute)
	if err := underOneHour.Validate(now); err == nil {
		t.Errorf("expected error for sleep under 1 hour")
	}

	// 5. Duration over 16 hours
	overSixteenHours := log
	overSixteenHours.WakeAt = sleepAt.Add(17 * time.Hour)
	if err := overSixteenHours.Validate(now); err == nil {
		t.Errorf("expected error for sleep over 16 hours")
	}

	// 6. Sleep in the future
	futureSleep := log
	futureSleep.SleepAt = now.Add(2 * time.Hour)
	futureSleep.WakeAt = now.Add(9 * time.Hour)
	if err := futureSleep.Validate(now); err == nil {
		t.Errorf("expected error when sleep is in the future")
	}

	// 7. Invalid quality
	invalidQuality := log
	invalidQuality.Quality = 0
	if err := invalidQuality.Validate(now); err == nil {
		t.Errorf("expected error for quality 0")
	}
	invalidQuality.Quality = 6
	if err := invalidQuality.Validate(now); err == nil {
		t.Errorf("expected error for quality 6")
	}
}
