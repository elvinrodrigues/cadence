package review

import (
	"encoding/json"
	"strings"
	"testing"

	"cadence/internal/models"
)

func TestExportHidesPrivateCategories(t *testing.T) {
	yes, no := true, false
	health, dsa, essential, focus := "Health", "DSA", "essential", "focus"
	reason := "tired"
	blocks := []models.Block{
		{Title: "Therapy session", Note: "talk about X", SkipNote: "felt low", SkipReason: &reason, Status: "skipped", Kind: "planned",
			CategoryName: &health, CategoryType: &essential, CategoryPrivate: &yes,
			StartAt: at(t, "2026-11-23 18:00"), EndAt: at(t, "2026-11-23 19:00")},
		{Title: "Graphs", Note: "BFS", Status: "done", Kind: "planned", CategoryName: &dsa, CategoryType: &focus, CategoryPrivate: &no,
			StartAt: at(t, "2026-11-23 09:00"), EndAt: at(t, "2026-11-23 10:30")},
	}
	ws := &models.WeekSummary{ByCategory: []models.CategoryMinutes{{Name: "Health", Private: true}, {Name: "DSA"}}}
	targets := &models.WeekTargets{Targets: []models.TargetProgress{{Name: "Health", Private: true}}}

	ex := NewExport("Elvin", ws, targets, blocks, nil)
	raw, _ := json.Marshal(ex)
	for _, leak := range []string{"Therapy", "talk about X", "felt low", `"Health"`} {
		if strings.Contains(string(raw), leak) {
			t.Errorf("export leaks %q: %s", leak, raw)
		}
	}
	p := ex.Blocks[0]
	if p.Title != "Private" || p.Category != "Private" || p.Type != "essential" || p.Minutes != 60 || p.Start != "18:00" || p.SkipReason == nil {
		t.Errorf("private block = %+v", p)
	}
	g := ex.Blocks[1]
	if g.Title != "Graphs" || g.Note != "BFS" || g.Category != "DSA" || g.Minutes != 90 || g.Date != "2026-11-23" {
		t.Errorf("normal block = %+v", g)
	}
}
