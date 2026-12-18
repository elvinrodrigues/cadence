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

type viewerKey struct{}

// WithPartnerView marks a request as the signed-in user (viewerID) reading their partner's
// data read-only; UserID then returns the partner.
func WithPartnerView(ctx context.Context, viewerID, partnerID int64) context.Context {
	return context.WithValue(WithUserID(ctx, partnerID), viewerKey{}, viewerID)
}

// IsPartnerView reports whether the request is a read-only view of the partner's data.
func IsPartnerView(ctx context.Context) bool {
	id, _ := ctx.Value(viewerKey{}).(int64)
	return id != 0
}

// ViewerID returns the signed-in user: the viewer in partner view, otherwise UserID.
func ViewerID(ctx context.Context) int64 {
	if id, _ := ctx.Value(viewerKey{}).(int64); id != 0 {
		return id
	}
	return UserID(ctx)
}

type sessionCSRFKey struct{}
type sessionTokenKey struct{}
type demoKey struct{}

// WithSessionSecurity attaches the active session's token hash and CSRF token hash to the context.
func WithSessionSecurity(ctx context.Context, tokenHash, csrfHash string) context.Context {
	ctx = context.WithValue(ctx, sessionTokenKey{}, tokenHash)
	return context.WithValue(ctx, sessionCSRFKey{}, csrfHash)
}

// SessionTokenHash returns the current session's SHA-256 token hash, if attached.
func SessionTokenHash(ctx context.Context) string {
	h, _ := ctx.Value(sessionTokenKey{}).(string)
	return h
}

// SessionCSRFHash returns the active session's SHA-256 CSRF token hash, if attached.
func SessionCSRFHash(ctx context.Context) string {
	h, _ := ctx.Value(sessionCSRFKey{}).(string)
	return h
}

// WithDemo marks whether the active session belongs to a temporary demo account.
func WithDemo(ctx context.Context, isDemo bool) context.Context {
	return context.WithValue(ctx, demoKey{}, isDemo)
}

// IsDemo reports whether the active request is running inside a demo visitor session.
func IsDemo(ctx context.Context) bool {
	v, _ := ctx.Value(demoKey{}).(bool)
	return v
}
