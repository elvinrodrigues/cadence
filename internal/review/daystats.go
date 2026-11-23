// Package review turns a week of raw data into per-day numbers for the Review page and the
// weekly AI review export. Pure functions: the repository loads the data, this computes.
package review

import (
	"math"
	"sort"
	"strings"
	"time"

	"cadence/internal/models"
	"cadence/internal/timezone"
)

// Block is the part of a block the day stats need.
type Block struct {
	StartAt      time.Time
	EndAt        time.Time
	Status       string
	Kind         string
	CategoryType string
	MoveCount    int
}

// Sleep is one night's log; its wake time sets when that day's awake window starts.
type Sleep struct {
	SleepAt time.Time
	WakeAt  time.Time
}

// MinUntrackedGap matches the Today page: gaps shorter than this are not counted as untracked.
const MinUntrackedGap = 15

// DayStats builds Monday..Sunday stats. monday is YYYY-MM-DD (IST); sleeps and ratings are keyed
// by IST date; settings supply target_wake/target_bedtime.
func DayStats(monday string, now time.Time, blocks []Block, sleeps map[string]Sleep, ratings map[string]int, settings map[string]string) ([]models.DayStats, error) {
	start, err := time.ParseInLocation("2006-01-02", monday, timezone.KolkataLocation)
	if err != nil {
		return nil, err
	}
	today := timezone.FormatInKolkata(now, "2006-01-02")
	out := make([]models.DayStats, 7)
	byDate := map[string][]Block{}
	for _, b := range blocks {
		d := timezone.FormatInKolkata(b.StartAt, "2006-01-02")
		byDate[d] = append(byDate[d], b)
	}

	for i := 0; i < 7; i++ {
		day := start.AddDate(0, 0, i)
		date := day.Format("2006-01-02")
		ds := models.DayStats{Date: date}
		var credit float64
		for _, b := range byDate[date] {
			mins := int(math.Round(b.EndAt.Sub(b.StartAt).Minutes()))
			ds.Moves += b.MoveCount
			if b.Kind == models.KindLogged {
				ds.LoggedMin += mins
				if b.CategoryType == "focus" {
					ds.FocusMin += mins
				}
				continue
			}
			ds.PlannedMin += mins
			switch {
			case b.Status == models.StatusDone:
				ds.Done++
				ds.DoneMin += mins
				credit++
				if b.CategoryType == "focus" {
					ds.FocusMin += mins
				}
			case b.Status == models.StatusPartial:
				ds.Partial++
				ds.DoneMin += mins / 2
				credit += 0.5
				if b.CategoryType == "focus" {
					ds.FocusMin += mins / 2
				}
			case b.Status == models.StatusSkipped:
				ds.Skipped++
				ds.SkippedMin += mins
			case b.Status == models.StatusPlanned && !b.EndAt.After(now):
				ds.Unresolved++
			}
		}
		if resolved := ds.Done + ds.Partial + ds.Skipped + ds.Unresolved; resolved > 0 {
			pct := int(math.Round(credit / float64(resolved) * 100))
			ds.CompletionPct = &pct
		}
		if r, ok := ratings[date]; ok {
			r := r
			ds.Rating = &r
		}

		wake := hhmm(settings["target_wake"], 6*60+30)
		if s, ok := sleeps[date]; ok {
			h := math.Round(s.WakeAt.Sub(s.SleepAt).Hours()*10) / 10
			ds.SleepHours = &h
			w := timezone.FormatInKolkata(s.WakeAt, "15:04")
			ds.WakeAt = &w
			wake = hhmm(w, wake)
		}
		if date <= today {
			bed := hhmm(settings["target_bedtime"], 23*60+30)
			if bed <= wake {
				bed += 1440
			}
			end := bed
			if date == today {
				nowMin := int(now.Sub(day).Minutes())
				if nowMin < end {
					end = nowMin
				}
			}
			u := untracked(day, byDate[date], wake, end)
			ds.UntrackedMin = &u
		}
		out[i] = ds
	}
	return out, nil
}

// untracked sums the gaps of at least MinUntrackedGap minutes in [from, to) (minutes into the
// day) that no block covers. Skipped blocks don't cover time; unresolved planned blocks do
// (they already show as debt).
func untracked(day time.Time, blocks []Block, from, to int) int {
	if to <= from {
		return 0
	}
	type span struct{ s, e int }
	var spans []span
	for _, b := range blocks {
		if b.Status == models.StatusSkipped {
			continue
		}
		s := int(b.StartAt.Sub(day).Minutes())
		e := int(b.EndAt.Sub(day).Minutes())
		if s < from {
			s = from
		}
		if e > to {
			e = to
		}
		if e > s {
			spans = append(spans, span{s, e})
		}
	}
	sort.Slice(spans, func(i, j int) bool { return spans[i].s < spans[j].s })
	total, cursor := 0, from
	for _, sp := range spans {
		if sp.s-cursor >= MinUntrackedGap {
			total += sp.s - cursor
		}
		if sp.e > cursor {
			cursor = sp.e
		}
	}
	if to-cursor >= MinUntrackedGap {
		total += to - cursor
	}
	return total
}

func hhmm(v string, fallback int) int {
	t, err := time.Parse("15:04", strings.TrimSpace(v))
	if err != nil {
		return fallback
	}
	return t.Hour()*60 + t.Minute()
}
