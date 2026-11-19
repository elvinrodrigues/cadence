package timezone

import (
	"fmt"
	"time"
)

var KolkataLocation *time.Location

func init() {
	loc, err := time.LoadLocation("Asia/Kolkata")
	if err != nil {
		// Fallback to fixed zone UTC+5:30 if system tzdata is missing
		KolkataLocation = time.FixedZone("IST", 5*3600+30*60)
	} else {
		KolkataLocation = loc
	}
}

// DayBoundsKolkata takes a date string formatted as "YYYY-MM-DD" representing a calendar day
// in Asia/Kolkata, and returns the start and end of that day in UTC.
func DayBoundsKolkata(dateStr string) (time.Time, time.Time, error) {
	t, err := time.ParseInLocation("2006-01-02", dateStr, KolkataLocation)
	if err != nil {
		return time.Time{}, time.Time{}, fmt.Errorf("invalid date format, expected YYYY-MM-DD: %w", err)
	}

	startUTC := t.UTC()
	endUTC := t.AddDate(0, 0, 1).UTC()

	return startUTC, endUTC, nil
}

// FormatInKolkata formats a UTC timestamp in Asia/Kolkata timezone.
func FormatInKolkata(t time.Time, layout string) string {
	return t.In(KolkataLocation).Format(layout)
}
