package notify

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	"cadence/internal/models"
	"cadence/internal/repository"
	"cadence/internal/timezone"
)

const (
	secretVAPIDPrivate = "vapid_private_key"
	secretVAPIDPublic  = "vapid_public_key"
	maxFailures        = 5
)

// Store is the database access the scheduler needs (implemented by repository.PushRepository).
type Store interface {
	UserIDs(ctx context.Context) ([]int64, error)
	Subscriptions(ctx context.Context, uid int64) ([]repository.PushSubscription, error)
	MarkDelivered(ctx context.Context, id int64) error
	MarkFailed(ctx context.Context, id int64, maxFailures int, reason string) error
	DeleteByID(ctx context.Context, id int64) error
	Claim(ctx context.Context, key string) (bool, error)
	PruneLog(ctx context.Context, olderThan time.Duration) error
	PlannedBlocksAround(ctx context.Context, uid int64, from, to time.Time) ([]models.Block, error)
	DayFacts(ctx context.Context, uid int64, date string, dayStart, dayEnd time.Time) (hasSleep, hasReview bool, unresolved, due, overdue int, err error)
}

// Settings returns a user's settings map.
type Settings interface {
	GetAll(ctx context.Context, uid int64) (map[string]string, error)
}

// TemplateApplier creates a user's blocks from their recurring templates for a week (idempotent, future blocks only).
type TemplateApplier interface {
	ApplyTemplates(ctx context.Context, uid int64, weekStartKolkata string, nowUTC time.Time) (int, error)
}

// Pusher delivers one encrypted message to one subscription and returns the push service's status code.
type Pusher interface {
	Push(ctx context.Context, sub repository.PushSubscription, payload []byte, ttl time.Duration) (int, error)
}

// Keys holds the VAPID key pair used to sign push requests.
type Keys struct {
	Public, Private string
}

// LoadOrCreateKeys returns the VAPID key pair, generating and storing it on first use.
func LoadOrCreateKeys(ctx context.Context, repo *repository.PushRepository) (Keys, error) {
	pub, okPub, err := repo.Secret(ctx, secretVAPIDPublic)
	if err != nil {
		return Keys{}, err
	}
	priv, okPriv, err := repo.Secret(ctx, secretVAPIDPrivate)
	if err != nil {
		return Keys{}, err
	}
	if okPub && okPriv {
		return Keys{Public: pub, Private: priv}, nil
	}
	newPriv, newPub, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		return Keys{}, err
	}
	// Store the private key first; whichever process wins the insert defines the pair.
	priv, err = repo.SetSecretIfAbsent(ctx, secretVAPIDPrivate, newPriv)
	if err != nil {
		return Keys{}, err
	}
	if priv != newPriv {
		// Another process created the pair concurrently; read its public key.
		pub, _, err = repo.Secret(ctx, secretVAPIDPublic)
		return Keys{Public: pub, Private: priv}, err
	}
	pub, err = repo.SetSecretIfAbsent(ctx, secretVAPIDPublic, newPub)
	return Keys{Public: pub, Private: priv}, err
}

// WebPusher sends through the real Web Push protocol.
type WebPusher struct {
	Keys       Keys
	Subscriber string // https URL of the app (VAPID "sub" claim)
	Client     *http.Client
}

func (w WebPusher) Push(ctx context.Context, sub repository.PushSubscription, payload []byte, ttl time.Duration) (int, error) {
	resp, err := webpush.SendNotificationWithContext(ctx, payload, &webpush.Subscription{
		Endpoint: sub.Endpoint,
		Keys:     webpush.Keys{P256dh: sub.P256dh, Auth: sub.Auth},
	}, &webpush.Options{
		HTTPClient:      w.Client,
		Subscriber:      w.Subscriber,
		VAPIDPublicKey:  w.Keys.Public,
		VAPIDPrivateKey: w.Keys.Private,
		TTL:             int(ttl.Seconds()),
		Urgency:         webpush.UrgencyHigh,
	})
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	return resp.StatusCode, nil
}

// Scheduler checks once a minute which reminders are due and sends each one once.
type Scheduler struct {
	Store     Store
	Settings  Settings
	Pusher    Pusher
	Templates TemplateApplier // optional: applies recurring templates once a day
	Now       func() time.Time
}

func (s *Scheduler) Run(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	lastPrune := time.Time{}
	for {
		now := s.now()
		if err := s.Tick(ctx, now); err != nil {
			log.Printf("reminders: %v", err)
		}
		if now.Sub(lastPrune) > 24*time.Hour {
			if err := s.Store.PruneLog(ctx, 30*24*time.Hour); err != nil {
				log.Printf("reminders: prune: %v", err)
			}
			lastPrune = now
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *Scheduler) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now().UTC()
}

// claimKey keeps each user's reminder log separate (day-based keys would otherwise collide).
func claimKey(uid int64, key string) string {
	return fmt.Sprintf("u%d:%s", uid, key)
}

// Tick runs, for every user, the once-a-day template application and the reminders due at this moment.
// One user's failure does not stop the others.
func (s *Scheduler) Tick(ctx context.Context, now time.Time) error {
	uids, err := s.Store.UserIDs(ctx)
	if err != nil {
		return err
	}
	var firstErr error
	for _, uid := range uids {
		if err := s.tickUser(ctx, uid, now); err != nil {
			log.Printf("reminders: user %d: %v", uid, err)
			if firstErr == nil {
				firstErr = err
			}
		}
	}
	return firstErr
}

func (s *Scheduler) tickUser(ctx context.Context, uid int64, now time.Time) error {
	settings, err := s.Settings.GetAll(ctx, uid)
	if err != nil {
		return err
	}
	today := timezone.FormatInKolkata(now, "2006-01-02")

	if s.Templates != nil && settings["auto_apply_templates"] != "false" {
		if err := s.applyTemplatesOnce(ctx, uid, today, now); err != nil {
			log.Printf("reminders: user %d: templates: %v", uid, err)
		}
	}

	subs, err := s.Store.Subscriptions(ctx, uid)
	if err != nil {
		return err
	}
	if len(subs) == 0 {
		return nil
	}
	prefs := ParsePrefs(settings)

	blocks, err := s.Store.PlannedBlocksAround(ctx, uid, now.Add(-endGrace), now.Add(prefs.Lead))
	if err != nil {
		return err
	}
	dayStart, dayEnd, err := timezone.DayBoundsKolkata(today)
	if err != nil {
		return err
	}
	hasSleep, hasReview, unresolved, due, overdue, err := s.Store.DayFacts(ctx, uid, today, dayStart, dayEnd)
	if err != nil {
		return err
	}

	for _, n := range Due(Snapshot{
		Now: now, Settings: settings, Blocks: blocks,
		HasSleepLog: hasSleep, HasReview: hasReview, UnresolvedToday: unresolved,
		TasksDueToday: due, TasksOverdue: overdue,
	}) {
		fresh, err := s.Store.Claim(ctx, claimKey(uid, n.Key))
		if err != nil {
			return err
		}
		if !fresh {
			continue
		}
		s.Send(ctx, subs, n)
	}
	return nil
}

// Delivery is the outcome of sending one notification to one device.
type Delivery struct {
	SubscriptionID int64  `json:"device_id"`
	OK             bool   `json:"ok"`
	Removed        bool   `json:"removed"` // the push service says the device is gone
	Error          string `json:"error,omitempty"`
}

// failureReason is a short, secret-free description of a failed push.
func failureReason(code int, err error) string {
	if err != nil {
		msg := strings.ToLower(err.Error())
		switch {
		case strings.Contains(msg, "deadline exceeded") || strings.Contains(msg, "timeout"):
			return "timeout"
		case strings.Contains(msg, "no such host"):
			return "push service not found"
		case strings.Contains(msg, "connection refused"):
			return "connection refused"
		}
		return "network error"
	}
	return fmt.Sprintf("push service answered %d", code)
}

// Send delivers one notification to every subscription, cleaning up dead ones and recording
// each outcome. It returns one Delivery per subscription.
func (s *Scheduler) Send(ctx context.Context, subs []repository.PushSubscription, n Notification) []Delivery {
	payload, err := json.Marshal(n)
	if err != nil {
		log.Printf("reminders: encode %s: %v", n.Key, err)
		return nil
	}
	out := make([]Delivery, 0, len(subs))
	for _, sub := range subs {
		code, err := s.Pusher.Push(ctx, sub, payload, 30*time.Minute)
		d := Delivery{SubscriptionID: sub.ID}
		switch {
		case err == nil && code >= 200 && code < 300:
			d.OK = true
			_ = s.Store.MarkDelivered(ctx, sub.ID)
		case code == http.StatusNotFound || code == http.StatusGone:
			// The browser unsubscribed or the subscription expired.
			d.Removed, d.Error = true, failureReason(code, nil)
			_ = s.Store.DeleteByID(ctx, sub.ID)
		default:
			d.Error = failureReason(code, err)
			log.Printf("reminders: push %s to subscription %d failed: status=%d err=%v", n.Key, sub.ID, code, err)
			_ = s.Store.MarkFailed(ctx, sub.ID, maxFailures, d.Error)
		}
		out = append(out, d)
	}
	return out
}

// Delivered counts successful deliveries.
func Delivered(ds []Delivery) int {
	n := 0
	for _, d := range ds {
		if d.OK {
			n++
		}
	}
	return n
}

// applyTemplatesOnce applies recurring templates to this week and next week, once per IST day.
// Applying is idempotent and only creates future blocks; deleted occurrences stay deleted.
func (s *Scheduler) applyTemplatesOnce(ctx context.Context, uid int64, today string, now time.Time) error {
	fresh, err := s.Store.Claim(ctx, claimKey(uid, "templates:"+today))
	if err != nil || !fresh {
		return err
	}
	day, err := time.ParseInLocation("2006-01-02", today, timezone.KolkataLocation)
	if err != nil {
		return err
	}
	monday := day.AddDate(0, 0, -(models.TimeWeekdayToCadenceDay(day.Weekday()) - 1))
	for _, week := range []time.Time{monday, monday.AddDate(0, 0, 7)} {
		if _, err := s.Templates.ApplyTemplates(ctx, uid, week.Format("2006-01-02"), now); err != nil {
			return err
		}
	}
	return nil
}
