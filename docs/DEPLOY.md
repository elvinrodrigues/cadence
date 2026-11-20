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

## 2. Render + Neon (free)

Deploy Cadence completely free using Neon for PostgreSQL and Render for application hosting.

### Neon Database Setup
1. Create a free project on [Neon](https://neon.tech) in region **Singapore** (`aws-ap-southeast-1`).
2. Copy the **pooled** connection string (it automatically includes `sslmode=require`).

### Render Web Service Setup
1. Create a new **Web Service** on [Render](https://render.com) connected to your GitHub repository.
2. Select **Dockerfile** runtime, region **Singapore**, and choose the **Free** instance type.
3. Configure the following environment variables:
   - `APP_ENV`: `production`
   - `AUTH_PASSWORD_HASH`: your bcrypt hash (**no quotes** in Render's UI)
   - `DATABASE_URL`: the pooled Neon connection string
   - `TRUSTED_PROXY`: `true`
   - `CLIENT_IP_HEADER`: `True-Client-IP`
4. Set the health check path to `/healthz`.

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

## 3. VPS (Google Cloud e2-micro / any VM)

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

## 4. Backups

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
