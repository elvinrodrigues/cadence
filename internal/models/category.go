package models

import (
	"errors"
	"strings"
	"time"
)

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
	return nil
}
