package models

import (
	"testing"
)

func TestDailyReviewValidation(t *testing.T) {
	todayIST := "2026-11-20"

	// 1. Closing today
	todayReview := DailyReview{
		Date:   "2026-11-20",
		Rating: 4,
		Wins:   "Solved 3 DP problems, hit workout",
		Misses: "Stayed up 30m past bedtime",
	}
	if err := todayReview.Validate(todayIST); err != nil {
		t.Fatalf("expected closing today to be valid, got: %v", err)
	}

	// 2. Closing past date within 7 days (e.g. 5 days ago: 2026-11-15)
	pastReview := DailyReview{
		Date:   "2026-11-15",
		Rating: 3,
	}
	if err := pastReview.Validate(todayIST); err != nil {
		t.Fatalf("expected closing past date within 7 days to be valid, got: %v", err)
	}

	// 3. Reject future dates (e.g. tomorrow: 2026-11-21)
	futureReview := DailyReview{
		Date:   "2026-11-21",
		Rating: 5,
	}
	if err := futureReview.Validate(todayIST); err == nil {
		t.Fatalf("expected future date to be rejected")
	}

	// 4. Reject dates older than 7 days (e.g. 8 days ago: 2026-11-12)
	oldReview := DailyReview{
		Date:   "2026-11-12",
		Rating: 4,
	}
	if err := oldReview.Validate(todayIST); err == nil {
		t.Fatalf("expected date older than 7 days to be rejected")
	}

	// 5. Rating validation (1 to 5)
	invalidRatingLow := todayReview
	invalidRatingLow.Rating = 0
	if err := invalidRatingLow.Validate(todayIST); err == nil {
		t.Fatalf("expected rating 0 to be rejected")
	}
	invalidRatingHigh := todayReview
	invalidRatingHigh.Rating = 6
	if err := invalidRatingHigh.Validate(todayIST); err == nil {
		t.Fatalf("expected rating 6 to be rejected")
	}
}
