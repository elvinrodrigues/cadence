package workload

import (
	"testing"
	"time"

	"cadence/internal/models"
)

func TestCalculateAwakeHours(t *testing.T) {
	// 07:00 to 23:00 -> 16 hours
	if h := CalculateAwakeHours("07:00", "23:00"); h != 16.0 {
		t.Errorf("expected 16.0h, got %f", h)
	}

	// 07:00 to 00:30 (bedtime after midnight) -> 17.5 hours
	if h := CalculateAwakeHours("07:00", "00:30"); h != 17.5 {
		t.Errorf("expected 17.5h for wake 07:00 and bedtime 00:30, got %f", h)
	}

	// 08:30 to 00:30 (next day midnight cross) -> 16 hours
	if h := CalculateAwakeHours("08:30", "00:30"); h != 16.0 {
		t.Errorf("expected 16.0h, got %f", h)
	}

	// 06:00 to 23:00 -> 17 hours
	if h := CalculateAwakeHours("06:00", "23:00"); h != 17.0 {
		t.Errorf("expected 17.0h, got %f", h)
	}
}

func TestMergeIntervals(t *testing.T) {
	t0 := time.Date(2026, 11, 19, 9, 0, 0, 0, time.UTC)

	// Intervals: [09:00 - 10:30] and [10:00 - 11:30] and [13:00 - 14:00]
	intervals := []TimeInterval{
		{Start: t0, End: t0.Add(90 * time.Minute)},                  // 09:00 - 10:30
		{Start: t0.Add(60 * time.Minute), End: t0.Add(150 * time.Minute)}, // 10:00 - 11:30
		{Start: t0.Add(240 * time.Minute), End: t0.Add(300 * time.Minute)}, // 13:00 - 14:00
	}

	merged := MergeIntervals(intervals)
	if len(merged) != 2 {
		t.Fatalf("expected 2 merged intervals, got %d", len(merged))
	}

	// First merged interval: 09:00 - 11:30 (150 minutes)
	diff1 := merged[0].End.Sub(merged[0].Start)
	if diff1 != 150*time.Minute {
		t.Errorf("expected 150m, got %v", diff1)
	}

	// Second interval: 13:00 - 14:00 (60 minutes)
	diff2 := merged[1].End.Sub(merged[1].Start)
	if diff2 != 60*time.Minute {
		t.Errorf("expected 60m, got %v", diff2)
	}
}

func TestCalculateDayWorkloadExclusionsAndWarnings(t *testing.T) {
	t0 := time.Date(2026, 11, 19, 9, 0, 0, 0, time.UTC)
	studyCat := "DSA"
	focusType := models.CategoryFocus
	projCat := "Projects"
	restCat := "Rest"
	persCat := "Family"
	restType := models.CategoryRest
	socialType := models.CategorySocial

	// 4 hours of Study (09:00 - 13:00)
	b1 := models.Block{
		ID:           1,
		Title:        "DSA Graph Algorithms",
		CategoryName: &studyCat,
		CategoryType: &focusType,
		StartAt:      t0,
		EndAt:        t0.Add(4 * time.Hour),
		Status:       models.StatusPlanned,
	}

	// 3 hours of Projects overlapping 1 hour with Study (12:00 - 15:00)
	// Focus time without merge would be 4 + 3 = 7.
	// Focus time WITH merge is 09:00 - 15:00 = 6 hours!
	b2 := models.Block{
		ID:           2,
		Title:        "Compiler Frontend",
		CategoryName: &projCat,
		CategoryType: &focusType,
		StartAt:      t0.Add(3 * time.Hour), // 12:00
		EndAt:        t0.Add(6 * time.Hour), // 15:00
		Status:       models.StatusPlanned,
	}

	// 2 hours of Rest (15:00 - 17:00) -> EXCLUDED from focus hours!
	b3 := models.Block{
		ID:           3,
		Title:        "Afternoon Nap & Walk",
		CategoryName: &restCat,
		CategoryType: &restType,
		StartAt:      t0.Add(6 * time.Hour),
		EndAt:        t0.Add(8 * time.Hour),
		Status:       models.StatusPlanned,
	}

	// 2 hours of a social category (17:00 - 19:00) -> EXCLUDED from focus hours!
	b4 := models.Block{
		ID:           4,
		Title:        "Family Dinner",
		CategoryName: &persCat,
		CategoryType: &socialType,
		StartAt:      t0.Add(8 * time.Hour),
		EndAt:        t0.Add(10 * time.Hour),
		Status:       models.StatusPlanned,
	}

	workload := CalculateDayWorkload("2026-11-19", []models.Block{b1, b2, b3, b4}, 16.0)

	// Focus hours: should be exactly 6.0h (09:00 - 15:00 merged, rest/social types excluded)
	if workload.FocusHours != 6.0 {
		t.Errorf("expected focus hours = 6.0, got %f", workload.FocusHours)
	}

	// HasFocusWarning: false (since <= 6.0)
	if workload.HasFocusWarning {
		t.Errorf("expected no focus warning at 6.0h")
	}

	// Overlapping blocks: b1 and b2 overlap!
	if len(workload.OverlappingBlockIDs) != 2 {
		t.Errorf("expected 2 overlapping blocks, got %d", len(workload.OverlappingBlockIDs))
	}

	// Now add another 1-hour focus block (19:00 - 20:00)
	// Focus hours becomes 7.0h (>6h) -> HasFocusWarning must be TRUE!
	b5 := models.Block{
		ID:           5,
		Title:        "Evening LeetCode",
		CategoryName: &studyCat,
		CategoryType: &focusType,
		StartAt:      t0.Add(10 * time.Hour),
		EndAt:        t0.Add(11 * time.Hour),
		Status:       models.StatusPlanned,
	}

	workloadWithWarning := CalculateDayWorkload("2026-11-19", []models.Block{b1, b2, b3, b4, b5}, 16.0)
	if !workloadWithWarning.HasFocusWarning {
		t.Errorf("expected focus warning for 7.0h focus time")
	}

	// Total scheduled hours = 6h (study/proj) + 2h (rest) + 2h (pers) + 1h (b5) = 11.0h
	// Buffer hours = 16 - 11 = 5.0h -> Buffer % = 5/16 = 31.2% (no buffer warning yet)
	if workloadWithWarning.HasBufferWarning {
		t.Errorf("expected no buffer warning at 31.2%% buffer")
	}

	// Now schedule 14 hours total on 16h awake day:
	// Buffer = 2h / 16h = 12.5% (<20%) -> HasBufferWarning MUST BE TRUE!
	b6 := models.Block{
		ID:           6,
		Title:        "Late Night Reading",
		CategoryName: &studyCat,
		CategoryType: &focusType,
		StartAt:      t0.Add(11 * time.Hour),
		EndAt:        t0.Add(14 * time.Hour), // 3 more hours -> 14h total
		Status:       models.StatusPlanned,
	}

	workloadLowBuffer := CalculateDayWorkload("2026-11-19", []models.Block{b1, b2, b3, b4, b5, b6}, 16.0)
	if !workloadLowBuffer.HasBufferWarning {
		t.Errorf("expected low buffer warning when buffer is < 20%%")
	}
}

func TestMidnightCrossingBlocks(t *testing.T) {
	// Block starts at 23:30 and ends at 00:30 (crosses midnight, 60 minutes)
	t0 := time.Date(2026, 11, 19, 23, 30, 0, 0, time.UTC)
	studyCat := "DSA"
	focusType := models.CategoryFocus

	b1 := models.Block{
		ID:           10,
		Title:        "Late Night DSA",
		CategoryName: &studyCat,
		CategoryType: &focusType,
		StartAt:      t0,
		EndAt:        t0.Add(60 * time.Minute), // ends 00:30 on Nov 20
		Status:       models.StatusPlanned,
	}

	// Awake window with wake 07:00 and bedtime 00:30 is 17.5h
	awakeHours := CalculateAwakeHours("07:00", "00:30")
	if awakeHours != 17.5 {
		t.Fatalf("expected 17.5 awake hours, got %f", awakeHours)
	}

	workload := CalculateDayWorkload("2026-11-19", []models.Block{b1}, awakeHours)

	if workload.FocusHours != 1.0 {
		t.Errorf("expected 1.0 focus hour, got %f", workload.FocusHours)
	}
	if workload.TotalScheduledHours != 1.0 {
		t.Errorf("expected 1.0 total scheduled hour, got %f", workload.TotalScheduledHours)
	}
	if workload.BufferHours != 16.5 {
		t.Errorf("expected 16.5 buffer hours, got %f", workload.BufferHours)
	}

	// Two overlapping blocks that cross midnight
	// bA: 23:00 - 00:15 (75m)
	// bB: 23:45 - 00:45 (60m)
	// Merged: 23:00 - 00:45 (105m = 1.75h -> rounds to 1.8h)
	bA := models.Block{
		ID:           21,
		Title:        "Block A",
		CategoryName: &studyCat,
		CategoryType: &focusType,
		StartAt:      t0.Add(-30 * time.Minute), // 23:00
		EndAt:        t0.Add(45 * time.Minute),  // 00:15
		Status:       models.StatusPlanned,
	}
	bB := models.Block{
		ID:           22,
		Title:        "Block B",
		CategoryName: &studyCat,
		CategoryType: &focusType,
		StartAt:      t0.Add(15 * time.Minute), // 23:45
		EndAt:        t0.Add(75 * time.Minute), // 00:45
		Status:       models.StatusPlanned,
	}

	wlOverlap := CalculateDayWorkload("2026-11-19", []models.Block{bA, bB}, awakeHours)
	if wlOverlap.FocusHours != 1.8 {
		t.Errorf("expected 1.8 merged focus hours, got %f", wlOverlap.FocusHours)
	}
	if len(wlOverlap.OverlappingBlockIDs) != 2 {
		t.Errorf("expected 2 overlapping block IDs, got %d", len(wlOverlap.OverlappingBlockIDs))
	}
}

func TestCountsAsFocusByCategoryType(t *testing.T) {
	var id int64 = 7
	focus, leisure := models.CategoryFocus, models.CategoryLeisure
	cases := []struct {
		name  string
		block models.Block
		want  bool
	}{
		{"uncategorized counts as focus", models.Block{}, true},
		{"focus type", models.Block{CategoryID: &id, CategoryType: &focus}, true},
		{"leisure type", models.Block{CategoryID: &id, CategoryType: &leisure}, false},
		{"category without loaded type is not focus", models.Block{CategoryID: &id}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := countsAsFocus(tc.block); got != tc.want {
				t.Errorf("countsAsFocus() = %v, want %v", got, tc.want)
			}
		})
	}
}
