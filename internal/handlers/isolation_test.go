package handlers_test

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"cadence/internal/auth"
	"cadence/internal/handlers"
	"cadence/internal/models"
	"cadence/internal/repository"
)

// TestEndpointsRespectSignedInUser: a request signed in as the partner gets 404 for the
// owner's block, and the block is unchanged.
func TestEndpointsRespectSignedInUser(t *testing.T) {
	pool, cleanup := setupBlocksTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()

	partner, err := repository.NewUserRepository(pool).Create(ctx, "partner", "", "hash", 0)
	if err != nil {
		t.Fatal(err)
	}
	blocks := repository.NewBlockRepository(pool)
	h := handlers.NewBlockHandler(blocks, repository.NewSettingsRepository(pool))
	now := time.Now().UTC()
	owned := &models.Block{Title: "Owner block", StartAt: now.Add(-2 * time.Hour), EndAt: now.Add(-time.Hour), Status: models.StatusPlanned}
	if err := blocks.Create(ctx, 1, owned); err != nil {
		t.Fatal(err)
	}

	asPartner := func(method, path, body string) *http.Request {
		r := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		r.SetPathValue("id", fmt.Sprintf("%d", owned.ID))
		return r.WithContext(auth.WithUserID(r.Context(), partner.ID))
	}

	rr := httptest.NewRecorder()
	h.UpdateStatus(rr, asPartner(http.MethodPatch, "/api/blocks/x/status", `{"status":"done"}`))
	if rr.Code != http.StatusNotFound {
		t.Errorf("partner status change: expected 404, got %d", rr.Code)
	}
	rr = httptest.NewRecorder()
	h.Delete(rr, asPartner(http.MethodDelete, "/api/blocks/x", ""))
	if rr.Code != http.StatusNotFound {
		t.Errorf("partner delete: expected 404, got %d", rr.Code)
	}

	got, err := blocks.GetByID(ctx, 1, owned.ID)
	if err != nil || got.Status != models.StatusPlanned {
		t.Errorf("owner's block changed: %+v %v", got, err)
	}
}
