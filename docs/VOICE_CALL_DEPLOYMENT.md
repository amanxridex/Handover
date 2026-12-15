# Voice Call Deployment Runbook (Vercel + Supabase + AWS Lightsail)

## 1. Apply Supabase Migration

Run `supabase/migrations/014_chat_voice_calling.sql` against your Supabase PostgreSQL project (`vjhadnhizidigrccrsna`) via Supabase SQL Editor or `psql`:

- Creates `user_blocks`, `user_devices`, `call_sessions`, `call_events`, `call_history`.
- Extends `user_settings` with voice call privacy & notification columns.
- Updates `is_user_busy_for_call`, `get_direct_messages`, `get_my_direct_threads`, and `send_direct_message`.

---

## 2. AWS Lightsail (`54.206.161.95`) Update

1. Ensure `~/Handover/.env.lightsail` includes:
   ```env
   CALL_RING_TIMEOUT_SECONDS=30
   CALL_RECONNECT_TIMEOUT_SECONDS=25
   MAX_CONCURRENT_PRIVATE_CALLS=50
   FCM_PROJECT_ID=...
   GOOGLE_APPLICATION_CREDENTIALS=/app/secrets/firebase-service-account.json
   APNS_TEAM_ID=...
   APNS_KEY_ID=...
   APNS_PRIVATE_KEY_PATH=/app/secrets/AuthKey_XXXXXXXXXX.p8
   APNS_BUNDLE_ID=com.handover.app
   APNS_ENVIRONMENT=production
   ```
2. Pull latest `main` and rebuild/restart `rtc-server` and `nginx` (which adds `/api/calls/` and `/api/devices/` proxy routes):
   ```bash
   cd ~/Handover
   git pull origin main
   sudo docker compose --env-file .env.lightsail -f docker-compose.lightsail.yml up -d --build rtc-server nginx
   ```
3. Verify health and metrics:
   ```bash
   curl -fsS https://rtc.playstax.xyz/health
   curl -fsS http://127.0.0.1:4000/metrics | grep handover_calls
   ```

---

## 3. Vercel Environment Variables (Non-Secret Only)

In **Vercel → Project Settings → Environment Variables**:
- `VITE_RTC_API_URL=https://rtc.playstax.xyz`
- `VITE_RTC_WS_URL=wss://rtc.playstax.xyz/ws`
- `VITE_FORCE_TURN_RELAY=false` (set `true` if strict TURN-only peer IP masking is desired)
- `VITE_CALL_RECONNECT_TIMEOUT_SECONDS=25`

Trigger a **Production Redeploy** after updating variables.
