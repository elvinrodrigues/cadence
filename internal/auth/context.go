// Package auth carries the signed-in user through a request.
package auth

import "context"

type ctxKey struct{}

// WithUserID returns a context carrying the signed-in user's id.
func WithUserID(ctx context.Context, userID int64) context.Context {
	return context.WithValue(ctx, ctxKey{}, userID)
}

// UserID returns the signed-in user's id, or 0 when the request is not authenticated.
func UserID(ctx context.Context) int64 {
	id, _ := ctx.Value(ctxKey{}).(int64)
	return id
}
