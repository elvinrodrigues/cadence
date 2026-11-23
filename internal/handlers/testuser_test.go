package handlers_test

import (
	"net/http"

	"cadence/internal/auth"
)

// asOwner signs a test request in as user 1 (the original owner), as the auth middleware would.
func asOwner(r *http.Request) *http.Request {
	return r.WithContext(auth.WithUserID(r.Context(), 1))
}
