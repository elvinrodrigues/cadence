package notify

import (
	"strings"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/timezone"
)

func ist(t *testing.T, s string) time.Time {
	t.Helper()
	v, err := time.ParseInLocation("2006-01-02 15:04", s, timezone.KolkataLocation)
	if err != nil {
		t.Fatal(err)
	}
	return v.UTC()
}

func defaults() map[string]string {
	return map[string]string{
		"target_wake": "06:30", "close_day_time": "22:00", "notify_lead_min": "5",
		"notify_block_start": "true", "notify_block_end": "true", "notify_morning": "true", "notify_close_day": "true",
		"quiet_start": "", "quiet_end": "",
	}
}

func block(id int64, title string, start, end time.Time) models.Block {
	return models.Block{ID: id, Title: title, StartAt: start, EndAt: end, Status: models.StatusPlanned, Kind: models.KindPlanned}
}

func keys(ns []Notification) string {
	var k []string
	for _, n := range ns {
		k = append(k, strings.SplitN(n.Key, ":", 2)[0])
	}
	return strings.Join(k, ",")
}

func TestBlockStartAndEnd(t *testing.T) {
	now := ist(t, "2026-11-23 13:57")
	b := block(7, "DSA: graphs", ist(t, "2026-11-23 14:00"), ist(t, "2026-11-23 15:30"))

	got := Due(Snapshot{Now: now, Settings: defaults(), Blocks: []models.Block{b}, HasSleepLog: true})
	if keys(got) != "start" {
		t.Fatalf("got %q, want start", keys(got))
	}
	n := got[0]
	if n.Title != "Starts at 14:00" || n.Body != "DSA: graphs · 1h 30m" || n.URL != "/?date=2026-11-23" || n.Tag != "block-7" {
		t.Errorf("unexpected start notification: %+v", n)
	}

	// Outside the lead window: nothing.
	if got := Due(Snapshot{Now: ist(t, "2026-11-23 13:50"), Settings: defaults(), Blocks: []models.Block{b}, HasSleepLog: true}); len(got) != 0 {
		t.Errorf("expected nothing 10 minutes before, got %q", keys(got))
	}

	// At the end: check-in with actions, within the grace window only.
	end := Due(Snapshot{Now: ist(t, "2026-11-23 15:40"), Settings: defaults(), Blocks: []models.Block{b}, HasSleepLog: true})
	if keys(end) != "end" || len(end[0].Actions) != 2 || end[0].URL != "/?date=2026-11-23&checkin=7" {
		t.Fatalf("unexpected end notification: %+v", end)
	}
	if got := Due(Snapshot{Now: ist(t, "2026-11-23 15:50"), Settings: defaults(), Blocks: []models.Block{b}, HasSleepLog: true}); len(got) != 0 {
		t.Errorf("expected nothing after the grace window, got %q", keys(got))
	}

	// Resolved or logged blocks never notify.
	done := b
	done.Status = models.StatusDone
	logged := b
	logged.Kind = models.KindLogged
	if got := Due(Snapshot{Now: now, Settings: defaults(), Blocks: []models.Block{done, logged}, HasSleepLog: true}); len(got) != 0 {
		t.Errorf("expected nothing for resolved/logged blocks, got %q", keys(got))
	}
}

func TestPrivateTitleHidden(t *testing.T) {
	name, private := "Private", true
	b := block(9, "Call with her", ist(t, "2026-11-23 20:00"), ist(t, "2026-11-23 21:00"))
	b.CategoryName, b.CategoryPrivate = &name, &private
	got := Due(Snapshot{Now: ist(t, "2026-11-23 19:58"), Settings: defaults(), Blocks: []models.Block{b}, HasSleepLog: true})
	if len(got) != 1 || strings.Contains(got[0].Body, "Call") || !strings.HasPrefix(got[0].Body, "Private") {
		t.Errorf("private title leaked: %+v", got)
	}
}

func TestTogglesAndQuietHours(t *testing.T) {
	b := block(1, "x", ist(t, "2026-11-23 14:00"), ist(t, "2026-11-23 15:00"))
	s := defaults()
	s["notify_block_start"] = "false"
	if got := Due(Snapshot{Now: ist(t, "2026-11-23 13:58"), Settings: s, Blocks: []models.Block{b}, HasSleepLog: true}); len(got) != 0 {
		t.Errorf("block start disabled, got %q", keys(got))
	}

	s = defaults()
	s["quiet_start"], s["quiet_end"] = "13:00", "15:00"
	if got := Due(Snapshot{Now: ist(t, "2026-11-23 13:58"), Settings: s, Blocks: []models.Block{b}, HasSleepLog: true}); len(got) != 0 {
		t.Errorf("quiet hours should suppress, got %q", keys(got))
	}

	p := ParsePrefs(map[string]string{"quiet_start": "23:00", "quiet_end": "07:00"})
	for m, want := range map[int]bool{23 * 60: true, 2 * 60: true, 6*60 + 59: true, 7 * 60: false, 12 * 60: false} {
		if got := p.InQuietHours(m); got != want {
			t.Errorf("InQuietHours(%d) = %v, want %v", m, got, want)
		}
	}
}

func TestMorningAndCloseDay(t *testing.T) {
	// 07:00 is wake+30m: morning reminder when sleep is missing or tasks are due.
	m := Due(Snapshot{Now: ist(t, "2026-11-23 07:00"), Settings: defaults(), TasksDueToday: 2, TasksOverdue: 1})
	if keys(m) != "morning" || m[0].Key != "morning:2026-11-23" ||
		m[0].Body != "Log last night's sleep. 2 tasks due today, 1 overdue." {
		t.Fatalf("unexpected morning: %+v", m)
	}
	if got := Due(Snapshot{Now: ist(t, "2026-11-23 07:00"), Settings: defaults(), HasSleepLog: true}); len(got) != 0 {
		t.Errorf("nothing to say in the morning, got %q", keys(got))
	}
	if got := Due(Snapshot{Now: ist(t, "2026-11-23 06:45"), Settings: defaults()}); len(got) != 0 {
		t.Errorf("too early for the morning reminder, got %q", keys(got))
	}

	c := Due(Snapshot{Now: ist(t, "2026-11-23 22:05"), Settings: defaults(), HasSleepLog: true, UnresolvedToday: 2})
	if keys(c) != "close" || !strings.HasPrefix(c[0].Body, "2 blocks still planned.") {
		t.Fatalf("unexpected close-day: %+v", c)
	}
	if got := Due(Snapshot{Now: ist(t, "2026-11-23 22:05"), Settings: defaults(), HasSleepLog: true, HasReview: true}); len(got) != 0 {
		t.Errorf("day already closed, got %q", keys(got))
	}
}
