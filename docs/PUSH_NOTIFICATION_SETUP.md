# Push Notification Setup (FCM & APNs PushKit)

Handover uses Firebase Cloud Messaging (FCM HTTP v1) and Apple Push Notification service (APNs HTTP/2 PushKit VoIP) **exclusively for OS notification delivery and background call wakeups**. All auth, PostgreSQL persistence, signaling, and media remain self-hosted on Supabase and AWS Lightsail.

---

## 1. Android — Firebase Cloud Messaging (FCM HTTP v1)

1. Open [Firebase Console](https://console.firebase.google.com/) and create/select the **Handover** project.
2. Add an Android app with package name **`com.handover.app`**.
3. Download **`google-services.json`** and place it at:
   ```text
   android/app/google-services.json
   ```
   *(This path is gitignored and never committed.)*
4. Generate a Firebase Service Account private key JSON (**Project Settings → Service Accounts → Generate new private key**).
5. Copy the JSON securely to your AWS Lightsail host:
   ```bash
   mkdir -p ~/Handover/secrets
   # upload firebase-service-account.json to ~/Handover/secrets/firebase-service-account.json
   chmod 600 ~/Handover/secrets/firebase-service-account.json
   ```
6. Set in `~/Handover/.env.lightsail`:
   ```env
   FCM_PROJECT_ID=your-firebase-project-id
   GOOGLE_APPLICATION_CREDENTIALS=/app/secrets/firebase-service-account.json
   ```

---

## 2. iOS — APNs & PushKit VoIP

1. In **Apple Developer Portal → Certificates, Identifiers & Profiles**:
   - Ensure App ID `com.handover.app` has **Push Notifications** enabled.
   - Create an **APNs Key** (`.p8`) or **VoIP Services Certificate**.
2. Upload the `.p8` key securely to `~/Handover/secrets/AuthKey_XXXXXXXXXX.p8` (`chmod 600`).
3. Set in `~/Handover/.env.lightsail`:
   ```env
   APNS_TEAM_ID=YOUR_APPLE_TEAM_ID
   APNS_KEY_ID=YOUR_APNS_KEY_ID
   APNS_PRIVATE_KEY_PATH=/app/secrets/AuthKey_XXXXXXXXXX.p8
   APNS_BUNDLE_ID=com.handover.app
   APNS_ENVIRONMENT=production
   ```

---

## 3. Payload Privacy & Expiration Rules

- Incoming call payloads include only: `eventType`, `eventId`, `callId`, `callerId`, `callerName` (masked as `"Handover User"` if lock-screen preview is disabled), `callerAvatar`, `createdAt`, `expiresAt`, `stateVersion`, `originType`.
- **Never included:** session tokens, TURN shared secrets, or message history.
- **TTL & Expiry:** `android.ttl` and `apns-expiration` are bounded by the remaining call ring window (`CALL_RING_TIMEOUT_SECONDS=30`). Native receivers also discard any push arriving at or after `expiresAt`.
- **Token Hygiene:** Invalid/unregistered tokens (`UNREGISTERED` on FCM, `410`/`BadDeviceToken` on APNs) are automatically revoked in `public.user_devices`. Logout calls `POST /api/devices/unregister`.
