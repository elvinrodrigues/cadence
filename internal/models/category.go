package models

import (
	"errors"
	"regexp"
	"strings"
	"time"
)

// hexColorPattern accepts #rgb or #rrggbb. Colours are rendered into style
// attributes in the UI, so anything else is rejected.
var hexColorPattern = regexp.MustCompile(`^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$`)

// Category types. Every metric (focus hours, accounted time, reviews) is computed from the type.
const (
	CategoryFocus     = "focus"
	CategoryEssential = "essential"
	CategoryLeisure   = "leisure"
	CategoryWaste     = "waste"
	CategorySocial    = "social"
	CategoryRest      = "rest"
)

var ValidCategoryTypes = map[string]bool{
	CategoryFocus:     true,
	CategoryEssential: true,
	CategoryLeisure:   true,
	CategoryWaste:     true,
	CategorySocial:    true,
	CategoryRest:      true,
}

type Category struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	Type      string `json:"type"`
	Private   bool   `json:"private"`
	Archived  bool   `json:"archived"`
	SortOrder int    `json:"sort_order"`
	// WeeklyTargetMin is the weekly time goal in minutes (nil = none). Set via its own endpoint,
	// so editing a category never clears it.
	WeeklyTargetMin *int      `json:"weekly_target_min"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
}

func (c *Category) Validate() error {
	c.Name = strings.TrimSpace(c.Name)
	c.Color = strings.TrimSpace(c.Color)

	if c.Name == "" {
		return errors.New("category name cannot be empty")
	}
	if c.Color == "" {
		return errors.New("category color cannot be empty")
	}
	if !hexColorPattern.MatchString(c.Color) {
		return errors.New("category color must be a hex colour like #3b82f6")
	}
	if len(c.Name) > 100 {
		return errors.New("category name must be at most 100 characters")
	}
	c.Type = strings.TrimSpace(c.Type)
	if c.Type == "" {
		c.Type = CategoryFocus
	}
	if !ValidCategoryTypes[c.Type] {
		return errors.New("category type must be one of focus, essential, leisure, waste, social, rest")
	}
	return nil
}
