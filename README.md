# Cadence

A single-user, mobile-first personal planner and daily accountability tracker built with Go, PostgreSQL, and Next.js.

## Philosophy
Cadence is a **plan → do → review** system designed for daily execution, not a stopwatch timer.

- **Timeblocking**: 45–120 minute verb+outcome blocks.
- **Accountability**: Unresolved past blocks become visual "debt".
- **Discipline**: Moves within 24h of a block are counted, plus skip reason tracking and a one-tap re-plan of the rest of the day.
- **Review**: Daily closeout with sleep logs, habit streaks, and weekly retrospectives.

## Stack
- **Backend**: Go (`net/http`, `pgx/v5`, `golang-migrate`)
- **Database**: PostgreSQL 16
- **Frontend**: Next.js 16 + React 19 static export in `frontend/`, served by the Go server
- **Timezone**: Stored in UTC, localized to `Asia/Kolkata`

## Development

1. Start the PostgreSQL database:
   ```bash
   make db-up
   ```
2. Start the Go API server on `:8080`:
   ```bash
   make run
   ```
3. Start the Next.js development server on `:3000` (which proxies `/api` to `:8080`):
   ```bash
   cd frontend && npm install && npm run dev
   ```

## Deployment

For production deployment instructions (Docker Compose, Render + Neon free tier, and VPS setup), see [docs/DEPLOY.md](docs/DEPLOY.md).

## Database Migrations
- **Immutability Rule**: Applied migrations are never edited.
- Every schema change must be introduced as a new sequentially numbered migration (`migrations/00000X_<name>.up.sql` and `migrations/00000X_<name>.down.sql`).
- Migrations run automatically on application startup using `golang-migrate`.
