package repository_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
)

func TestWeekTargets(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	cats := repository.NewCategoryRepository(pool)
	blocks := repository.NewBlockRepository(pool)
	targets := repository.NewTargetRepository(pool)
	partner, err := repository.NewUserRepository(pool).Create(ctx, "partner", "", "hash", 1)
	if err != nil {
		t.Fatal(err)
	}

	dsa := &models.Category{Name: "Target DSA", Color: "#111111", Type: "focus"}
	if err := cats.Create(ctx, 1, dsa); err != nil {
		t.Fatal(err)
	}
	ten := 600
	if err := cats.SetWeeklyTarget(ctx, 1, dsa.ID, &ten); err != nil {
		t.Fatal(err)
	}
	// Renaming the category must not clear its target.
	dsa.Name = "Target DSA renamed"
	if err := cats.Update(ctx, 1, dsa); err != nil || dsa.WeeklyTargetMin == nil || *dsa.WeeklyTargetMin != 600 {
		t.Fatalf("update cleared target: %+v %v", dsa.WeeklyTargetMin, err)
	}
	if err := cats.SetWeeklyTarget(ctx, partner.ID, dsa.ID, &ten); !errors.Is(err, repository.ErrNotFound) {
		t.Errorf("partner must not set my target, got %v", err)
	}

	// Week of Mon 2026-11-23 (IST). "Now" is Wed 25 Nov 12:00 IST → 2.5 days of 7 elapsed.
	now := time.Date(2026, 11, 25, 6, 30, 0, 0, time.UTC)
	at := func(day int, hour int) time.Time {
		return time.Date(2026, 11, day, hour, 0, 0, 0, time.UTC).Add(-330 * time.Minute) // IST → UTC
	}
	mk := func(uid int64, cat *int64, day, hour, hours int, status, kind string) {
		t.Helper()
		b := &models.Block{Title: "b", CategoryID: cat, StartAt: at(day, hour), EndAt: at(day, hour+hours),
			Status: models.StatusPlanned, Kind: kind}
		if err := blocks.Create(ctx, uid, b); err != nil {
			t.Fatal(err)
		}
		if status != models.StatusPlanned {
			var reason *string
			if status == models.StatusSkipped {
				r := models.SkipReasonOther
				reason = &r
			}
			if _, err := blocks.UpdateStatus(ctx, uid, b.ID, status, reason, ""); err != nil {
				t.Fatal(err)
			}
		}
	}
	mk(1, &dsa.ID, 23, 9, 2, models.StatusDone, models.KindPlanned)    // 120 done
	mk(1, &dsa.ID, 24, 9, 2, models.StatusPartial, models.KindPlanned) // 60 done
	mk(1, &dsa.ID, 24, 14, 1, models.StatusSkipped, models.KindPlanned)
	mk(1, &dsa.ID, 27, 9, 3, models.StatusPlanned, models.KindPlanned) // 180 planned
	mk(1, &dsa.ID, 30, 9, 2, models.StatusDone, models.KindPlanned)    // next week: ignored
	mk(1, &dsa.ID, 22, 9, 2, models.StatusDone, models.KindPlanned)    // previous week: ignored

	// A logged block (always counts as done).
	logged := &models.Block{Title: "logged", CategoryID: &dsa.ID, StartAt: at(25, 7), EndAt: at(25, 8), Status: models.StatusDone, Kind: models.KindLogged}
	if err := blocks.Create(ctx, 1, logged); err != nil {
		t.Fatal(err)
	}

	wt, err := targets.WeekTargets(ctx, 1, "2026-11-23", now)
	if err != nil {
		t.Fatal(err)
	}
	if wt.WeekEnd != "2026-11-29" || wt.DaysLeft != 5 {
		t.Errorf("week end %s days left %d, want 2026-11-29 and 5", wt.WeekEnd, wt.DaysLeft)
	}
	if len(wt.Targets) != 1 {
		t.Fatalf("expected 1 target, got %+v", wt.Targets)
	}
	got := wt.Targets[0]
	if got.TargetMin != 600 || got.DoneMin != 240 || got.PlannedMin != 180 || got.RemainingMin != 360 {
		t.Errorf("progress = %+v, want done 240, planned 180, remaining 360", got)
	}
	// Even pace by Wed noon: 600 × 2.5/7 ≈ 214 → 240 done is ahead.
	if got.ExpectedMin != 214 || got.BehindPace {
		t.Errorf("pace = expected %d behind %v, want 214 and false", got.ExpectedMin, got.BehindPace)
	}

	// The partner sees none of my targets.
	if pw, err := targets.WeekTargets(ctx, partner.ID, "2026-11-23", now); err != nil || len(pw.Targets) != 0 {
		t.Errorf("partner targets = %+v %v", pw, err)
	}

	// Clearing the target removes it from the list; archived categories are left out too.
	if err := cats.SetWeeklyTarget(ctx, 1, dsa.ID, nil); err != nil {
		t.Fatal(err)
	}
	if wt, _ := targets.WeekTargets(ctx, 1, "2026-11-23", now); len(wt.Targets) != 0 {
		t.Errorf("cleared target still listed")
	}
}

func TestTargetPace(t *testing.T) {
	p := models.TargetProgress{TargetMin: 700, DoneMin: 100}
	p.Pace(0.5)
	if p.ExpectedMin != 350 || !p.BehindPace || p.RemainingMin != 600 {
		t.Errorf("half week: %+v", p)
	}
	p = models.TargetProgress{TargetMin: 300, DoneMin: 400}
	p.Pace(2)
	if p.RemainingMin != 0 || p.BehindPace || p.ExpectedMin != 300 {
		t.Errorf("over target: %+v", p)
	}
}

func TestDeadlines(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	repo := repository.NewDeadlineRepository(pool)
	partner, err := repository.NewUserRepository(pool).Create(ctx, "partner", "", "hash", 1)
	if err != nil {
		t.Fatal(err)
	}
	cats, _ := repository.NewCategoryRepository(pool).List(ctx, partner.ID)

	exam, err := repo.Create(ctx, 1, &models.Deadline{Title: "Exam", Date: "2026-12-03"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Create(ctx, 1, &models.Deadline{Title: "Old", Date: "2026-11-01"}); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Create(ctx, 1, &models.Deadline{Title: "x", Date: "2026-12-09", CategoryID: &cats[0].ID}); !errors.Is(err, models.ErrCategoryNotFound) {
		t.Errorf("deadline with partner's category: got %v", err)
	}

	upcoming, _ := repo.List(ctx, 1, "2026-11-23")
	all, _ := repo.List(ctx, 1, "")
	if len(upcoming) != 1 || upcoming[0].Title != "Exam" || len(all) != 2 {
		t.Errorf("upcoming %+v all %d", upcoming, len(all))
	}
	if theirs, _ := repo.List(ctx, partner.ID, ""); len(theirs) != 0 {
		t.Errorf("partner sees my deadlines")
	}

	exam.Title = "Semester exam"
	exam.Date = "2026-12-09"
	if _, err := repo.Update(ctx, partner.ID, exam); !errors.Is(err, models.ErrDeadlineNotFound) {
		t.Errorf("partner update: %v", err)
	}
	if err := repo.Delete(ctx, partner.ID, exam.ID); !errors.Is(err, models.ErrDeadlineNotFound) {
		t.Errorf("partner delete: %v", err)
	}
	updated, err := repo.Update(ctx, 1, exam)
	if err != nil || updated.Title != "Semester exam" || updated.Date != "2026-12-09" {
		t.Errorf("update: %+v %v", updated, err)
	}
	if err := repo.Delete(ctx, 1, exam.ID); err != nil {
		t.Errorf("delete: %v", err)
	}

	bad := models.Deadline{Title: "  ", Date: "2026-12-01"}
	if bad.Validate() == nil {
		t.Errorf("blank title should fail")
	}
	bad = models.Deadline{Title: "ok", Date: "12/01/2026"}
	if bad.Validate() == nil {
		t.Errorf("bad date should fail")
	}
}
