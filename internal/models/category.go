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

type Category struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	Color     string    `json:"color"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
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
	return nil
}
