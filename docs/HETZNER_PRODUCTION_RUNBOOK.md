# DistroAI — Hetzner Production Deployment & 10/10 Storage Runbook

This runbook documents the production architecture for deploying the DistroAI monorepo (`apps/web`, `apps/api`, `apps/worker`, PostgreSQL, Redis, Caddy) on a **Hetzner Cloud VPS**, paired with a **10/10 storage and off-site backup architecture** using **Hetzner NVMe + Backblaze B2 + Restic + WAL-G**.

---

## 1. Recommended Infrastructure Sizing

| Component | Recommendation | Rationale |
| :--- | :--- | :--- |
| **Compute (Start)** | Hetzner Cloud **CPX31** (4 vCPU, 8 GB RAM, 160 GB NVMe) or **CAX21/CAX31** | Comfortably runs PostgreSQL 16, Redis 7, `apps/api`, `apps/worker`, `apps/web`, and Caddy on one node with headroom for PDF generation and BullMQ workers. |
| **Region** | **Singapore (`sin`)** for Indian distributors (lowest latency ~45–65 ms to Mumbai/Pune/Bengaluru), or **Falkenstein/Nuremberg (`fsn1`/`nbg1`)** if prioritizing lowest €/GB. | Noticeably snappier mobile app (`apps/mobile`) and web checkout interactions in India from Singapore. |
| **Reverse Proxy & TLS** | **Caddy** (`infra/docker/Caddyfile`) | Automatic Let's Encrypt HTTPS, HTTP/3, compression, and security headers (`camera=(self), microphone=(self), geolocation=(self)` enabled for voice orders, barcode scanning, and store GPS tagging). |
| **Web → API Routing** | `API_INTERNAL_URL=http://api:4000` | Next.js forwards all `/api/*` requests directly to the NestJS API container (`apps/web/src/lib/server/upstream-proxy.ts`) with full SSE streaming and `Set-Cookie` pass-through. |

---

## 2. 10/10 Storage & Backup Architecture

Storing active uploads (invoice PDFs, product photos, POD images, GST documents) on local **Hetzner NVMe** while backing up both PostgreSQL and uploads off-site to **Backblaze B2** with **Restic** starts at **₹0/month additional cost** (within B2's first 10 GB free allowance) and achieves **9/10 out of the box**.

Adding the **5 hardening steps** below brings this setup to a **10/10 production-grade architecture**:

### Base Configuration

| Setting | Production Choice |
| :--- | :--- |
| **Primary Storage** | Hetzner NVMe (Docker named volume / `/var/lib/distroai/uploads`) |
| **Off-site Backup Provider** | Backblaze B2 (first 10 GB free; ~$0.006/GB/mo thereafter) |
| **Backup Software** | **Restic** (deduplicated, incremental, content-addressed snapshots) |
| **Scheduled Backup Frequency** | Every **12 hours** (`0 2,14 * * *` via cron or systemd timer) |
| **Daily Retention** | **7 days** (`--keep-daily 7`) |
| **Weekly Retention** | **4 weeks** (`--keep-weekly 4`) |
| **Monthly Retention** | **3 months** (`--keep-monthly 3`) |
| **Encryption** | **Client-side Restic AES-256 encryption** before data leaves Hetzner |
| **Database Backups** | Logical `pg_dump --format=custom` inside every Restic run **+ continuous WAL-G PITR** |
| **Restore Verification** | **Monthly automated restore test** into a disposable Postgres container |

### What Makes It 10/10 (5 Critical Hardening Additions)

1. **Continuous Point-in-Time Recovery (WAL-G) for PostgreSQL**
   - A 12-hour `pg_dump` alone has an RPO (Recovery Point Objective) of up to 12 hours — which for an active B2B distributor can mean an entire morning of invoices and UPI receipts.
   - Enabling PostgreSQL `archive_mode = on` with **WAL-G** pushing WAL segments to Backblaze B2 (`WALG_S3_PREFIX`) shrinks RPO from **12 hours down to ~60 seconds**, while Restic continues backing up uploaded PDFs/images and full logical dumps every 12 hours.
2. **Ransomware-Proof Append-Only B2 Credentials + Object Lock**
   - Enable **Object Lock** (Governance/Compliance mode, 14–30 day lock) on your Backblaze B2 backup bucket.
   - Issue a scoped B2 Application Key for the VPS that grants `writeFiles` / `readFiles` without bucket deletion rights, so even a compromised server cannot wipe historical snapshots.
3. **Off-Server `RESTIC_PASSWORD` Escrow**
   - Restic encryption is zero-knowledge: losing `RESTIC_PASSWORD` permanently renders all B2 backups unrecoverable.
   - Store `RESTIC_PASSWORD` in an external password manager (1Password / Bitwarden) **and** an offline encrypted recovery sheet — never solely on the Hetzner VPS.
4. **Automated Failure Alerting + Monthly Restore Drill**
   - Pipe cron exit codes from `infra/docker/backup-restic.sh` to **Healthchecks.io**, **Uptime Kuma**, or a WhatsApp/Telegram webhook so silent backup failures page you immediately.
   - Run a monthly restore test (Section 5) verifying that both the latest `pg_dump` and a sample invoice PDF restore cleanly.
5. **Clear Scaling Trigger (When to Move Uploads Off-Disk)**
   - Local NVMe works flawlessly while running on a **single VPS**.
   - The moment you add a **second app server** (horizontal scaling) or need high-volume CDN image delivery for thousands of mobile catalog views, switch `apps/api` uploads to **Cloudflare R2** (zero egress fees) or **Backblaze B2 direct S3 uploads** using the existing `AWS_S3_BUCKET` / `AWS_ENDPOINT_B2` env vars.

---

## 3. Initial Server Provisioning (Ubuntu 24.04 LTS)

```bash
# 1. Update packages & install Docker + Restic + Fail2Ban
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y ca-certificates curl gnupg restic fail2ban ufw

# Install Docker Engine + Compose plugin
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER

# 2. Firewall: allow only SSH, HTTP, HTTPS
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable

# 3. Clone repository
git clone <your-repo-url> /opt/distroai
cd /opt/distroai
```

---

## 4. Environment Configuration & Deployment

1. Create production environment file from the hardened template:

```bash
cp infra/docker/.env.production.example infra/docker/.env.production
chmod 600 infra/docker/.env.production
nano infra/docker/.env.production
```

2. Required production variables to populate:
   - `DOMAIN` (e.g., `app.yourdomain.com`)
   - `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DATABASE_URL`
   - `JWT_SECRET`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (generate each with `openssl rand -hex 32`)
   - `API_INTERNAL_URL=http://api:4000`
   - `GEMINI_API_KEY` (powers the server-side AI Copilot on `/ai`)
   - `CORS_ORIGINS=https://app.yourdomain.com`
   - `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `B2_ACCOUNT_ID`, `B2_ACCOUNT_KEY`
   - Optional integrations: `RAZORPAY_*`, `WHATSAPP_*`, `RESEND_API_KEY`, `SENTRY_DSN`, `WALG_S3_PREFIX`

3. Deploy the full stack using the safe migration script:

```bash
cd /opt/distroai/infra/docker
./deploy.sh
```

> **Note:** `deploy.sh` runs `npx prisma migrate deploy` (never `--accept-data-loss`), waits for Postgres/Redis healthchecks, and brings up `api`, `worker`, `web`, and `caddy`.

---

## 5. Automated 12-Hour Restic Backups & Monthly Restore Drill

### A. Initialize the Encrypted Backblaze B2 Repository (One-Time)

```bash
set -a && source /opt/distroai/infra/docker/.env.production && set +a
restic init
```

### B. Schedule Every 12 Hours (02:00 and 14:00 Server Time)

```bash
sudo crontab -e
```

Add:

```cron
0 2,14 * * * /opt/distroai/infra/docker/backup-restic.sh >> /var/log/distroai-backup.log 2>&1
```

`infra/docker/backup-restic.sh` performs:
1. Consistent `pg_dump --format=custom --compress=6` from the running Postgres container.
2. Encrypted incremental Restic snapshot of both the DB dump and uploaded files directory.
3. Retention pruning (`--keep-daily 7 --keep-weekly 4 --keep-monthly 3 --prune`).
4. Repository metadata verification (`restic check --read-data-subset=5%`).
5. Optional dead-man's-switch ping to `BACKUP_HEALTHCHECK_URL`.

### C. Monthly Restore Verification Drill (10 Minutes)

```bash
set -a && source /opt/distroai/infra/docker/.env.production && set +a

# 1. List snapshots
restic snapshots

# 2. Restore latest snapshot to a temporary directory
mkdir -p /tmp/distroai-restore-test
restic restore latest --target /tmp/distroai-restore-test

# 3. Verify PostgreSQL restore in a disposable container
docker run --rm --name pg-restore-check \
  -e POSTGRES_PASSWORD=testpass \
  -v /tmp/distroai-restore-test:/backup:ro \
  -d postgres:16-alpine

sleep 5
docker exec -i pg-restore-check pg_restore -U postgres -d postgres --no-owner \
  /backup/tmp/distroai-db-dump/distroai.dump

# 4. Run sanity count check & tear down
docker exec pg-restore-check psql -U postgres -d postgres -c \
  "SELECT count(*) AS orders FROM \"Order\"; SELECT count(*) AS customers FROM \"Customer\";"
docker stop pg-restore-check
rm -rf /tmp/distroai-restore-test
```

---

## 6. Connecting the Mobile App (`apps/mobile`)

When starting the dedicated Mobile App (`apps/mobile`, Expo / React Native) build:
- Point `EXPO_PUBLIC_API_URL=https://<DOMAIN>/api/v1` directly at the Caddy endpoint on Hetzner.
- Both `apps/web` and `apps/mobile` share canonical domain interfaces from `@distroai/types` (`packages/types/src/erp.ts`).
- Because `apps/api` handles JWT bearer auth, WebSockets/SSE, and Prisma PostgreSQL persistence, both clients stay synchronized against the same single source of truth.
