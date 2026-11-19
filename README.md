# Cadence

A single-user, mobile-first personal planner and daily accountability tracker built with Go, PostgreSQL, and vanilla JavaScript (ES modules).

## Philosophy
Cadence is a **plan → do → review** system designed for daily execution, not a stopwatch timer.

- **Timeblocking**: 45–120 minute verb+outcome blocks.
- **Accountability**: Unresolved past blocks become visual "debt".
- **Discipline**: Strict move rules (maximum 2 moves per block) and skip reason tracking.
- **Review**: Daily closeout with sleep logs, habit streaks, and weekly retrospectives.

## Stack
- **Backend**: Go (`net/http`, `pgx/v5`, `golang-migrate`)
- **Database**: PostgreSQL 16
- **Frontend**: Vanilla ES modules, mobile-first CSS, PWA manifest
- **Timezone**: Stored in UTC, localized to `Asia/Kolkata`

## Database Migrations
- **Immutability Rule**: Applied migrations are never edited.
- Every schema change must be introduced as a new sequentially numbered migration (`migrations/00000X_<name>.up.sql` and `migrations/00000X_<name>.down.sql`).
- Migrations run automatically on application startup using `golang-migrate`.
