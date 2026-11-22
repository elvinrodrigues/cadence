package workload

import (
	"sort"
	"strings"
	"time"

	"cadence/internal/models"
)

type DayWorkload struct {
	Date                string         `json:"date"` // YYYY-MM-DD
	FocusHours          float64        `json:"focus_hours"`
	TotalScheduledHours float64        `json:"total_scheduled_hours"`
	AwakeHours          float64        `json:"awake_hours"`
	BufferHours         float64        `json:"buffer_hours"`
	BufferPercentage    float64        `json:"buffer_percentage"`
	HasFocusWarning     bool           `json:"has_focus_warning"`  // >6h focused work
	HasBufferWarning    bool           `json:"has_buffer_warning"` // <20% buffer
	OverlappingBlockIDs []int64        `json:"overlapping_block_ids,omitempty"`
	Blocks              []models.Block `json:"blocks"`
}

type TimeInterval struct {
	Start time.Time
	End   time.Time
}

// MergeIntervals sorts and merges overlapping or adjacent time intervals.
func MergeIntervals(intervals []TimeInterval) []TimeInterval {
	if len(intervals) <= 1 {
		return intervals
	}

	sort.Slice(intervals, func(i, j int) bool {
		return intervals[i].Start.Before(intervals[j].Start)
	})

	merged := []TimeInterval{intervals[0]}
	for _, current := range intervals[1:] {
		lastIdx := len(merged) - 1
		if !current.Start.After(merged[lastIdx].End) {
			// Overlap or touch: extend end time if current is later
			if current.End.After(merged[lastIdx].End) {
				merged[lastIdx].End = current.End
			}
		} else {
			merged = append(merged, current)
		}
	}

	return merged
}

// CalculateAwakeHours computes awake window from wake and bedtime strings (e.g. "07:00" and "23:00").
// If target_bedtime is after midnight (bedtime <= wake in clock terms), it adds 24h to bedtime.
func CalculateAwakeHours(wakeStr, bedtimeStr string) float64 {
	wakeStr = strings.TrimSpace(wakeStr)
	bedtimeStr = strings.TrimSpace(bedtimeStr)
	if len(wakeStr) > 5 {
		wakeStr = wakeStr[:5]
	}
	if len(bedtimeStr) > 5 {
		bedtimeStr = bedtimeStr[:5]
	}

	wakeT, err1 := time.Parse("15:04", wakeStr)
	bedT, err2 := time.Parse("15:04", bedtimeStr)
	if err1 != nil || err2 != nil {
		return 16.0 // Default fallback: 16 hours
	}

	wakeMins := wakeT.Hour()*60 + wakeT.Minute()
	bedMins := bedT.Hour()*60 + bedT.Minute()

	// If bedtime <= wake in clock terms, bedtime is after midnight (add 24h)
	if bedMins <= wakeMins {
		bedMins += 24 * 60
	}

	diffMins := bedMins - wakeMins
	return float64(diffMins) / 60.0
}

// CalculateDayWorkload calculates focus hours (blocks in focus-type categories, merging overlaps),
// total scheduled hours, buffer percentage against awake hours, and identifies overlapping block IDs.
func CalculateDayWorkload(dateStr string, blocks []models.Block, awakeHours float64) DayWorkload {
	if awakeHours <= 0 {
		awakeHours = 16.0
	}

	var focusIntervals []TimeInterval
	var allIntervals []TimeInterval
	overlappingIDsMap := make(map[int64]bool)

	// Detect overlaps between blocks
	for i := 0; i < len(blocks); i++ {
		b1 := blocks[i]
		if b1.Status == models.StatusSkipped {
			continue // Skipped blocks do not occupy time
		}

		// Check overlap with any other active block
		for j := i + 1; j < len(blocks); j++ {
			b2 := blocks[j]
			if b2.Status == models.StatusSkipped {
				continue
			}

			// Two blocks overlap if: max(start1, start2) < min(end1, end2)
			if b1.StartAt.Before(b2.EndAt) && b2.StartAt.Before(b1.EndAt) {
				overlappingIDsMap[b1.ID] = true
				overlappingIDsMap[b2.ID] = true
			}
		}

		allIntervals = append(allIntervals, TimeInterval{Start: b1.StartAt, End: b1.EndAt})

		if countsAsFocus(b1) {
			focusIntervals = append(focusIntervals, TimeInterval{Start: b1.StartAt, End: b1.EndAt})
		}
	}

	// Merge overlapping intervals to prevent double-counting time
	mergedFocus := MergeIntervals(focusIntervals)
	mergedAll := MergeIntervals(allIntervals)

	var focusMinutes float64
	for _, iv := range mergedFocus {
		focusMinutes += iv.End.Sub(iv.Start).Minutes()
	}

	var totalScheduledMinutes float64
	for _, iv := range mergedAll {
		totalScheduledMinutes += iv.End.Sub(iv.Start).Minutes()
	}

	focusHours := focusMinutes / 60.0
	totalScheduledHours := totalScheduledMinutes / 60.0

	bufferHours := awakeHours - totalScheduledHours
	if bufferHours < 0 {
		bufferHours = 0
	}
	bufferPercentage := (bufferHours / awakeHours) * 100.0

	var overlappingIDs []int64
	for id := range overlappingIDsMap {
		overlappingIDs = append(overlappingIDs, id)
	}
	sort.Slice(overlappingIDs, func(i, j int) bool { return overlappingIDs[i] < overlappingIDs[j] })

	// Add warning to blocks that overlap
	for idx := range blocks {
		if overlappingIDsMap[blocks[idx].ID] {
			blocks[idx].Warnings = append(blocks[idx].Warnings, "Overlaps with another block")
		}
	}

	return DayWorkload{
		Date:                dateStr,
		FocusHours:          round1(focusHours),
		TotalScheduledHours: round1(totalScheduledHours),
		AwakeHours:          round1(awakeHours),
		BufferHours:         round1(bufferHours),
		BufferPercentage:    round1(bufferPercentage),
		HasFocusWarning:     focusHours > 6.0,
		HasBufferWarning:    bufferPercentage < 20.0,
		OverlappingBlockIDs: overlappingIDs,
		Blocks:              blocks,
	}
}

// countsAsFocus reports whether a block's time is focused work: its category is of type focus.
// Uncategorized blocks ("General") count as focus, matching how they are planned.
func countsAsFocus(b models.Block) bool {
	if b.CategoryType == nil {
		return b.CategoryID == nil
	}
	return *b.CategoryType == models.CategoryFocus
}

func round1(val float64) float64 {
	return float64(int(val*10+0.5)) / 10.0
}
