package models

import (
	"testing"
	"time"
)

func TestSundayAndWeekdayConversions(t *testing.T) {
	// Specific test for Sunday (Go time.Sunday = 0, Cadence Sunday = 7)
	if cadenceSun := TimeWeekdayToCadenceDay(time.Sunday); cadenceSun != 7 {
		t.Fatalf("expected time.Sunday to convert to Cadence 7, got %d", cadenceSun)
	}

	backToSunday, err := CadenceDayToTimeWeekday(7)
	if err != nil {
		t.Fatalf("unexpected error converting Cadence 7: %v", err)
	}
	if backToSunday != time.Sunday {
		t.Fatalf("expected Cadence 7 to convert to time.Sunday, got %v", backToSunday)
	}

	// Test all other days 1..6
	expectedMapping := []struct {
		goDay      time.Weekday
		cadenceDay int
	}{
		{time.Monday, 1},
		{time.Tuesday, 2},
		{time.Wednesday, 3},
		{time.Thursday, 4},
		{time.Friday, 5},
		{time.Saturday, 6},
		{time.Sunday, 7},
	}

	for _, tc := range expectedMapping {
		cDay := TimeWeekdayToCadenceDay(tc.goDay)
		if cDay != tc.cadenceDay {
			t.Errorf("TimeWeekdayToCadenceDay(%v) = %d, want %d", tc.goDay, cDay, tc.cadenceDay)
		}

		gDay, err := CadenceDayToTimeWeekday(tc.cadenceDay)
		if err != nil {
			t.Errorf("CadenceDayToTimeWeekday(%d) error = %v", tc.cadenceDay, err)
		}
		if gDay != tc.goDay {
			t.Errorf("CadenceDayToTimeWeekday(%d) = %v, want %v", tc.cadenceDay, gDay, tc.goDay)
		}
	}

	// Invalid weekdays
	if _, err := CadenceDayToTimeWeekday(0); err == nil {
		t.Errorf("expected error for cadence day 0")
	}
	if _, err := CadenceDayToTimeWeekday(8); err == nil {
		t.Errorf("expected error for cadence day 8")
	}
}

func TestTemplateValidation(t *testing.T) {
	valid := Template{
		Title:     "Daily Standup",
		Weekdays:  []int{1, 2, 3, 4, 5},
		StartTime: "09:30",
		EndTime:   "10:00",
		Active:    true,
	}
	if err := valid.Validate(); err != nil {
		t.Errorf("expected valid template to pass, got: %v", err)
	}

	// Empty title
	invalidTitle := valid
	invalidTitle.Title = "   "
	if err := invalidTitle.Validate(); err == nil {
		t.Errorf("expected error for empty title")
	}

	// Empty weekdays
	invalidDays := valid
	invalidDays.Weekdays = []int{}
	if err := invalidDays.Validate(); err == nil {
		t.Errorf("expected error for empty weekdays")
	}

	// Duplicate weekdays
	dupDays := valid
	dupDays.Weekdays = []int{1, 2, 2}
	if err := dupDays.Validate(); err == nil {
		t.Errorf("expected error for duplicate weekday")
	}

	// End time equal to start time
	invalidTime := valid
	invalidTime.StartTime = "11:00"
	invalidTime.EndTime = "11:00"
	if err := invalidTime.Validate(); err == nil {
		t.Errorf("expected error when end_time == start_time")
	}

	// Midnight crossing template (23:00 to 00:30) is valid
	validMidnight := valid
	validMidnight.StartTime = "23:00"
	validMidnight.EndTime = "00:30"
	if err := validMidnight.Validate(); err != nil {
		t.Errorf("expected midnight-crossing template to be valid, got: %v", err)
	}
}
