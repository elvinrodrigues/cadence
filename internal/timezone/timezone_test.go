package timezone

import (
	"testing"
	"time"
)

func TestDayBoundsKolkata(t *testing.T) {
	dateStr := "2026-11-19"
	startUTC, endUTC, err := DayBoundsKolkata(dateStr)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	// 2026-11-19 00:00:00 IST is 2026-11-18 18:30:00 UTC
	expectedStart := time.Date(2026, 11, 18, 18, 30, 0, 0, time.UTC)
	// 2026-11-20 00:00:00 IST is 2026-11-19 18:30:00 UTC
	expectedEnd := time.Date(2026, 11, 19, 18, 30, 0, 0, time.UTC)

	if !startUTC.Equal(expectedStart) {
		t.Errorf("startUTC mismatch: got %v, want %v", startUTC, expectedStart)
	}
	if !endUTC.Equal(expectedEnd) {
		t.Errorf("endUTC mismatch: got %v, want %v", endUTC, expectedEnd)
	}

	// Verify duration is exactly 24 hours
	if diff := endUTC.Sub(startUTC); diff != 24*time.Hour {
		t.Errorf("expected 24h duration, got %v", diff)
	}
}

func TestDayBoundsKolkataInvalid(t *testing.T) {
	_, _, err := DayBoundsKolkata("invalid-date")
	if err == nil {
		t.Fatalf("expected error for invalid date format")
	}
}
