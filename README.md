# Cadence

A mobile-first day planner and accountability tracker: **plan → do → review**.

You plan your day in time blocks, mark each block done, partial, or skipped (with a reason), and Cadence shows honestly where the day went: what remained untracked, what slipped, and how your week compares to your targets. It ships as an installable PWA with Web Push reminders, an offline queue, invite-only or configurable multi-user auth, and a read-only partner view.

**[Try the live demo](https://cadence.elvinrodrigues.in)** · [Run it locally](#try-demo-locally)

Select **Try Demo** to open a temporary workspace without signing up. Explore today's schedule, compare weekly targets with completed work, or switch to Maya's read-only partner view. All demo data is synthetic.

| Today | Week |
|---|---|
| ![Today view](docs/screenshots/today.png) | ![Week view](docs/screenshots/week.png) |

| Review | Phone |
|---|---|
| ![Weekly review](docs/screenshots/review.png) | <img src="docs/screenshots/review-mobile.png" alt="Review on a phone" width="300"> |

*Screenshots use synthetic demo data.*

---

## Features

**Plan**
- Time blocks on a timeline by category (`focus`, `essential`, `leisure`, `social`, `rest`, `waste`), plus recurring **templates** applied idempotently per week.
- **Tasks** with due dates, priorities, and estimates; pin a daily **top 3** and schedule blocks directly from tasks.
- **Weekly targets** per category with pace markers, plus **countdowns** to exams or deadlines.
- **Quick capture** via the Android Web Share Target (`/capture`).

**Do**
- **Now** focus screen and **Start/Stop** timer recording actual start/end times alongside the plan.
- **Reminders** via Web Push (block start, block-end check-in, morning, close of day) with quiet hours and per-device delivery health.
- **Transactional re-planning**: push remaining blocks to fit before bedtime or move overflow to tomorrow in a single all-or-nothing transaction.
- **Offline PWA mode**: cached reads plus an ordered per-user mutation queue (`Done`/`Partial`/`Skip`/`Start`/`Stop`/task updates) preserving tap timestamps and isolated across accounts.

**Review & Together**
- **Untracked time**, unresolved **debt**, 24-hour move counters, sleep logs, habit streaks, and daily/weekly review charts.
- **Account & Partner management**: Argon2id auth, invite-only registration by default (`ALLOW_PUBLIC_SIGNUP` opt-in), current-password-verified password changes, multi-device session revocation, and consent-based partner invitations (`Settings → Partner`) with read-only schedule sharing and block reactions.
- **Weekly AI review without API keys**: CLI `export` (masking private category details) and `review-save` commands for local review workflows.

---

## Architecture

```mermaid
flowchart LR
    Browser["Browser / Installed PWA (Next.js Static Export)"]
    SW["Service Worker (sw.js + CacheStorage)"]
    Queue["Offline Queue (localStorage per uid)"]
    API["Go net/http Server (Middleware: Auth, CSRF, Rate Limit)"]
    Sched["Reminder Scheduler (Web Push VAPID)"]
    PG["PostgreSQL 16 (pgx/v5 + golang-migrate)"]

    Browser --> SW
    Browser --> Queue
    SW -->|Network-first GET + X-CSRF-Token| API
    Queue -->|Ordered replay + X-Cadence-Actor| API
    API -->|Pooled queries & transactions| PG
    Sched -->|Reads schedules & subscriptions| PG
```

---

## Database Schema

Schema derived from [`migrations/`](migrations) (`000001`–`000018`):

```mermaid
erDiagram
    users ||--o{ sessions : "owns"
    users ||--o{ invitations : "creates / consumes"
    users ||--o{ partner_invitations : "invites / responds"
    users ||--o| users : "partner_id"
    users ||--o{ categories : "owns"
    users ||--o{ tasks : "owns"
    users ||--o{ blocks : "owns"
    users ||--o{ block_templates : "owns"
    users ||--o{ habits : "owns"
    users ||--o{ sleep_logs : "logs"
    users ||--o{ daily_reviews : "closes"
    users ||--o{ weekly_ai_reviews : "saves"
    users ||--o{ deadlines : "tracks"
    users ||--o{ push_subscriptions : "registers"

    categories ||--o{ blocks : "categorizes"
    categories ||--o{ tasks : "categorizes"
    categories ||--o{ block_templates : "categorizes"
    categories ||--o{ deadlines : "categorizes"
    tasks ||--o{ blocks : "scheduled_in"
    block_templates ||--o{ blocks : "generates"
    block_templates ||--o{ template_skips : "skips"
    blocks ||--o{ block_reactions : "receives"
    users ||--o{ block_reactions : "reacts"
    habits ||--o{ habit_logs : "records"
```

*(Standalone system tables `app_secrets` and `notification_log` store VAPID/demo metadata and deduplicated reminder keys.)*

---

## Engineering Decisions & Trade-offs

1. **Transactional Re-planning ([`internal/repository/replan_repo.go`](internal/repository/replan_repo.go))**
   - **Decision**: Compute schedule shifts (respecting fixed/pinned blocks, durations, and bedtime bounds) and apply moves + drops inside a single PostgreSQL transaction.
   - **Trade-off**: Slightly higher lock contention during the brief transaction window compared to per-block PATCH calls, in exchange for guaranteeing a schedule is never left half-shifted if any constraint fails.

2. **Partner Access Controls & Consent ([`internal/handlers/middleware.go`](internal/handlers/middleware.go), [`internal/handlers/partner.go`](internal/handlers/partner.go), [`internal/repository/invite_repo.go`](internal/repository/invite_repo.go))**
   - **Decision**: Partner linking requires explicit Accept/Decline consent over single-use expiring tokens (`partner_invitations`) with deterministic row locking (`ORDER BY id FOR UPDATE`). Read-only partner access (`?as=partner`) is enforced centrally in `RequireAuth` via strict route allowlists (`partnerReadable` / `isPartnerWritable`) and category privacy masking, rather than trusting client flags.
   - **Trade-off**: Every new endpoint defaults to private unless explicitly allowlisted, requiring intentional updates when exposing a read endpoint to partners—favoring fail-closed privacy.

3. **Offline Sync & Cross-Account Isolation ([`frontend/src/lib/offline.ts`](frontend/src/lib/offline.ts), [`frontend/src/lib/offline-sync.ts`](frontend/src/lib/offline-sync.ts), [`frontend/public/sw.js`](frontend/public/sw.js))**
   - **Decision**: Offline mutations (`Done`, `Partial`, `Skip`, `Start`/`Stop`, task creates/status) are stored in a `uid`-tagged browser queue and replayed sequentially with `X-Cadence-Actor` and `X-CSRF-Token` headers. Logout, `401` expiry, and multi-tab `BroadcastChannel` events wipe `cadence-api` `CacheStorage` and in-memory caches immediately, while the backend rejects any `X-Cadence-Actor` mismatch with `409 ACCOUNT_MISMATCH`.
   - **Trade-off**: Arbitrary schedule edits (such as full replanning or drag-rescheduling) require a live connection instead of full CRDT merging, keeping conflict semantics predictable and preventing cross-account data leaks on shared devices.

---

## Run It Locally

Requirements: Go 1.26+, Node 24+, Docker.

### Private Mode

```bash
cp .env.example .env             # configure env (invite-only by default)
make db-up                       # PostgreSQL 16 in Docker on localhost:5432
make web-build                   # build static Next.js bundle into frontend/out
go run ./cmd/server bootstrap -username alex -display "Alex"
make run                         # API + web app on http://localhost:8080
```

For frontend hot reload, run `make web-dev` (Next.js on `:3000`, proxying `/api` to `:8080`).

Account administration uses the server binary directly (no email/SMTP infrastructure; passwords are read from hidden prompts):

```bash
go run ./cmd/server invite   -ttl 24h                  # single-use registration link
go run ./cmd/server adduser  -username sam -display "Sam"
go run ./cmd/server passwd   -username alex            # reset password + revoke all sessions
go run ./cmd/server link     -a alex -b sam            # link partners via CLI (or Settings -> Partner)
go run ./cmd/server auth-check                         # verify stored password readiness
```

Set `ALLOW_PUBLIC_SIGNUP=true` only if you intentionally want open self-registration on `/register`.

### Try Demo Locally

Launch an isolated demo instance backed by its own empty database (`DEMO_MODE=true` and private mode are mutually exclusive):

```bash
docker compose exec postgres psql -U cadence -d cadence -c "CREATE DATABASE cadence_demo;"
DEMO_MODE=true DATABASE_URL="postgres://cadence:cadence@localhost:5432/cadence_demo?sslmode=disable" \
  go run ./cmd/server demo-init

DEMO_MODE=true DATABASE_URL="postgres://cadence:cadence@localhost:5432/cadence_demo?sslmode=disable" \
  PUBLIC_URL="http://localhost:8080" go run ./cmd/server
```

Open [http://localhost:8080/login](http://localhost:8080/login) and click **Try Demo**. Each visitor receives an isolated temporary sandbox (with today's schedule, 3+ weeks of history, weekly targets, simulated reminders, and a sample partner schedule) that auto-expires and supports one-click **Reset demo**.

---

## Testing

```bash
# Backend unit + isolated PostgreSQL schema tests
DATABASE_URL="postgres://cadence:cadence@localhost:5432/cadence?sslmode=disable" go test -race -count=1 ./...

# Backend unit tests only (when Postgres is unavailable)
SKIP_DB_TESTS=1 go test ./...

# Frontend typecheck, unit tests, and production static build
cd frontend && npm ci && npm run typecheck && npm test && npm run build
```

---

## Deployment

See [docs/DEPLOY.md](docs/DEPLOY.md), [render.yaml](render.yaml) (private blueprint), and [render.demo.yaml](render.demo.yaml) (separate demo blueprint) for local Docker Compose, VPS + Caddy, Render + Neon, migration, backup, and compatible rollback steps.

---

## Known Limitations & Future Improvements

- **Timezone**: Day boundaries and reviews are currently fixed to `Asia/Kolkata` (IST); per-user timezones are planned.
- **In-memory rate limiting**: Per-IP rate limiters (`IPRateLimiter`) live in process memory and reset on container restart (suitable for single-instance VPS/Render deployments).
- **Web Push browser support**: Requires Push API support (works on Chrome for Android/desktop; iOS requires Safari 16.4+ installed to Home Screen).
- **Future improvements**: Per-user timezone selection, configurable data export from the web UI, and Playwright E2E checks in CI.

---

## License

[MIT](LICENSE)
