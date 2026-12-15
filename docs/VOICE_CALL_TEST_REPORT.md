# Handover Voice Calling — Verification & Test Report

## 1. Automated & Build Checks Executed

| Check | Command | Observed Result |
| --- | --- | --- |
| **Frontend Production Build** | `npm run build` | **PASSED** (`171` modules transformed in `3.23s`, `dist/` generated) |
| **Capacitor Android Sync** | `npx cap sync android` | **PASSED** (`0.34s`, web assets + Capacitor plugins synced) |
| **Android Native Gradle Build** | `.\gradlew.bat assembleDebug` | **PASSED** (`BUILD SUCCESSFUL in 1m 23s`, `139` tasks, APK packaged) |
| **Backend Node Syntax Checks** | `node --check` on `server.js`, `wsServer.js`, `callController.js`, `callExpiryWorker.js`, `pushDeliveryService.js`, `rtc-protocol/index.js` | **PASSED** (0 syntax errors) |
| **Integration & Regression Suite** | `node --test scripts/test_audio_rooms.mjs scripts/test_private_calls.mjs scripts/test_self_hosted_rtc.mjs scripts/test_chat_voice_calling.mjs` | **PASSED** (`13/13` tests passed, `0` failed, `0` skipped) |
| **Audio Assets Generation** | `node scripts/generateNotificationSounds.js` | **PASSED** (`ringtone.wav`, `ringback.wav`, `call-connect.wav`, `call-end.wav`, `call-busy.wav`, `handover_ringtone.wav`) |

> **Scope Note:** `HandoverCallController` REST & WebSocket integration tests in `test_chat_voice_calling.mjs` executed against an in-process HTTP server with a mocked PostgreSQL query adapter.

---

## 2. Checks Not Executed in This Environment (Blockers)

1. **iOS Xcode Compilation (`xcodebuild`):** Not executed because the build host is Windows 11 (macOS, Xcode, and Apple Developer signing credentials are unavailable).
2. **Live FCM / APNs Push Delivery:** Not executed because `android/app/google-services.json`, Firebase service-account JSON (`GOOGLE_APPLICATION_CREDENTIALS`), and Apple APNs `.p8` credentials (`APNS_PRIVATE_KEY_PATH`) are not yet provisioned.
3. **Database Migration `014_chat_voice_calling.sql` & Lightsail Deployment:** Not applied to live production yet (awaiting user authorization to apply migration to Supabase and deploy updated `rtc-server` + `nginx` to `54.206.161.95`).
4. **Physical Device Two-Way Audio & Background Calling:** Requires two authenticated physical devices after FCM/APNs credentials are configured.

---

## 3. Mandatory Real-Device Testing Checklist (Post-Credential Setup)

### Basic Calls
- [ ] Android to Android (two authenticated users)
- [ ] Android to Web
- [ ] Web to Android
- [ ] Web to Web
- [ ] iOS to Android / iOS to iOS (once built on macOS with signing)

### Native Notifications & App States
- [ ] App open (foreground)
- [ ] App minimized / backgrounded
- [ ] Phone locked & screen turned off
- [ ] Another application in foreground
- [ ] App process swiped away / terminated normally
- [ ] Accept from notification action (`CallActionReceiver`)
- [ ] Decline from notification action (`CallActionReceiver`)
- [ ] Accept from lock screen (`IncomingCallActivity` / CallKit)
- [ ] Caller cancellation during ringing dismisses receiver UI & stops ringtone
- [ ] Delayed push after 30s expiry does not ring
- [ ] Behavior when notifications disabled or Android 14+ `USE_FULL_SCREEN_INTENT` denied (heads-up fallback)

### Active Audio & Reconnection
- [ ] Two-way Opus audio quality & mute/unmute
- [ ] Earpiece, Loudspeaker, and Bluetooth headset routing
- [ ] Background audio + screen locked during active call
- [ ] Microphone permission denied recovery & safe termination
- [ ] Wi-Fi ↔ cellular transition & forced TURN relay (`VITE_FORCE_TURN_RELAY=true`)
- [ ] Interruption by ordinary GSM/cellular phone call

### Security & Regression
- [ ] Unauthorized `/api/calls/*` rejected with `401`
- [ ] Expired call acceptance rejected with `CALL_EXPIRED`
- [ ] Multi-device simultaneous accept resolved atomically (`409 ALREADY_ACCEPTED_ON_DEVICE`)
- [ ] Busy user returns `409 USER_BUSY` without interrupting active call
- [ ] Blocked user cannot initiate calls or send DMs
- [ ] Logout clears `user_devices` push token & secure native storage
- [ ] Existing text DMs, public/private audio rooms, Raise Hand, and room-origin calls work normally
