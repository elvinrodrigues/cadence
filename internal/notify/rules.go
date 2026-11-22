// Package notify decides which reminders are due and delivers them through Web Push.
package notify

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"cadence/internal/models"
	"cadence/internal/timezone"
)

// How long after a block ends its check-in may still be sent (covers a missed tick or restart).
const endGrace = 15 * time.Minute

// Action is a button on the notification, handled by the service worker.
type Action struct {
	Action string `json:"action"`
	Title  string `json:"title"`
}

// Notification is one reminder. Key makes it idempotent: a key is sent at most once.
type Notification struct {
	Key     string   `json:"-"`
	Title   string   `json:"title"`
	Body    string   `json:"body"`
	URL     string   `json:"url"`
	Tag     string   `json:"tag"`
	BlockID int64    `json:"blockId,omitempty"`
	Actions []Action `json:"actions,omitempty"`
}

// Snapshot is everything the rules need about "now"; the scheduler builds it from the database.
type Snapshot struct {
	Now      time.Time
	Settings map[string]string
	// Planned blocks (kind planned, status planned) that start or end near now.
	Blocks          []models.Block
	HasSleepLog     bool // sleep logged for today's wake date
	HasReview       bool // today's day close submitted
	UnresolvedToday int  // planned blocks today that are still unresolved
	TasksDueToday   int
	TasksOverdue    int
}

// Prefs are the user's reminder settings.
type Prefs struct {
	BlockStart, BlockEnd, Morning, CloseDay bool
	Lead                                    time.Duration
	QuietStart, QuietEnd                    int // minutes since midnight IST; -1 when unset
	Wake, CloseAt                           int // minutes since midnight IST
}

func ParsePrefs(s map[string]string) Prefs {
	on := func(k string) bool { return s[k] != "false" }
	lead := 5
	if v, err := strconv.Atoi(s["notify_lead_min"]); err == nil && v >= 0 && v <= 60 {
		lead = v
	}
	return Prefs{
		BlockStart: on("notify_block_start"),
		BlockEnd:   on("notify_block_end"),
		Morning:    on("notify_morning"),
		CloseDay:   on("notify_close_day"),
		Lead:       time.Duration(lead) * time.Minute,
		QuietStart: hhmm(s["quiet_start"], -1),
		QuietEnd:   hhmm(s["quiet_end"], -1),
		Wake:       hhmm(s["target_wake"], 6*60+30),
		CloseAt:    hhmm(s["close_day_time"], 22*60),
	}
}

func hhmm(v string, fallback int) int {
	t, err := time.Parse("15:04", strings.TrimSpace(v))
	if err != nil {
		return fallback
	}
	return t.Hour()*60 + t.Minute()
}

// InQuietHours reports whether minute-of-day m falls in [start, end), wrapping past midnight.
func (p Prefs) InQuietHours(m int) bool {
	if p.QuietStart < 0 || p.QuietEnd < 0 || p.QuietStart == p.QuietEnd {
		return false
	}
	if p.QuietStart < p.QuietEnd {
		return m >= p.QuietStart && m < p.QuietEnd
	}
	return m >= p.QuietStart || m < p.QuietEnd
}

// Due returns the reminders that should be sent at snap.Now (before deduplication).
func Due(snap Snapshot) []Notification {
	p := ParsePrefs(snap.Settings)
	local := snap.Now.In(timezone.KolkataLocation)
	minute := local.Hour()*60 + local.Minute()
	if p.InQuietHours(minute) {
		return nil
	}
	today := local.Format("2006-01-02")
	var out []Notification

	for _, b := range snap.Blocks {
		if b.Kind != models.KindPlanned || b.Status != models.StatusPlanned {
			continue
		}
		title := displayTitle(b)
		date := timezone.FormatInKolkata(b.StartAt, "2006-01-02")

		if p.BlockStart && b.StartAt.After(snap.Now) && !b.StartAt.After(snap.Now.Add(p.Lead)) {
			out = append(out, Notification{
				Key:     fmt.Sprintf("start:%d:%d", b.ID, b.StartAt.Unix()),
				Title:   "Starts at " + timezone.FormatInKolkata(b.StartAt, "15:04"),
				Body:    fmt.Sprintf("%s · %s", title, span(b.EndAt.Sub(b.StartAt))),
				URL:     "/?date=" + date,
				Tag:     fmt.Sprintf("block-%d", b.ID),
				BlockID: b.ID,
			})
		}
		if p.BlockEnd && !b.EndAt.After(snap.Now) && b.EndAt.After(snap.Now.Add(-endGrace)) {
			out = append(out, Notification{
				Key:     fmt.Sprintf("end:%d:%d", b.ID, b.EndAt.Unix()),
				Title:   "How did it go?",
				Body:    title,
				URL:     fmt.Sprintf("/?date=%s&checkin=%d", date, b.ID),
				Tag:     fmt.Sprintf("block-%d", b.ID),
				BlockID: b.ID,
				Actions: []Action{{Action: "done", Title: "Done"}, {Action: "partial", Title: "Partial"}},
			})
		}
	}

	if p.Morning && minute >= p.Wake+30 && minute < p.Wake+180 {
		var lines []string
		if !snap.HasSleepLog {
			lines = append(lines, "Log last night's sleep.")
		}
		if t := taskLine(snap.TasksDueToday, snap.TasksOverdue); t != "" {
			lines = append(lines, t)
		}
		if len(lines) > 0 {
			out = append(out, Notification{
				Key: "morning:" + today, Title: "Good morning", Body: strings.Join(lines, " "),
				URL: "/?routine=morning", Tag: "morning",
			})
		}
	}

	if p.CloseDay && !snap.HasReview && minute >= p.CloseAt && minute < p.CloseAt+180 {
		body := "Rate the day, note a win and a miss, and pick tomorrow's top 3."
		if snap.UnresolvedToday > 0 {
			body = fmt.Sprintf("%s still planned. %s", plural(snap.UnresolvedToday, "block"), body)
		}
		out = append(out, Notification{
			Key: "close:" + today, Title: "Close the day", Body: body, URL: "/?routine=evening", Tag: "close-day",
		})
	}
	return out
}

// displayTitle hides titles of blocks in private categories, matching the app.
func displayTitle(b models.Block) string {
	if b.CategoryPrivate != nil && *b.CategoryPrivate && b.CategoryName != nil {
		return *b.CategoryName
	}
	return b.Title
}

func taskLine(due, overdue int) string {
	switch {
	case due > 0 && overdue > 0:
		return fmt.Sprintf("%s due today, %d overdue.", plural(due, "task"), overdue)
	case due > 0:
		return fmt.Sprintf("%s due today.", plural(due, "task"))
	case overdue > 0:
		return fmt.Sprintf("%s overdue.", plural(overdue, "task"))
	}
	return ""
}

func plural(n int, word string) string {
	if n == 1 {
		return "1 " + word
	}
	return fmt.Sprintf("%d %ss", n, word)
}

func span(d time.Duration) string {
	m := int(d.Minutes())
	if m < 60 {
		return fmt.Sprintf("%dm", m)
	}
	if m%60 == 0 {
		return fmt.Sprintf("%dh", m/60)
	}
	return fmt.Sprintf("%dh %dm", m/60, m%60)
}
