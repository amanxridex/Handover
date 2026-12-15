# Native Android Calling Integration (`com.handover.app`)

## 1. Architecture & Components

Located under `android/app/src/main/java/com/handover/app/calling/`:

| Component | Role |
| --- | --- |
| `HandoverCallPlugin.java` | Capacitor 7 bridge plugin (`@CapacitorPlugin(name = "HandoverCall")`) exposing lifecycle methods, runtime permission requests, and JS event listeners. |
| `HandoverFirebaseMessagingService.java` | Receives FCM high-priority data-only payloads (`call.incoming`, `call.cancelled`, `call.missed`, `call.notification.dismiss`). Discards expired pushes (`System.currentTimeMillis() >= expiresAtMs`), deduplicates by `callId`, posts `/api/calls/:id/ringing` over HTTPS, and triggers Telecom + notification UI even when WebView is terminated. |
| `HandoverConnectionService.java` | Self-managed `android.telecom.ConnectionService` (`CAPABILITY_SELF_MANAGED`) coordinating with Android system calls, Bluetooth headsets, and cellular call interruptions (`onHold` / `onDisconnect`). |
| `HandoverCallService.java` | Foreground service (`foregroundServiceType="phoneCall|microphone"`, gating `MICROPHONE` on `RECORD_AUDIO` permission) keeping ongoing calls alive in background. |
| `CallNotificationManager.java` | Manages `IMPORTANCE_HIGH` incoming call channel (`handover_ringtone.wav`) and `NotificationCompat.CallStyle.forIncomingCall` / `forOngoingCall`, checking `canUseFullScreenIntent()` on Android 14+. |
| `IncomingCallActivity.java` | Lock-screen & full-screen incoming call activity (`setShowWhenLocked(true)`, `setTurnScreenOn(true)`). |
| `CallActionReceiver.java` | Handles Accept, Decline, and End notification buttons and invokes backend endpoints directly when WebView is cold. |
| `NativeAudioManager.java` | Manages `AudioFocus`, `MODE_IN_COMMUNICATION`, `setCommunicationDevice` (API 31+) / legacy speaker & Bluetooth SCO, proximity screen-off WakeLock, and ringtone/vibration respecting silent mode & DND. |
| `NativeCallStateStore.java` | `EncryptedSharedPreferences` (Android Keystore AES256-GCM) storing session context, active call snapshot, and pending notification actions without plaintext credential storage. |

---

## 2. Permissions Configured (`AndroidManifest.xml`)

- `INTERNET`, `ACCESS_NETWORK_STATE`
- `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`
- `POST_NOTIFICATIONS` (Android 13+ runtime)
- `VIBRATE`, `WAKE_LOCK`
- `MANAGE_OWN_CALLS`
- `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_PHONE_CALL`, `FOREGROUND_SERVICE_MICROPHONE`
- `BLUETOOTH_CONNECT` (Android 12+ runtime)
- `USE_FULL_SCREEN_INTENT` (Android 14+ special access fallback to heads-up `CallStyle` notification if disabled)

---

## 3. Build Instructions

```bash
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

For release builds with FCM enabled:
1. Place your Firebase `google-services.json` (for package `com.handover.app`) in `android/app/google-services.json` (ignored by git).
2. Re-run `./gradlew assembleDebug` or `./gradlew assembleRelease`.

---

## 4. Android Platform Limitations

- **Force-stopped state:** If a user explicitly Force Stops the app in Android Settings, Android blocks background broadcasts and FCM delivery until the user manually launches the app again.
- **Full-screen intent on Android 14+:** If the user denies `USE_FULL_SCREEN_INTENT`, `CallNotificationManager` automatically falls back to a high-priority heads-up `CallStyle` notification with functional Accept and Decline buttons.
- **Notifications disabled / Battery optimization:** OEM battery savers (MIUI/ColorOS/OneUI) or disabled notifications can delay wakeups unless the user exempts Handover or keeps notifications enabled.
