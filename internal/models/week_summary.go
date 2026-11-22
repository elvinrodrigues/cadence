package models

// WeekSummary is the data behind the weekly look-back (Monday–Sunday, IST).
// Minutes are rounded to whole minutes; partial blocks count half towards done.
type WeekSummary struct {
	WeekStart string `json:"week_start"`
	WeekEnd   string `json:"week_end"`

	ByType     []TypeMinutes     `json:"by_type"`
	ByCategory []CategoryMinutes `json:"by_category"`

	Blocks      BlockOutcomes  `json:"blocks"`
	SkipReasons map[string]int `json:"skip_reasons"`
	Actual      ActualStats    `json:"actual"`

	Days       []DayReviewLine `json:"days"`
	DaysClosed int             `json:"days_closed"`
	AvgRating  *float64        `json:"avg_rating"`
	Sleep      SleepStats      `json:"sleep"`
	Tasks      TaskStats       `json:"tasks"`
}

type TypeMinutes struct {
	Type       string `json:"type"`
	PlannedMin int    `json:"planned_min"` // planned-kind blocks, any outcome
	DoneMin    int    `json:"done_min"`    // planned-kind done + half of partial
	LoggedMin  int    `json:"logged_min"`  // time recorded after the fact
	SkippedMin int    `json:"skipped_min"`
}

type CategoryMinutes struct {
	CategoryID *int64 `json:"category_id"`
	Name       string `json:"name"`
	Color      string `json:"color"`
	Type       string `json:"type"`
	Private    bool   `json:"private"`
	PlannedMin int    `json:"planned_min"`
	DoneMin    int    `json:"done_min"`
	LoggedMin  int    `json:"logged_min"`
}

type BlockOutcomes struct {
	Planned    int `json:"planned"` // planned-kind blocks in the week
	Done       int `json:"done"`
	Partial    int `json:"partial"`
	Skipped    int `json:"skipped"`
	Unresolved int `json:"unresolved"` // ended, still planned
	Upcoming   int `json:"upcoming"`   // not ended yet, still planned
	Logged     int `json:"logged"`
}

type ActualStats struct {
	TrackedBlocks    int      `json:"tracked_blocks"` // blocks with both actual start and stop
	PlannedMin       int      `json:"planned_min"`    // planned length of those blocks
	ActualMin        int      `json:"actual_min"`     // time actually worked on them
	AvgStartDelayMin *float64 `json:"avg_start_delay_min"`
}

type DayReviewLine struct {
	Date       string `json:"date"`
	Rating     int    `json:"rating"`
	Wins       string `json:"wins"`
	Misses     string `json:"misses"`
	Unresolved int    `json:"unresolved"`
}

type SleepStats struct {
	Nights     int      `json:"nights"`
	AvgHours   *float64 `json:"avg_hours"`
	UnderSix   int      `json:"under_six"`
	AvgQuality *float64 `json:"avg_quality"`
}

type TaskStats struct {
	Completed   int `json:"completed"`
	Created     int `json:"created"`
	OverdueOpen int `json:"overdue_open"`
}
