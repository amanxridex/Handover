# Handover — AWS Lightsail Production Deployment Guide

Target Infrastructure:
- **Frontend & APIs**: Vercel (existing)
- **Auth, PostgreSQL & Storage**: Supabase (existing)
- **Self-Hosted RTC (Signaling, Mediasoup SFU, coturn STUN/TURN, Redis, Nginx)**: AWS Lightsail (`Ubuntu 24.04 LTS`, `2 GB RAM`, `2 vCPUs`, `60 GB SSD`, `ap-south-1` Mumbai)

---

## 1. Create Lightsail Instance & Attach Static IP (AWS CLI)

```bash
aws lightsail create-instances \
  --instance-names handover-rtc-mumbai \
  --availability-zone ap-south-1a \
  --blueprint-id ubuntu_24_04 \
  --bundle-id medium_3_0 \
  --region ap-south-1

aws lightsail allocate-static-ip \
  --static-ip-name handover-rtc-ip \
  --region ap-south-1

aws lightsail attach-static-ip \
  --static-ip-name handover-rtc-ip \
  --instance-name handover-rtc-mumbai \
  --region ap-south-1

aws lightsail get-static-ip \
  --static-ip-name handover-rtc-ip \
  --region ap-south-1
```

---

## 2. Configure Lightsail Firewall Rules

In **AWS Lightsail Console → `handover-rtc-mumbai` → Networking → IPv4 Firewall**, open ONLY:
- `22` (TCP) — SSH (restrict to your IP if possible)
- `80` (TCP) — HTTP / Let's Encrypt ACME
- `443` (TCP) — HTTPS / WSS
- `3478` (UDP & TCP) — coturn STUN/TURN
- `5349` (TCP) — coturn TURNS (TLS)
- `40000-40100` (UDP & TCP) — Mediasoup SFU media ports
- `49152-49351` (UDP) — coturn TURN relay ports

*Do NOT open `6379` (Redis) or `4000` (internal `rtc-server`) publicly.*

---

## 3. Configure DNS Records

Create `A` records pointing to your Lightsail Static IP:
- `rtc.yourdomain.com` → `<LIGHTSAIL_PUBLIC_IP>`
- `stun.yourdomain.com` → `<LIGHTSAIL_PUBLIC_IP>`
- `turn.yourdomain.com` → `<LIGHTSAIL_PUBLIC_IP>`

---

## 4. Connect via SSH, Setup Server & Clone Repo

```bash
ssh -i ~/Downloads/LightsailDefaultKey-ap-south-1.pem ubuntu@<LIGHTSAIL_PUBLIC_IP>

git clone https://github.com/amanxridex/Handover.git
cd Handover
chmod +x scripts/*.sh
./scripts/setup-lightsail.sh
```
*(Log out and log back in if Docker group permissions were just added.)*

---

## 5. Issue Let's Encrypt TLS Certificates

```bash
sudo certbot certonly --standalone \
  -d rtc.yourdomain.com \
  -d stun.yourdomain.com \
  -d turn.yourdomain.com \
  --agree-tos -m you@yourdomain.com --non-interactive

# Verify automatic renewal timer
sudo systemctl status certbot.timer
```

---

## 6. Configure Environment & Start Production Stack

```bash
cp .env.lightsail.example .env.lightsail
openssl rand -hex 32   # Use output for TURN_SHARED_SECRET
nano .env.lightsail     # Set LIGHTSAIL_PUBLIC_IP, domains, SUPABASE_DATABASE_URL, REDIS_PASSWORD, TURN_SHARED_SECRET

./scripts/deploy-lightsail.sh
```

Memory budget on 2 GB RAM (`docker-compose.lightsail.yml`):
- `rtc-server`: `768 MB` (`--max-old-space-size=640`, `MEDIASOUP_WORKERS=1`)
- `coturn`: `256 MB` (`total-quota=100`, `max-bps=256000`)
- `redis`: `192 MB` (`maxmemory 128mb`, `noeviction`)
- `nginx`: `128 MB`
- Total container limit: `1,344 MB` (leaving ~650 MB for Ubuntu kernel + 2 GB emergency swap).

---

## 7. Apply Supabase Database Migrations

Ensure migrations `009_overs_reels.sql`, `010_profile_phone.sql`, `011_audio_rooms.sql`, `012_private_1on1_calls.sql`, and `013_self_hosted_outbox_and_messaging.sql` are applied in **Supabase SQL Editor**.

---

## 8. Connect Vercel Frontend

In **Vercel → Project Settings → Environment Variables** (Production):
```env
VITE_RTC_API_URL=https://rtc.yourdomain.com
VITE_RTC_WS_URL=wss://rtc.yourdomain.com/ws
VITE_FORCE_TURN_RELAY=false
```
*(Never put `TURN_SHARED_SECRET`, `REDIS_PASSWORD`, or `SUPABASE_DATABASE_URL` in `VITE_*` variables.)*

---

## 9. Operations, Load Testing & Rollback

```bash
# Health & metrics check
./scripts/healthcheck-lightsail.sh

# Incremental load test (25, 50, 100 concurrent clients)
node scripts/load-test-rtc.mjs --http https://rtc.yourdomain.com --ws wss://rtc.yourdomain.com/ws --clients 25

# Zero-config update from main
./scripts/update-lightsail.sh

# Rollback to previous deployed commit
./scripts/rollback-lightsail.sh
```
