package models

import "time"

// Reaction is one person's reaction to a block (their partner's finished block).
type Reaction struct {
	UserID    int64     `json:"user_id"`
	Emoji     string    `json:"emoji"`
	CreatedAt time.Time `json:"created_at"`
}

// ReactionEmojis maps the stored reaction keys to the emoji shown.
var ReactionEmojis = map[string]string{
	"clap":   "👏",
	"fire":   "🔥",
	"muscle": "💪",
	"heart":  "❤️",
}
