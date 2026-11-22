# Deployment Guide

This guide covers deploying Cadence across different environments: local Docker Compose, Render + Neon (free tier), and a VPS with Caddy.

---

## 1. Local

Run Cadence locally with Docker Compose:

1. Create a `.env` file from `.env.example`:
   ```bash
   cp .env.example .env
   ```
2. Generate a password hash with `go run ./cmd/hash/main.go` (type the password at the prompt so it stays out of shell history), then set it in `.env` as `AUTH_PASSWORD_HASH='<hash>'` in single quotes (to prevent shell expansion of `$2a$...`):
   ```bash
   AUTH_PASSWORD_HASH='$2a$10$...'
   ```
3. Start the application:
   ```bash
   docker compose up -d --build
   ```
4. Access the web interface at [http://localhost:8080](http://localhost:8080).

---

## 2. Your own VPS (current production setup)

Production runs on a VPS that already has Caddy and Docker, at `https://cadence.elvinrodrigues.dev`.
No Docker Compose and no registry: the image is built on your machine and copied over SSH.

**Layout on the VPS (`~/cadence`, mode 700):**
- `db.env` — `POSTGRES_PASSWORD=...` (random, generated on the VPS)
- `app.env` — `APP_ENV=production`, `PORT=8080`, `DATABASE_URL=postgres://cadence:<pw>@cadence-db:5432/cadence?sslmode=disable`, `AUTH_PASSWORD_HASH=<hash>` (no quotes in env files), `TRUSTED_PROXY=true`, `TRUSTED_PROXY_HOPS=1`, `PUBLIC_URL=https://cadence.elvinrodrigues.dev` (sender address for push reminders)
- `run.sh`, `backup.sh` — copied from `deploy/vps/` on every deploy
- `backups/` — nightly dumps, newest 14 kept

**Containers:** `cadence-db` (postgres:16-alpine, 256 MB limit, not published) and `cadence-app` (128 MB limit, `127.0.0.1:8080`) on a private `cadence` Docker network, both `--restart unless-stopped`.

**Caddy** (`/etc/caddy/Caddyfile`) has a site block that terminates HTTPS:
```caddy
cadence.elvinrodrigues.dev {
    encode zstd gzip
    request_body {
        max_size 1MB
    }
    reverse_proxy 127.0.0.1:8080
}
```
The DNS record should be **DNS only** (grey cloud in Cloudflare) so the login rate limit sees real client IPs.

**Deploy an update:**
```bash
make deploy
```
This builds the image, copies it to the `vps` SSH host, restarts the app container and waits for `/healthz`. The previous image is kept for rollback (`sudo ~/cadence/run.sh <previous-tag>` on the VPS; `sudo docker images cadence-app` lists tags).

**Backups:** cron runs `sudo ~/cadence/backup.sh` at 03:15 UTC. Restore with
`gunzip -c backups/<file>.sql.gz | sudo docker exec -i cadence-db psql -U cadence -d cadence`.

---

## 3. Render + Neon (free)

Deploy Cadence completely free using Neon for PostgreSQL and Render for application hosting.

### Neon Database Setup
1. Create a free project on [Neon](https://neon.tech) in region **Singapore** (`aws-ap-southeast-1`).
2. Copy the **direct** (non-pooled) connection string — turn off "Connection pooling" in the connect dialog. It includes `sslmode=require`.
   Cadence runs its migrations under a session-level advisory lock, which is not reliable through the pooled (PgBouncer transaction mode) endpoint. A single small app needs only a handful of direct connections.

### Render Web Service Setup (Blueprint)
The repo contains `render.yaml`, so Render can create the service for you:
1. In Render choose **New → Blueprint**, connect GitHub and pick this repository.
2. Render reads `render.yaml`: Docker runtime, **Free** plan, region **Singapore**, health check `/healthz`, auto-deploy on every push to `main`, and `APP_ENV`, `TRUSTED_PROXY`, `CLIENT_IP_HEADER` preset.
3. It asks for the two secrets:
   - `AUTH_PASSWORD_HASH`: your bcrypt hash (**no quotes** in Render's UI)
   - `DATABASE_URL`: the direct Neon connection string
   - `PUBLIC_URL`: your app's https address (used as the sender for push reminders)
4. Apply. The first build takes a few minutes; the app is then at `https://<service-name>.onrender.com`.

To set it up by hand instead: New → Web Service → this repo → Docker runtime, Singapore, Free, health check path `/healthz`, and the same five environment variables.

### Keep-Alive
- Render puts free web services to sleep after 15 minutes of inactivity.
- Configure a free uptime monitor (e.g. UptimeRobot, Better Stack, or cron-job.org) to ping `https://<app>.onrender.com/healthz` every 10 minutes.
- Render provides 750 free instance hours per month per workspace. A single service running 24/7 uses at most 744 hours (31 days × 24 hours), so Cadence **must be the only free service** in that Render workspace to stay free.
- Neon free-tier databases sleep when idle so the first request after a pause is slower, and `/healthz` deliberately does not touch the database.

### Verify Client IP
Rate limiting relies on accurate client IP detection to block brute-force attacks:
1. Attempt login with an incorrect password 6 times consecutively.
2. Confirm the 6th attempt returns HTTP `429 Too Many Requests`.
3. Immediately test login from a different network (e.g. mobile hotspot or cellular data) and confirm you are **not** blocked.
4. If requests from different networks are blocked together, the client IP header is misconfigured: unset `CLIENT_IP_HEADER` and tune `TRUSTED_PROXY_HOPS` instead.

---

## 4. Any other VM with Docker Compose

Deploy Cadence on a low-cost or free-tier Linux VM (e.g. GCP e2-micro, AWS t4g.small, Hetzner, or DigitalOcean):

### 1. Install Docker & Configure Swap
On minimal RAM machines (e.g. 1 GB RAM on e2-micro), configure a 2 GB swap file to prevent OOM errors during builds:
```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```
Install Docker and Docker Compose following official Docker documentation.

### 2. Deploy Cadence
Clone the repository, configure `.env`, and start the containers:
```bash
git clone <repo-url> cadence
cd cadence
cp .env.example .env
# Edit .env: set AUTH_PASSWORD_HASH, TRUSTED_PROXY=true, TRUSTED_PROXY_HOPS=1
docker compose up -d --build
```

### 3. Caddy Reverse Proxy
Use Caddy to handle automatic TLS certificates and proxy traffic to Cadence:
```caddy
example.com {
    reverse_proxy 127.0.0.1:8080
}
```
In `.env`, set:
```bash
TRUSTED_PROXY=true
TRUSTED_PROXY_HOPS=1
```
> **Note**: HTTPS is strictly required in production because session cookies are created with the `Secure` attribute.

---

## 5. Backups

Database backups can be taken using the backup script:

Ensure `scripts/backup.sh` is executable:
```bash
chmod +x scripts/backup.sh
```

Run a backup with `DATABASE_URL` set:
```bash
DATABASE_URL="postgres://cadence:cadence@localhost:5432/cadence?sslmode=disable" make backup
```
The script writes compressed dumps to `backups/cadence-YYYYmmdd-HHMMSS.sql.gz` and automatically keeps only the newest 14 backups.

### Automated Backups (Cron)
To run automated daily backups at 03:00 AM, add a cron job:
```cron
0 3 * * * cd /path/to/cadence && DATABASE_URL="postgres://..." ./scripts/backup.sh >> /var/log/cadence-backup.log 2>&1
```

---

## 6. Install on your phone

Cadence is a web app that installs like a native one (icon on the home screen, full screen, opens offline).

- **Android (Chrome):** open your Cadence URL → menu (⋮) → **Install app**.
- **iPhone (Safari):** open your Cadence URL → Share → **Add to Home Screen**. Notifications on iPhone require iOS 16.4+ and only work from the home-screen app.

Installed apps update themselves: every deploy is picked up the next time the app is opened online.
