package review

import (
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/timezone"
)

func at(t *testing.T, s string) time.Time {
	t.Helper()
	v, err := time.ParseInLocation("2006-01-02 15:04", s, timezone.KolkataLocation)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestDayStats(t *testing.T) {
	now := at(t, "2026-11-25 12:00") // Wednesday noon
	blk := func(start, end, status, kind, typ string, moves int) Block {
		return Block{StartAt: at(t, start), EndAt: at(t, end), Status: status, Kind: kind, CategoryType: typ, MoveCount: moves}
	}
	blocks := []Block{
		// Monday: focus done 2h, leisure partial 1h, skipped 1h, unresolved 1h, logged focus 30m.
		blk("2026-11-23 08:00", "2026-11-23 10:00", "done", "planned", "focus", 1),
		blk("2026-11-23 10:00", "2026-11-23 11:00", "partial", "planned", "leisure", 0),
		blk("2026-11-23 12:00", "2026-11-23 13:00", "skipped", "planned", "focus", 2),
		blk("2026-11-23 14:00", "2026-11-23 15:00", "planned", "planned", "focus", 0),
		blk("2026-11-23 18:00", "2026-11-23 18:30", "done", "logged", "focus", 0),
		// Wednesday: a block that hasn't ended yet is not unresolved.
		blk("2026-11-25 11:30", "2026-11-25 12:30", "planned", "planned", "focus", 0),
	}
	sleeps := map[string]Sleep{"2026-11-23": {SleepAt: at(t, "2026-11-22 23:30"), WakeAt: at(t, "2026-11-23 07:00")}}
	settings := map[string]string{"target_wake": "06:30", "target_bedtime": "23:30"}

	days, err := DayStats("2026-11-23", now, blocks, sleeps, map[string]int{"2026-11-23": 4}, settings)
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 7 || days[0].Date != "2026-11-23" || days[6].Date != "2026-11-29" {
		t.Fatalf("days: %+v", days)
	}
	mon := days[0]
	if mon.PlannedMin != 300 || mon.DoneMin != 150 || mon.LoggedMin != 30 || mon.SkippedMin != 60 || mon.FocusMin != 150 {
		t.Errorf("monday minutes: %+v", mon)
	}
	if mon.Done != 1 || mon.Partial != 1 || mon.Skipped != 1 || mon.Unresolved != 1 || mon.Moves != 3 {
		t.Errorf("monday counts: %+v", mon)
	}
	// (1 + 0.5) / 4 = 38%
	if mon.CompletionPct == nil || *mon.CompletionPct != 38 {
		t.Errorf("completion = %v", mon.CompletionPct)
	}
	if mon.SleepHours == nil || *mon.SleepHours != 7.5 || mon.WakeAt == nil || *mon.WakeAt != "07:00" || mon.Rating == nil || *mon.Rating != 4 {
		t.Errorf("monday sleep/rating: %+v", mon)
	}
	// Awake 07:00–23:30 = 990m; covered (skipped doesn't cover): 08–11, 14–15, 18–18:30 = 270m.
	if mon.UntrackedMin == nil || *mon.UntrackedMin != 720 {
		t.Errorf("monday untracked = %v, want 720", mon.UntrackedMin)
	}

	tue := days[1]
	if tue.CompletionPct != nil {
		t.Errorf("a day with no blocks has no completion: %v", *tue.CompletionPct)
	}
	// No sleep log: target wake 06:30 to 23:30, nothing covered.
	if tue.UntrackedMin == nil || *tue.UntrackedMin != 1020 {
		t.Errorf("tuesday untracked = %v", tue.UntrackedMin)
	}

	wed := days[2]
	if wed.Unresolved != 0 || wed.CompletionPct != nil {
		t.Errorf("running block counted as unresolved: %+v", wed)
	}
	// Today only up to now: 06:30–11:30 untracked (300m), 11:30–12:00 covered.
	if wed.UntrackedMin == nil || *wed.UntrackedMin != 300 {
		t.Errorf("wednesday untracked = %v, want 300", wed.UntrackedMin)
	}
	if days[3].UntrackedMin != nil {
		t.Errorf("future day has untracked time")
	}
}

func TestUntrackedIgnoresShortGaps(t *testing.T) {
	day := at(t, "2026-11-23 00:00")
	blocks := []Block{
		{StartAt: at(t, "2026-11-23 09:10"), EndAt: at(t, "2026-11-23 10:00"), Status: models.StatusDone},
		{StartAt: at(t, "2026-11-23 10:10"), EndAt: at(t, "2026-11-23 11:00"), Status: models.StatusDone},
	}
	// 09:00–11:00: gaps of 10m each are ignored.
	if got := untracked(day, blocks, 9*60, 11*60); got != 0 {
		t.Errorf("untracked = %d, want 0", got)
	}
}
