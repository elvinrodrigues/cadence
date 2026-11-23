package repository

import (
	"context"
	"fmt"
	"time"

	"cadence/internal/models"
	"cadence/internal/timezone"
)

// minutesExpr is a block's planned length in minutes.
const minutesExpr = `EXTRACT(EPOCH FROM (b.end_at - b.start_at)) / 60`

// WeekSummary aggregates one Monday–Sunday week (IST). monday must be a Monday (YYYY-MM-DD).
func (r *ReviewRepository) WeekSummary(ctx context.Context, uid int64, monday string, now time.Time) (*models.WeekSummary, error) {
	start, _, err := timezone.DayBoundsKolkata(monday)
	if err != nil {
		return nil, err
	}
	end := start.AddDate(0, 0, 7)
	sunday := start.AddDate(0, 0, 6).In(timezone.KolkataLocation).Format("2006-01-02")
	today := timezone.FormatInKolkata(now, "2006-01-02")

	ws := &models.WeekSummary{
		WeekStart: monday, WeekEnd: sunday,
		ByType: []models.TypeMinutes{}, ByCategory: []models.CategoryMinutes{},
		SkipReasons: map[string]int{}, Days: []models.DayReviewLine{},
	}

	// Minutes by category type.
	rows, err := r.pool.Query(ctx, `
		SELECT COALESCE(c.type, 'focus') AS t,
		       ROUND(COALESCE(SUM(`+minutesExpr+`) FILTER (WHERE b.kind = 'planned'), 0))::int,
		       ROUND(COALESCE(SUM(CASE WHEN b.kind = 'planned' AND b.status = 'done' THEN `+minutesExpr+`
		                               WHEN b.kind = 'planned' AND b.status = 'partial' THEN `+minutesExpr+` / 2
		                               ELSE 0 END), 0))::int,
		       ROUND(COALESCE(SUM(`+minutesExpr+`) FILTER (WHERE b.kind = 'logged'), 0))::int,
		       ROUND(COALESCE(SUM(`+minutesExpr+`) FILTER (WHERE b.status = 'skipped'), 0))::int
		FROM blocks b
		LEFT JOIN categories c ON c.id = b.category_id
		WHERE b.start_at >= $1 AND b.start_at < $2 AND b.user_id = $3
		GROUP BY 1
		ORDER BY 1`, start, end, uid)
	if err != nil {
		return nil, fmt.Errorf("week by type: %w", err)
	}
	for rows.Next() {
		var t models.TypeMinutes
		if err := rows.Scan(&t.Type, &t.PlannedMin, &t.DoneMin, &t.LoggedMin, &t.SkippedMin); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan week by type: %w", err)
		}
		ws.ByType = append(ws.ByType, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Minutes by category.
	rows, err = r.pool.Query(ctx, `
		SELECT c.id, COALESCE(c.name, 'General'), COALESCE(c.color, '#6366f1'), COALESCE(c.type, 'focus'),
		       COALESCE(c.private, false),
		       ROUND(COALESCE(SUM(`+minutesExpr+`) FILTER (WHERE b.kind = 'planned'), 0))::int,
		       ROUND(COALESCE(SUM(CASE WHEN b.kind = 'planned' AND b.status = 'done' THEN `+minutesExpr+`
		                               WHEN b.kind = 'planned' AND b.status = 'partial' THEN `+minutesExpr+` / 2
		                               ELSE 0 END), 0))::int,
		       ROUND(COALESCE(SUM(`+minutesExpr+`) FILTER (WHERE b.kind = 'logged'), 0))::int
		FROM blocks b
		LEFT JOIN categories c ON c.id = b.category_id
		WHERE b.start_at >= $1 AND b.start_at < $2 AND b.user_id = $3
		GROUP BY c.id, c.name, c.color, c.type, c.private
		ORDER BY 7 DESC, 6 DESC`, start, end, uid)
	if err != nil {
		return nil, fmt.Errorf("week by category: %w", err)
	}
	for rows.Next() {
		var c models.CategoryMinutes
		if err := rows.Scan(&c.CategoryID, &c.Name, &c.Color, &c.Type, &c.Private, &c.PlannedMin, &c.DoneMin, &c.LoggedMin); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan week by category: %w", err)
		}
		ws.ByCategory = append(ws.ByCategory, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Outcomes, planned vs actual.
	var avgDelay *float64
	err = r.pool.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE b.kind = 'planned'),
			COUNT(*) FILTER (WHERE b.kind = 'planned' AND b.status = 'done'),
			COUNT(*) FILTER (WHERE b.kind = 'planned' AND b.status = 'partial'),
			COUNT(*) FILTER (WHERE b.kind = 'planned' AND b.status = 'skipped'),
			COUNT(*) FILTER (WHERE b.kind = 'planned' AND b.status = 'planned' AND b.end_at <= $3),
			COUNT(*) FILTER (WHERE b.kind = 'planned' AND b.status = 'planned' AND b.end_at > $3),
			COUNT(*) FILTER (WHERE b.kind = 'logged'),
			COUNT(*) FILTER (WHERE b.actual_end_at IS NOT NULL),
			ROUND(COALESCE(SUM(`+minutesExpr+`) FILTER (WHERE b.actual_end_at IS NOT NULL), 0))::int,
			ROUND(COALESCE(SUM(EXTRACT(EPOCH FROM (b.actual_end_at - b.actual_start_at)) / 60)
			      FILTER (WHERE b.actual_end_at IS NOT NULL), 0))::int,
			ROUND((AVG(EXTRACT(EPOCH FROM (b.actual_start_at - b.start_at)) / 60)
			      FILTER (WHERE b.actual_start_at IS NOT NULL))::numeric, 1)::float8
		FROM blocks b
		WHERE b.start_at >= $1 AND b.start_at < $2 AND b.user_id = $4`, start, end, now.UTC(), uid,
	).Scan(&ws.Blocks.Planned, &ws.Blocks.Done, &ws.Blocks.Partial, &ws.Blocks.Skipped,
		&ws.Blocks.Unresolved, &ws.Blocks.Upcoming, &ws.Blocks.Logged,
		&ws.Actual.TrackedBlocks, &ws.Actual.PlannedMin, &ws.Actual.ActualMin, &avgDelay)
	if err != nil {
		return nil, fmt.Errorf("week outcomes: %w", err)
	}
	ws.Actual.AvgStartDelayMin = avgDelay

	// Skip reasons.
	rows, err = r.pool.Query(ctx, `
		SELECT skip_reason, COUNT(*) FROM blocks
		WHERE status = 'skipped' AND skip_reason IS NOT NULL AND start_at >= $1 AND start_at < $2 AND user_id = $3
		GROUP BY skip_reason`, start, end, uid)
	if err != nil {
		return nil, fmt.Errorf("week skip reasons: %w", err)
	}
	for rows.Next() {
		var reason string
		var n int
		if err := rows.Scan(&reason, &n); err != nil {
			rows.Close()
			return nil, err
		}
		ws.SkipReasons[reason] = n
	}
	rows.Close()

	// Day reviews.
	rows, err = r.pool.Query(ctx, `
		SELECT date::text, rating, wins, misses, count_unresolved FROM daily_reviews
		WHERE date BETWEEN $1::date AND $2::date AND user_id = $3 ORDER BY date`, monday, sunday, uid)
	if err != nil {
		return nil, fmt.Errorf("week reviews: %w", err)
	}
	ratingSum := 0
	for rows.Next() {
		var d models.DayReviewLine
		if err := rows.Scan(&d.Date, &d.Rating, &d.Wins, &d.Misses, &d.Unresolved); err != nil {
			rows.Close()
			return nil, err
		}
		ratingSum += d.Rating
		ws.Days = append(ws.Days, d)
	}
	rows.Close()
	ws.DaysClosed = len(ws.Days)
	if ws.DaysClosed > 0 {
		avg := float64(int(float64(ratingSum)/float64(ws.DaysClosed)*10+0.5)) / 10
		ws.AvgRating = &avg
	}

	// Sleep (by wake date).
	err = r.pool.QueryRow(ctx, `
		SELECT COUNT(*),
		       ROUND(AVG(EXTRACT(EPOCH FROM (wake_at - sleep_at)) / 3600)::numeric, 1)::float8,
		       COUNT(*) FILTER (WHERE wake_at - sleep_at < INTERVAL '6 hours'),
		       ROUND(AVG(quality)::numeric, 1)::float8
		FROM sleep_logs WHERE date BETWEEN $1::date AND $2::date AND user_id = $3`, monday, sunday, uid,
	).Scan(&ws.Sleep.Nights, &ws.Sleep.AvgHours, &ws.Sleep.UnderSix, &ws.Sleep.AvgQuality)
	if err != nil {
		return nil, fmt.Errorf("week sleep: %w", err)
	}

	// Tasks.
	err = r.pool.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE status = 'done' AND done_at >= $1 AND done_at < $2),
			COUNT(*) FILTER (WHERE created_at >= $1 AND created_at < $2),
			COUNT(*) FILTER (WHERE status = 'open' AND due_date < $3::date)
		FROM tasks WHERE user_id = $4`, start, end, today, uid,
	).Scan(&ws.Tasks.Completed, &ws.Tasks.Created, &ws.Tasks.OverdueOpen)
	if err != nil {
		return nil, fmt.Errorf("week tasks: %w", err)
	}
	return ws, nil
}
