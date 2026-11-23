package notify

import (
	"context"
	"fmt"
	"log"

	"cadence/internal/models"
	"cadence/internal/timezone"
)

// ReactionNotification builds the push sent to a block's owner when their partner reacts.
// Private categories show only the category name, like everywhere else the partner is involved.
func ReactionNotification(reactorName, emoji string, b *models.Block) Notification {
	name := b.Title
	if b.CategoryPrivate != nil && *b.CategoryPrivate {
		name = "Private"
		if b.CategoryName != nil && *b.CategoryName != "" {
			name = *b.CategoryName
		}
	}
	date := timezone.FormatInKolkata(b.StartAt, "2006-01-02")
	return Notification{
		Key:   fmt.Sprintf("react:%d:%s", b.ID, emoji),
		Title: fmt.Sprintf("%s %s", reactorName, models.ReactionEmojis[emoji]),
		Body:  fmt.Sprintf("Reacted to your %s block", name),
		URL:   "/?date=" + date,
		Tag:   fmt.Sprintf("react-%d", b.ID),
	}
}

// NotifyReaction pushes a reaction to the block owner's devices, unless they turned reaction
// notifications off or it is their quiet hours. Each block+emoji is sent at most once, so
// toggling a reaction can't spam. Errors are logged, never returned: the reaction is saved anyway.
func (s *Scheduler) NotifyReaction(ctx context.Context, ownerID int64, reactorName, emoji string, b *models.Block) {
	settings, err := s.Settings.GetAll(ctx, ownerID)
	if err != nil {
		log.Printf("reactions: settings for user %d: %v", ownerID, err)
		return
	}
	if settings["notify_reactions"] == "false" {
		return
	}
	local := s.now().In(timezone.KolkataLocation)
	if ParsePrefs(settings).InQuietHours(local.Hour()*60 + local.Minute()) {
		return
	}
	subs, err := s.Store.Subscriptions(ctx, ownerID)
	if err != nil || len(subs) == 0 {
		return
	}
	n := ReactionNotification(reactorName, emoji, b)
	fresh, err := s.Store.Claim(ctx, claimKey(ownerID, n.Key))
	if err != nil || !fresh {
		return
	}
	s.Send(ctx, subs, n)
}
