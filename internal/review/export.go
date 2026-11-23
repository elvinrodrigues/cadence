package review

import (
	"math"
	"time"

	"cadence/internal/models"
	"cadence/internal/timezone"
)

// Export is what `cadence export` prints for the /weekly-review command in Claude Code.
// Private categories are reduced to "Private" + type + duration: no names, titles or notes.
type Export struct {
	Note           string              `json:"note"`
	User           string              `json:"user"`
	Week           *models.WeekSummary `json:"week"`
	Targets        *models.WeekTargets `json:"targets"`
	Blocks         []ExportBlock       `json:"blocks"`
	PreviousReview *models.AIReview    `json:"previous_review"`
}

// ExportBlock is one block of the week, in IST.
type ExportBlock struct {
	Date        string  `json:"date"`
	Start       string  `json:"start"`
	End         string  `json:"end"`
	Minutes     int     `json:"minutes"`
	Title       string  `json:"title"`
	Category    string  `json:"category"`
	Type        string  `json:"type"`
	Kind        string  `json:"kind"`
	Status      string  `json:"status"`
	SkipReason  *string `json:"skip_reason,omitempty"`
	SkipNote    string  `json:"skip_note,omitempty"`
	Note        string  `json:"note,omitempty"`
	ActualStart *string `json:"actual_start,omitempty"`
	ActualEnd   *string `json:"actual_end,omitempty"`
	MoveCount   int     `json:"move_count"`
}

const exportNote = "Cadence weekly export. Times are IST. Categories marked private are reduced to type and duration."

// ExportBlocks converts the week's blocks, hiding everything personal in private categories.
func ExportBlocks(blocks []models.Block) []ExportBlock {
	out := make([]ExportBlock, 0, len(blocks))
	hm := func(t time.Time) string { return timezone.FormatInKolkata(t, "15:04") }
	for _, b := range blocks {
		e := ExportBlock{
			Date:       timezone.FormatInKolkata(b.StartAt, "2006-01-02"),
			Start:      hm(b.StartAt),
			End:        hm(b.EndAt),
			Minutes:    int(math.Round(b.EndAt.Sub(b.StartAt).Minutes())),
			Title:      b.Title,
			Category:   "General",
			Type:       "focus",
			Kind:       b.Kind,
			Status:     b.Status,
			SkipReason: b.SkipReason,
			SkipNote:   b.SkipNote,
			Note:       b.Note,
			MoveCount:  b.MoveCount,
		}
		if b.CategoryName != nil {
			e.Category = *b.CategoryName
		}
		if b.CategoryType != nil && *b.CategoryType != "" {
			e.Type = *b.CategoryType
		}
		if b.ActualStartAt != nil {
			s := hm(*b.ActualStartAt)
			e.ActualStart = &s
		}
		if b.ActualEndAt != nil {
			s := hm(*b.ActualEndAt)
			e.ActualEnd = &s
		}
		if b.CategoryPrivate != nil && *b.CategoryPrivate {
			e.Title, e.Category, e.Note, e.SkipNote = "Private", "Private", "", ""
		}
		out = append(out, e)
	}
	return out
}

// RedactSummary hides private category names in the week summary's per-category list.
func RedactSummary(ws *models.WeekSummary) {
	for i := range ws.ByCategory {
		if ws.ByCategory[i].Private {
			ws.ByCategory[i].Name = "Private"
		}
	}
}

// RedactTargets hides private category names in weekly targets.
func RedactTargets(t *models.WeekTargets) {
	if t == nil {
		return
	}
	for i := range t.Targets {
		if t.Targets[i].Private {
			t.Targets[i].Name = "Private"
		}
	}
}

// NewExport assembles the export.
func NewExport(user string, ws *models.WeekSummary, targets *models.WeekTargets, blocks []models.Block, previous *models.AIReview) Export {
	RedactSummary(ws)
	RedactTargets(targets)
	return Export{Note: exportNote, User: user, Week: ws, Targets: targets, Blocks: ExportBlocks(blocks), PreviousReview: previous}
}
