package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/review"
	"cadence/internal/timezone"
)

// weekMonday returns the Monday (YYYY-MM-DD, IST) of the week containing date ("" = today).
func weekMonday(date string, now time.Time) string {
	if date == "" {
		date = timezone.FormatInKolkata(now, "2006-01-02")
	}
	d, err := time.ParseInLocation("2006-01-02", date, timezone.KolkataLocation)
	if err != nil {
		fail("-week must be a date (YYYY-MM-DD)")
	}
	return d.AddDate(0, 0, -(models.TimeWeekdayToCadenceDay(d.Weekday()) - 1)).Format("2006-01-02")
}

// exportWeek prints one user's week as JSON for the /weekly-review command (read-only).
func exportWeek(ctx context.Context, deps adminDeps, args []string) {
	fs := flag.NewFlagSet("export", flag.ExitOnError)
	name := fs.String("username", "", "whose week to export")
	week := fs.String("week", "", "any date in the week (YYYY-MM-DD, default: this week)")
	_ = fs.Parse(args)

	u := mustUser(ctx, deps.users, *name)
	now := time.Now().UTC()
	monday := weekMonday(*week, now)

	ws, err := deps.reviews.WeekSummary(ctx, u.ID, monday, now)
	if err != nil {
		fail("%v", err)
	}
	targets, err := deps.targets.WeekTargets(ctx, u.ID, monday, now)
	if err != nil {
		fail("%v", err)
	}
	start, _, err := timezone.DayBoundsKolkata(monday)
	if err != nil {
		fail("%v", err)
	}
	blocks, err := deps.blocks.ListByRange(ctx, u.ID, start, start.AddDate(0, 0, 7))
	if err != nil {
		fail("%v", err)
	}
	prevMonday := start.AddDate(0, 0, -7).In(timezone.KolkataLocation).Format("2006-01-02")
	prev, err := deps.reviews.GetAIReview(ctx, u.ID, prevMonday)
	if err != nil {
		fail("%v", err)
	}
	name2 := u.DisplayName
	if name2 == "" {
		name2 = u.Username
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	if err := enc.Encode(review.NewExport(name2, ws, targets, blocks, prev)); err != nil {
		fail("%v", err)
	}
}

// saveReview stores a weekly review read from stdin (Markdown) for one user's week.
func saveReview(ctx context.Context, deps adminDeps, args []string) {
	fs := flag.NewFlagSet("review-save", flag.ExitOnError)
	name := fs.String("username", "", "whose week")
	week := fs.String("week", "", "any date in the week (YYYY-MM-DD, default: this week)")
	_ = fs.Parse(args)

	u := mustUser(ctx, deps.users, *name)
	monday := weekMonday(*week, time.Now().UTC())
	content, err := io.ReadAll(io.LimitReader(os.Stdin, 256*1024))
	if err != nil {
		fail("reading review: %v", err)
	}
	if err := deps.reviews.SaveAIReview(ctx, u.ID, monday, string(content)); err != nil {
		fail("%v", err)
	}
	fmt.Printf("Saved the review for %s, week of %s.\n", u.Username, monday)
}

type adminDeps struct {
	users   *repository.UserRepository
	reviews *repository.ReviewRepository
	targets *repository.TargetRepository
	blocks  *repository.BlockRepository
}
