package repository_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

// TestCrossUserIsolation: user A (1) must not read, change or reference anything of user B,
// in every repository, and B's data must be unchanged afterwards.
func TestCrossUserIsolation(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	const a int64 = 1

	ub, err := repository.NewUserRepository(pool).Create(ctx, "partner", "", "hash", 0)
	if err != nil {
		t.Fatal(err)
	}
	b := ub.ID
	now := time.Now().UTC()
	today := timezone.FormatInKolkata(now, "2006-01-02")

	cats := repository.NewCategoryRepository(pool)
	blocks := repository.NewBlockRepository(pool)
	tasks := repository.NewTaskRepository(pool)
	templates := repository.NewTemplateRepository(pool)
	habits := repository.NewHabitRepository(pool)
	settings := repository.NewSettingsRepository(pool)
	sleep := repository.NewSleepRepository(pool)
	reviews := repository.NewReviewRepository(pool)
	push := repository.NewPushRepository(pool)

	notFound := func(what string, err error, want ...error) {
		t.Helper()
		if len(want) == 0 {
			want = []error{repository.ErrNotFound}
		}
		for _, w := range want {
			if errors.Is(err, w) {
				return
			}
		}
		t.Errorf("%s: expected not found, got %v", what, err)
	}

	// --- B's data ---
	bCat := &models.Category{Name: "B only", Color: "#123456", Type: "focus"}
	if err := cats.Create(ctx, b, bCat); err != nil {
		t.Fatalf("B category: %v", err)
	}
	bTask, err := tasks.Create(ctx, b, &models.Task{Title: "B task", Priority: 2, CategoryID: &bCat.ID})
	if err != nil {
		t.Fatalf("B task: %v", err)
	}
	bBlock := &models.Block{Title: "B block", CategoryID: &bCat.ID, TaskID: &bTask.ID,
		StartAt: now.Add(-3 * time.Hour), EndAt: now.Add(-2 * time.Hour), Status: models.StatusPlanned}
	if err := blocks.Create(ctx, b, bBlock); err != nil {
		t.Fatalf("B block: %v", err)
	}
	bTpl := &models.Template{Title: "B routine", Weekdays: []int{1, 2, 3, 4, 5, 6, 7}, StartTime: "09:00", EndTime: "10:00", Active: true}
	if err := templates.Create(ctx, b, bTpl); err != nil {
		t.Fatalf("B template: %v", err)
	}
	bHabit, err := habits.Create(ctx, b, "B habit")
	if err != nil {
		t.Fatalf("B habit: %v", err)
	}
	if err := settings.Set(ctx, b, "target_wake", "09:45"); err != nil {
		t.Fatal(err)
	}
	if err := push.Subscribe(ctx, b, repository.PushSubscription{Endpoint: "https://push.example/b", P256dh: "k", Auth: "a"}, "ua"); err != nil {
		t.Fatal(err)
	}

	// --- A cannot read B's things ---
	_, err = cats.GetByID(ctx, a, bCat.ID)
	notFound("category get", err)
	_, err = blocks.GetByID(ctx, a, bBlock.ID)
	notFound("block get", err)
	_, err = tasks.GetByID(ctx, a, bTask.ID)
	notFound("task get", err, models.ErrTaskNotFound)
	_, err = templates.GetByID(ctx, a, bTpl.ID)
	notFound("template get", err)

	for _, c := range mustList(t, func() ([]models.Category, error) { return cats.List(ctx, a) }) {
		if c.ID == bCat.ID {
			t.Errorf("A's category list includes B's category")
		}
	}
	if got := mustList(t, func() ([]models.Block, error) {
		return blocks.ListByRange(ctx, a, now.Add(-24*time.Hour), now.Add(24*time.Hour))
	}); len(got) != 0 {
		t.Errorf("A's blocks include %d of B's", len(got))
	}
	if got := mustList(t, func() ([]models.Block, error) { return blocks.GetDebtBlocks(ctx, a, now) }); len(got) != 0 {
		t.Errorf("A's debt includes B's block")
	}
	if n, _ := blocks.GetDebtCount(ctx, a, now); n != 0 {
		t.Errorf("A's debt count includes B's block: %d", n)
	}
	if got := mustList(t, func() ([]models.Task, error) { return tasks.List(ctx, a, repository.TaskFilter{Status: "all"}) }); len(got) != 0 {
		t.Errorf("A's tasks include B's")
	}
	if got := mustList(t, func() ([]models.Template, error) { return templates.List(ctx, a) }); len(got) != 0 {
		t.Errorf("A's templates include B's")
	}
	if got := mustList(t, func() ([]models.Habit, error) { return habits.ListAll(ctx, a) }); len(got) != 0 {
		t.Errorf("A's habits include B's")
	}
	if subs, _ := push.Subscriptions(ctx, a); len(subs) != 0 {
		t.Errorf("A's devices include B's")
	}
	if err := reviews.SaveAIReview(ctx, b, mondayOf(t, today), "B's private review"); err != nil {
		t.Fatal(err)
	}
	if ws, err := reviews.WeekSummary(ctx, a, mondayOf(t, today), now); err != nil || ws.Blocks.Planned != 0 || ws.Tasks.Created != 0 || ws.AIReview != nil || ws.Moves != 0 {
		t.Errorf("A's week summary counts B's data: %+v %v", ws, err)
	} else {
		for _, d := range ws.DayStats {
			if d.PlannedMin != 0 || d.LoggedMin != 0 || d.SleepHours != nil {
				t.Errorf("A's day stats include B's data: %+v", d)
			}
		}
		if len(ws.Habits) != 0 {
			t.Errorf("A's week habits include B's: %+v", ws.Habits)
		}
	}
	if v, _ := settings.Get(ctx, a, "target_wake"); v == "09:45" {
		t.Errorf("A sees B's setting")
	}

	// --- A cannot change or delete B's things ---
	_, err = blocks.UpdateStatus(ctx, a, bBlock.ID, models.StatusDone, nil, "")
	notFound("block status", err)
	_, err = blocks.Move(ctx, a, bBlock.ID, now.Add(48*time.Hour), now.Add(49*time.Hour))
	notFound("block move", err)
	_, err = blocks.Start(ctx, a, bBlock.ID, now)
	notFound("block start", err)
	_, err = blocks.Stop(ctx, a, bBlock.ID, now)
	notFound("block stop", err)
	start := now.Add(-3 * time.Hour)
	_, err = blocks.SetActual(ctx, a, bBlock.ID, &start, nil, now)
	notFound("block set actual", err)
	edited := *bBlock
	edited.Title = "hijacked"
	edited.CategoryID, edited.TaskID = nil, nil
	notFound("block update", blocks.Update(ctx, a, &edited))
	notFound("block delete", blocks.Delete(ctx, a, bBlock.ID))

	_, err = tasks.SetStatus(ctx, a, bTask.ID, models.TaskDone, now)
	notFound("task status", err, models.ErrTaskNotFound)
	_, err = tasks.SetFocus(ctx, a, bTask.ID, &today)
	notFound("task focus", err, models.ErrTaskNotFound)
	_, err = tasks.Update(ctx, a, &models.Task{ID: bTask.ID, Title: "hijacked", Priority: 2})
	notFound("task update", err, models.ErrTaskNotFound)
	notFound("task delete", tasks.Delete(ctx, a, bTask.ID), models.ErrTaskNotFound)

	notFound("category update", cats.Update(ctx, a, &models.Category{ID: bCat.ID, Name: "hijacked", Color: "#000000", Type: "focus"}))
	notFound("category delete", cats.Delete(ctx, a, bCat.ID))
	notFound("template update", templates.Update(ctx, a, &models.Template{ID: bTpl.ID, Title: "x", Weekdays: []int{1}, StartTime: "09:00", EndTime: "10:00"}))
	notFound("template delete", templates.Delete(ctx, a, bTpl.ID))
	notFound("habit deactivate", habits.Deactivate(ctx, a, bHabit.ID))
	notFound("habit activate", habits.Activate(ctx, a, bHabit.ID))
	notFound("habit done", habits.SetDone(ctx, a, bHabit.ID, today, true))
	if err := push.Unsubscribe(ctx, a, "https://push.example/b"); err != nil {
		t.Fatal(err)
	}

	// --- A cannot point their own data at B's category or task ---
	aBlock := &models.Block{Title: "A block", CategoryID: &bCat.ID, StartAt: now.Add(time.Hour), EndAt: now.Add(2 * time.Hour), Status: models.StatusPlanned}
	notFound("block with B's category", blocks.Create(ctx, a, aBlock), models.ErrCategoryNotFound)
	aBlock.CategoryID, aBlock.TaskID = nil, &bTask.ID
	notFound("block with B's task", blocks.Create(ctx, a, aBlock), models.ErrTaskNotFound)
	_, err = tasks.Create(ctx, a, &models.Task{Title: "A task", Priority: 2, CategoryID: &bCat.ID})
	notFound("task with B's category", err, models.ErrCategoryNotFound)
	notFound("template with B's category", templates.Create(ctx, a, &models.Template{Title: "x", CategoryID: &bCat.ID, Weekdays: []int{1}, StartTime: "09:00", EndTime: "10:00"}), models.ErrCategoryNotFound)

	// --- Same per-person keys, different people ---
	if err := settings.Set(ctx, a, "target_wake", "06:00"); err != nil {
		t.Fatal(err)
	}
	sl := &models.SleepLog{Date: today, SleepAt: now.Add(-9 * time.Hour), WakeAt: now.Add(-time.Hour), Quality: 3}
	if err := sleep.Upsert(ctx, a, sl); err != nil {
		t.Fatalf("A sleep: %v", err)
	}
	if _, err := sleep.GetByDate(ctx, b, today); !errors.Is(err, repository.ErrNotFound) {
		t.Errorf("B sees A's sleep log: %v", err)
	}
	if err := reviews.CloseDay(ctx, a, &models.DailyReview{Date: today, Rating: 4}); err != nil {
		t.Fatalf("A review: %v", err)
	}
	if _, err := reviews.GetByDate(ctx, b, today); !errors.Is(err, repository.ErrNotFound) {
		t.Errorf("B sees A's review: %v", err)
	}

	// --- B's data is untouched ---
	got, err := blocks.GetByID(ctx, b, bBlock.ID)
	if err != nil || got.Title != "B block" || got.Status != models.StatusPlanned || got.MoveCount != 0 || got.ActualStartAt != nil {
		t.Errorf("B's block changed: %+v %v", got, err)
	}
	gotTask, err := tasks.GetByID(ctx, b, bTask.ID)
	if err != nil || gotTask.Title != "B task" || gotTask.Status != models.TaskOpen || gotTask.FocusDate != nil {
		t.Errorf("B's task changed: %+v %v", gotTask, err)
	}
	if c, err := cats.GetByID(ctx, b, bCat.ID); err != nil || c.Name != "B only" {
		t.Errorf("B's category changed: %+v %v", c, err)
	}
	if tpl, err := templates.GetByID(ctx, b, bTpl.ID); err != nil || tpl.Title != "B routine" {
		t.Errorf("B's template changed: %+v %v", tpl, err)
	}
	if hs, _ := habits.ListWithStatus(ctx, b, today); len(hs) != 1 || hs[0].Done {
		t.Errorf("B's habit changed: %+v", hs)
	}
	if v, _ := settings.Get(ctx, b, "target_wake"); v != "09:45" {
		t.Errorf("B's setting changed to %q", v)
	}
	if subs, _ := push.Subscriptions(ctx, b); len(subs) != 1 {
		t.Errorf("A removed B's device")
	}
}

// TestRunningBlockPerUser: starting a block stops only your own running block.
func TestRunningBlockPerUser(t *testing.T) {
	pool, cleanup := setupIsolatedTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	ub, err := repository.NewUserRepository(pool).Create(ctx, "partner", "", "hash", 0)
	if err != nil {
		t.Fatal(err)
	}
	blocks := repository.NewBlockRepository(pool)
	now := time.Now().UTC()
	mk := func(uid int64) int64 {
		bl := &models.Block{Title: "Work", StartAt: now.Add(-time.Hour), EndAt: now.Add(time.Hour), Status: models.StatusPlanned}
		if err := blocks.Create(ctx, uid, bl); err != nil {
			t.Fatal(err)
		}
		return bl.ID
	}
	aID, bID := mk(1), mk(ub.ID)
	if _, err := blocks.Start(ctx, ub.ID, bID, now); err != nil {
		t.Fatal(err)
	}
	if _, err := blocks.Start(ctx, 1, aID, now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	if r, _ := blocks.Running(ctx, ub.ID); r == nil || r.ID != bID {
		t.Errorf("A starting a block must not stop B's running block; B running = %+v", r)
	}
	if r, _ := blocks.Running(ctx, 1); r == nil || r.ID != aID {
		t.Errorf("expected A's block running, got %+v", r)
	}
}

func mustList[T any](t *testing.T, f func() ([]T, error)) []T {
	t.Helper()
	v, err := f()
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	return v
}

func mondayOf(t *testing.T, date string) string {
	t.Helper()
	d, err := time.ParseInLocation("2006-01-02", date, timezone.KolkataLocation)
	if err != nil {
		t.Fatal(err)
	}
	return d.AddDate(0, 0, -(models.TimeWeekdayToCadenceDay(d.Weekday()) - 1)).Format("2006-01-02")
}
