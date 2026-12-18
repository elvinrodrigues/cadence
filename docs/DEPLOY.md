# Deployment Guide

This guide covers deploying Cadence across different environments: local Docker Compose, a Linux VPS behind Caddy, and Render + Neon (free tier), for both **private** instances and **isolated demo** instances.

---

## 1. Local Development & Docker Compose

### Private Mode (Default)

1. Create `.env` from `.env.example`:
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL and provision your initial account (private mode is invite-only by default):
   ```bash
   docker compose up -d postgres
   docker compose run --rm app bootstrap -username yourname -display "Your Name"
   ```
3. Start the application:
   ```bash
   docker compose up -d --build
   ```
4. Open [http://localhost:8080](http://localhost:8080).

To invite another person when `ALLOW_PUBLIC_SIGNUP=false`, issue a single-use expiring link:
```bash
docker compose exec app /app/cadence invite -ttl 24h
```
To reset a forgotten password from the server (atomically revokes all active sessions for that user):
```bash
docker compose exec app /app/cadence passwd -username yourname
```

### Running the interviewer demo locally with Neon

Use a dedicated empty Neon database for the public demo. The server runs migrations on startup, so the local launcher uses the direct TLS connection from `DATABASE_URL_UNPOOLED` with Go's existing pgx pool. The private Compose `.env` stays separate.

After linking the intended project and branch with the Neon CLI, check the target in `.neon`. From the repository root with Node 24+ and Go installed, run

```sh
npm ci
npm --prefix frontend ci
neon deploy
npm run build
npm run demo:init
npm start
```

Run `npm run demo:init` only once on the empty demo database. On subsequent starts use `npm start`. Visit http://127.0.0.1:8080/login and select **Try Demo**. The CLI writes credentials to the ignored root `.env.local`. Keep that file out of the frontend and never commit it. These commands run Cadence locally against Neon. Render deployment is separate.

### Local Demo Mode

Run an isolated local demo on a separate empty database:
```bash
DATABASE_URL="postgres://cadence:cadence@localhost:5432/cadence_demo?sslmode=disable" \
DEMO_MODE=true go run ./cmd/server demo-init

DEMO_MODE=true \
DATABASE_URL="postgres://cadence:cadence@localhost:5432/cadence_demo?sslmode=disable" \
PUBLIC_URL="http://localhost:8080" \
go run ./cmd/server
```
Open [http://localhost:8080/login](http://localhost:8080/login) and click **Try Demo**.

---

## 2. Linux VPS with Caddy + Docker

A single-host production layout builds the Docker image locally and ships it over SSH (`scripts/deploy-vps.sh` and `deploy/vps/run.sh`, configured via `VPS_HOST`), with Caddy terminating TLS in front of `127.0.0.1:8080`.

**Server layout (`~/cadence`, mode `700`):**
- `db.env` — `POSTGRES_PASSWORD=...` (generated on the server)
- `app.env` — `APP_ENV=production`, `PORT=8080`, `DATABASE_URL=postgres://cadence:<pw>@cadence-db:5432/cadence?sslmode=disable`, `ALLOW_PUBLIC_SIGNUP=false`, `DEMO_MODE=false`, `TRUSTED_PROXY=true`, `TRUSTED_PROXY_HOPS=1`, `PUBLIC_URL=https://cadence.example.com`
- `run.sh`, `backup.sh` — copied from `deploy/vps/` on deploy
- `backups/` — nightly dumps, newest 14 kept

**Containers:** `cadence-db` (`postgres:16-alpine`, 256 MB limit, internal network only) and `cadence-app` (128 MB limit, bound to `127.0.0.1:8080`, `GOMEMLIMIT` defaulted to `96 MiB` and Argon2id hashing serialized via `MaxConcurrentHashes = 1`).

**Caddy** (`/etc/caddy/Caddyfile`):
```caddy
cadence.example.com {
    encode zstd gzip
    request_body {
        max_size 1MB
    }
    reverse_proxy 127.0.0.1:8080
}
```
> HTTPS is required in production because `cadence_session` and `cadence_csrf` cookies use `Secure`. Keep DNS proxying disabled (DNS-only) if an upstream CDN would otherwise hide client IPs from rate limiting, or configure `CLIENT_IP_HEADER` / `TRUSTED_PROXY_HOPS`.

---

## 3. Render + Neon (Free Tier)

### Private Instance (`render.yaml`)

1. Create a free PostgreSQL project on [Neon](https://neon.tech) and copy the **direct** (non-pooled) connection string (`sslmode=require`). Cadence uses session-level advisory locks during `golang-migrate`, which require a direct connection rather than a transaction-pooled endpoint.
2. In Render choose **New → Blueprint** and select `render.yaml` (`APP_ENV=production`, `ALLOW_PUBLIC_SIGNUP=false`, `DEMO_MODE=false`, `TRUSTED_PROXY=true`, `CLIENT_IP_HEADER=True-Client-IP`).
3. Supply `DATABASE_URL` and `PUBLIC_URL` (`https://<service>.onrender.com`).
4. Before logging in on a fresh database, provision the first user locally against the direct `DATABASE_URL`:
   ```bash
   DATABASE_URL="postgres://..." go run ./cmd/server bootstrap -username yourname -display "Your Name"
   ```

### Separate Interviewer Demo Instance (`render.demo.yaml`)

Keep the demo completely separate from any private database or Render workspace (Render's 750 free instance hours/month cover one 24/7 service per workspace):

1. Create a **separate empty** PostgreSQL database (no personal users, no copied backups).
2. Initialize it explicitly for demo mode:
   ```bash
   DEMO_MODE=true DATABASE_URL="postgres://..." go run ./cmd/server demo-init
   ```
   (`demo-init` refuses to run if any personal users or records exist.)
3. Deploy in a separate Render workspace using `render.demo.yaml` (`DEMO_MODE=true`, `ALLOW_PUBLIC_SIGNUP=false`, `DEMO_SESSION_TTL=2h`, `DEMO_MAX_VISITORS=40`).
4. Startup enforces mutual exclusivity:
   - `DEMO_MODE=true` refuses to start unless `demo-init` ran and zero personal users exist.
   - `DEMO_MODE=false` refuses to start against a `demo-init` database.
   - `DEMO_MODE=true` and `ALLOW_PUBLIC_SIGNUP=true` refuse to load together.

---

## 4. Migrations, Backups, Rollback & Smoke Tests

### Pre-Upgrade Checklist (Legacy Instances Moving to Argon2id)

1. Take a database backup before upgrading:
   ```bash
   DATABASE_URL="postgres://..." ./scripts/backup.sh
   ```
2. Check whether any existing account lacks a stored password hash (prints usernames only, never hashes):
   ```bash
   DATABASE_URL="postgres://..." ./cadence auth-check
   ```
3. If any legacy user still relies on the old `AUTH_PASSWORD_HASH` fallback, provision their DB password before cutover:
   ```bash
   DATABASE_URL="postgres://..." ./cadence passwd -username <owner_username>
   DATABASE_URL="postgres://..." ./cadence auth-check
   ```
4. Deploy the new container; `RunMigrations` applies `000017_account_security` and `000018_demo_mode` automatically without overwriting existing `password_hash` values, user IDs, schedules, or partner links.

### Backups & Restore

- Automated or manual backup: `./scripts/backup.sh` (or `deploy/vps/backup.sh` on VPS) writes compressed dumps to `backups/cadence-YYYYmmdd-HHMMSS.sql.gz` and retains the newest 14.
- Restore:
  ```bash
  gunzip -c backups/<file>.sql.gz | psql "$DATABASE_URL"
  ```

### Compatible Rollback Strategy

> **Important (Schema `16` and Argon2id → bcrypt incompatibility):**
> 1. The previous binary only bundles migrations `000001`–`000016` and fails at startup if left against schema version `17` or `18` (`migration up failed: no migration found for version 18`).
> 2. The previous binary only verifies bcrypt (`$2a$...`) hashes and rejects `$argon2id$...` hashes created or transparently upgraded on the new release.

Choose one of two tested rollback paths:
1. **Keep post-upgrade schedule data while rolling back code:**
   - **Before** starting the previous container image, roll the database schema back down to version `16` (using the new release's down migrations — this preserves `users`, `partner_id`, `blocks`, `tasks`, templates, reviews, and targets):
     ```bash
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 < migrations/000018_demo_mode.down.sql
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 < migrations/000017_account_security.down.sql
     psql "$DATABASE_URL" -c "UPDATE schema_migrations SET version = 16, dirty = false; DELETE FROM sessions;"
     ```
   - For any user whose `users.password_hash` now starts with `$argon2id$`, replace it with a valid `$2a$10$...` bcrypt hash (so the previous binary can verify logins), and ensure `AUTH_PASSWORD_HASH` is set if reverting to an unprovisioned legacy owner.
   - Start the previous container image tag (e.g., `sudo ~/cadence/run.sh <previous-tag>`).
2. **Full state rollback:**
   - Restore the pre-upgrade database backup (`gunzip -c backups/<pre-upgrade>.sql.gz | psql "$DATABASE_URL"`) and redeploy the previous image tag (`sudo ~/cadence/run.sh <previous-tag>`).

### Post-Deploy Smoke Tests

1. **Health check:** `curl -fs https://<host>/healthz` returns `{"ok":true}`.
2. **Auth & CSRF:** `GET /api/auth/csrf` returns `csrf_token`; `POST /api/auth/login` without `X-CSRF-Token` returns `403`.
3. **Private mode:** Sign in, verify `GET /api/auth/me` returns your user, update a setting or block, verify reload keeps state, and test client IP rate limiting (`6` failed login attempts → `429` on your IP only).
4. **Demo mode:** Open `/login`, confirm **Try Demo** enters in one click, verify Today/Week/Review and Partner Maya view render, verify **Reset demo** works, and verify `POST /api/push/test` and `POST /api/auth/password` return `403 DEMO_RESTRICTED`.

---

## 5. Install on Mobile (PWA)

- **Android (Chrome):** open your Cadence URL → menu (⋮) → **Install app**.
- **iPhone (Safari):** open your Cadence URL → Share → **Add to Home Screen** (notifications require iOS 16.4+ from the home-screen app).
