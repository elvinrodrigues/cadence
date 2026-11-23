package notify

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"cadence/internal/models"
	"cadence/internal/repository"
)

func TestReactionNotificationHidesPrivateTitles(t *testing.T) {
	start := ist(t, "2026-11-23 10:00")
	b := &models.Block{ID: 7, Title: "Call with doctor", StartAt: start}
	n := ReactionNotification("Felicia", "fire", b)
	if n.Title != "Felicia 🔥" || n.Body != "Reacted to your Call with doctor block" || n.URL != "/?date=2026-11-23" {
		t.Errorf("unexpected notification: %+v", n)
	}
	private, cat := true, "Health"
	b.CategoryPrivate, b.CategoryName = &private, &cat
	if n := ReactionNotification("Felicia", "heart", b); n.Body != "Reacted to your Health block" {
		t.Errorf("private block title leaked: %q", n.Body)
	}
}

func TestNotifyReaction(t *testing.T) {
	b := &models.Block{ID: 7, Title: "DSA", StartAt: ist(t, "2026-11-23 10:00")}
	newSched := func(settings fakeSettings, at string) (*Scheduler, *fakePusher) {
		pusher := &fakePusher{}
		now := ist(t, at)
		return &Scheduler{
			Store:    &fakeStore{subs: []repository.PushSubscription{{ID: 1}}, claimed: map[string]bool{}},
			Settings: settings,
			Pusher:   pusher,
			Now:      func() time.Time { return now },
		}, pusher
	}
	ctx := context.Background()

	s, p := newSched(fakeSettings{}, "2026-11-23 12:00")
	s.NotifyReaction(ctx, 1, "Felicia", "fire", b)
	s.NotifyReaction(ctx, 1, "Felicia", "fire", b) // toggled off and on again: not sent twice
	if len(p.payloads) != 1 {
		t.Fatalf("expected 1 push, got %d", len(p.payloads))
	}
	var got map[string]any
	_ = json.Unmarshal(p.payloads[0], &got)
	if got["title"] != "Felicia 🔥" {
		t.Errorf("payload: %v", got)
	}
	s.NotifyReaction(ctx, 1, "Felicia", "heart", b) // a different emoji is news
	if len(p.payloads) != 2 {
		t.Errorf("expected a push for a new emoji, got %d", len(p.payloads))
	}

	if s, p := newSched(fakeSettings{"notify_reactions": "false"}, "2026-11-23 12:00"); true {
		s.NotifyReaction(ctx, 1, "Felicia", "fire", b)
		if len(p.payloads) != 0 {
			t.Errorf("sent although reaction notifications are off")
		}
	}
	if s, p := newSched(fakeSettings{"quiet_start": "23:00", "quiet_end": "07:00"}, "2026-11-23 23:30"); true {
		s.NotifyReaction(ctx, 1, "Felicia", "fire", b)
		if len(p.payloads) != 0 {
			t.Errorf("sent during quiet hours")
		}
	}
}
