package notify

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
)

type fakeStore struct {
	subs      []repository.PushSubscription
	claimed   map[string]bool
	blocks    []models.Block
	deleted   []int64
	failed    []int64
	delivered []int64
	hasSleep  bool
	reasons   map[int64]string
	users     []int64        // defaults to just user 1
	asked     map[int64]bool // users whose blocks/facts were read
}

func (f *fakeStore) UserIDs(context.Context) ([]int64, error) {
	if f.users == nil {
		return []int64{1}, nil
	}
	return f.users, nil
}

// subs belong to user 1; other users have no devices.
func (f *fakeStore) Subscriptions(_ context.Context, uid int64) ([]repository.PushSubscription, error) {
	if uid != 1 {
		return nil, nil
	}
	return f.subs, nil
}
func (f *fakeStore) MarkDelivered(_ context.Context, id int64) error {
	f.delivered = append(f.delivered, id)
	return nil
}
func (f *fakeStore) MarkFailed(_ context.Context, id int64, _ int, reason string) error {
	f.failed = append(f.failed, id)
	if f.reasons == nil {
		f.reasons = map[int64]string{}
	}
	f.reasons[id] = reason
	return nil
}
func (f *fakeStore) DeleteByID(_ context.Context, id int64) error {
	f.deleted = append(f.deleted, id)
	return nil
}
func (f *fakeStore) Claim(_ context.Context, key string) (bool, error) {
	if f.claimed[key] {
		return false, nil
	}
	f.claimed[key] = true
	return true, nil
}
func (f *fakeStore) PruneLog(context.Context, time.Duration) error { return nil }
func (f *fakeStore) PlannedBlocksAround(_ context.Context, uid int64, _, _ time.Time) ([]models.Block, error) {
	if f.asked == nil {
		f.asked = map[int64]bool{}
	}
	f.asked[uid] = true
	return f.blocks, nil
}
func (f *fakeStore) DayFacts(_ context.Context, uid int64, _ string, _, _ time.Time) (bool, bool, int, int, int, error) {
	return f.hasSleep, false, 0, 0, 0, nil
}

type fakeSettings map[string]string

func (s fakeSettings) GetAll(context.Context, int64) (map[string]string, error) { return s, nil }

type fakePusher struct {
	codes    map[int64]int
	errs     map[int64]error
	payloads [][]byte
}

func (p *fakePusher) Push(_ context.Context, sub repository.PushSubscription, payload []byte, _ time.Duration) (int, error) {
	p.payloads = append(p.payloads, payload)
	if err := p.errs[sub.ID]; err != nil {
		return 0, err
	}
	if c, ok := p.codes[sub.ID]; ok {
		return c, nil
	}
	return 201, nil
}

func TestTickSendsOnceAndCleansUp(t *testing.T) {
	now := ist(t, "2026-11-23 13:57")
	store := &fakeStore{
		subs: []repository.PushSubscription{
			{ID: 1, Endpoint: "https://push.example/a"},
			{ID: 2, Endpoint: "https://push.example/gone"},
			{ID: 3, Endpoint: "https://push.example/flaky"},
		},
		claimed:  map[string]bool{},
		blocks:   []models.Block{block(5, "DSA", ist(t, "2026-11-23 14:00"), ist(t, "2026-11-23 15:00"))},
		hasSleep: true,
	}
	pusher := &fakePusher{codes: map[int64]int{2: 410}, errs: map[int64]error{3: errors.New("timeout")}}
	s := &Scheduler{Store: store, Settings: fakeSettings(defaults()), Pusher: pusher}

	if err := s.Tick(context.Background(), now); err != nil {
		t.Fatalf("tick: %v", err)
	}
	if len(pusher.payloads) != 3 {
		t.Fatalf("expected one push per device, got %d", len(pusher.payloads))
	}
	var n Notification
	if err := json.Unmarshal(pusher.payloads[0], &n); err != nil || n.Title != "Starts at 14:00" || n.BlockID != 5 {
		t.Errorf("payload = %s err=%v", pusher.payloads[0], err)
	}
	if len(store.delivered) != 1 || store.delivered[0] != 1 {
		t.Errorf("delivered = %v, want [1]", store.delivered)
	}
	if len(store.deleted) != 1 || store.deleted[0] != 2 {
		t.Errorf("deleted = %v, want [2] (410 Gone)", store.deleted)
	}
	if len(store.failed) != 1 || store.failed[0] != 3 {
		t.Errorf("failed = %v, want [3]", store.failed)
	}
	if store.reasons[3] != "timeout" {
		t.Errorf("failure reason = %q, want timeout", store.reasons[3])
	}

	// The same reminder is never sent twice.
	if err := s.Tick(context.Background(), now.Add(time.Minute)); err != nil {
		t.Fatalf("second tick: %v", err)
	}
	if len(pusher.payloads) != 3 {
		t.Errorf("reminder re-sent: %d pushes", len(pusher.payloads))
	}
}

func TestTickWithoutDevicesDoesNothing(t *testing.T) {
	store := &fakeStore{claimed: map[string]bool{}, blocks: []models.Block{
		block(5, "DSA", ist(t, "2026-11-23 14:00"), ist(t, "2026-11-23 15:00")),
	}}
	pusher := &fakePusher{}
	s := &Scheduler{Store: store, Settings: fakeSettings(defaults()), Pusher: pusher}
	if err := s.Tick(context.Background(), ist(t, "2026-11-23 13:57")); err != nil {
		t.Fatalf("tick: %v", err)
	}
	if len(pusher.payloads) != 0 || len(store.claimed) != 0 {
		t.Errorf("nothing should be claimed or sent without devices")
	}
}

type fakeApplier struct {
	weeks []string
	users []int64
}

func (a *fakeApplier) ApplyTemplates(_ context.Context, uid int64, week string, _ time.Time) (int, error) {
	a.weeks = append(a.weeks, week)
	a.users = append(a.users, uid)
	return 0, nil
}

func TestTemplatesAppliedOncePerDayWithoutDevices(t *testing.T) {
	store := &fakeStore{claimed: map[string]bool{}}
	applier := &fakeApplier{}
	s := &Scheduler{Store: store, Settings: fakeSettings(defaults()), Pusher: &fakePusher{}, Templates: applier}

	// Wednesday 25 Nov 2026: this week starts Mon 23 Nov, next week Mon 30 Nov.
	for _, at := range []string{"2026-11-25 00:01", "2026-11-25 09:00", "2026-11-25 23:59"} {
		if err := s.Tick(context.Background(), ist(t, at)); err != nil {
			t.Fatalf("tick: %v", err)
		}
	}
	if len(applier.weeks) != 2 || applier.weeks[0] != "2026-11-23" || applier.weeks[1] != "2026-11-30" {
		t.Fatalf("applied weeks = %v, want [2026-11-23 2026-11-30] once", applier.weeks)
	}
	if err := s.Tick(context.Background(), ist(t, "2026-11-26 00:01")); err != nil {
		t.Fatalf("tick: %v", err)
	}
	if len(applier.weeks) != 4 {
		t.Errorf("expected another application on the next day, got %v", applier.weeks)
	}

	off := defaults()
	off["auto_apply_templates"] = "false"
	applier2 := &fakeApplier{}
	s2 := &Scheduler{Store: &fakeStore{claimed: map[string]bool{}}, Settings: fakeSettings(off), Pusher: &fakePusher{}, Templates: applier2}
	_ = s2.Tick(context.Background(), ist(t, "2026-11-25 09:00"))
	if len(applier2.weeks) != 0 {
		t.Errorf("auto-apply disabled, but applied %v", applier2.weeks)
	}
}

func TestTickRunsPerUser(t *testing.T) {
	now := ist(t, "2026-11-23 13:57")
	store := &fakeStore{
		users:    []int64{1, 2},
		subs:     []repository.PushSubscription{{ID: 1, Endpoint: "https://push.example/a"}},
		claimed:  map[string]bool{},
		blocks:   []models.Block{block(5, "DSA", ist(t, "2026-11-23 14:00"), ist(t, "2026-11-23 15:00"))},
		hasSleep: true,
	}
	applier := &fakeApplier{}
	pusher := &fakePusher{}
	s := &Scheduler{Store: store, Settings: fakeSettings(defaults()), Pusher: pusher, Templates: applier}

	if err := s.Tick(context.Background(), now); err != nil {
		t.Fatalf("tick: %v", err)
	}
	// Templates are applied for each user, two weeks each.
	if len(applier.users) != 4 || applier.users[0] != 1 || applier.users[2] != 2 {
		t.Errorf("templates applied for users %v, want [1 1 2 2]", applier.users)
	}
	if !store.claimed["u1:templates:2026-11-23"] || !store.claimed["u2:templates:2026-11-23"] {
		t.Errorf("expected per-user template claims, got %v", store.claimed)
	}
	// Only user 1 has a device: their reminder is claimed under their own key; user 2's
	// blocks are never even read because nothing could be delivered.
	if len(pusher.payloads) != 1 {
		t.Fatalf("expected one push (user 1's device), got %d", len(pusher.payloads))
	}
	for key := range store.claimed {
		if !strings.HasPrefix(key, "u1:") && !strings.HasPrefix(key, "u2:templates:") {
			t.Errorf("unexpected claim key %q", key)
		}
	}
	if store.asked[2] {
		t.Errorf("user 2 has no devices; their blocks should not be loaded")
	}
}

func TestFailureReason(t *testing.T) {
	cases := []struct {
		code int
		err  error
		want string
	}{
		{500, nil, "push service answered 500"},
		{0, errors.New("Post \"https://x\": context deadline exceeded"), "timeout"},
		{0, errors.New("dial tcp: lookup x: no such host"), "push service not found"},
		{0, errors.New("something odd"), "network error"},
	}
	for _, c := range cases {
		if got := failureReason(c.code, c.err); got != c.want {
			t.Errorf("failureReason(%d, %v) = %q, want %q", c.code, c.err, got, c.want)
		}
	}
}
