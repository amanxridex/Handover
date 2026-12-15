# HANDOVER — Android Background Audio & Ongoing Services

## 1. Native Components

Package: `com.handover.app.audio` (coordinating with `com.handover.app.calling`)

| Component | Responsibility |
|---|---|
| `HandoverAudioPlugin` | Capacitor 7 bridge (`HandoverAudio`) syncing room/call metadata, mic mute, playback mute, audio route, auth context, and `onNewIntent` return-to-session navigation. |
| `HandoverAudioService` | Foreground service for `PUBLIC_ROOM` and `PRIVATE_ROOM` using `mediaPlayback` (listeners) or `mediaPlayback\|microphone` (authorized speakers with `RECORD_AUDIO`), sharing `NativeAudioManager` + a bounded `PARTIAL_WAKE_LOCK` (released immediately on exit). |
| `AudioSessionNotificationManager` | Builds and updates `handover_ongoing_rooms_v1` (rooms) and `handover_ongoing_calls_v1` (`CallStyle` ongoing call notifications with chronometer, mic state, Mute/Unmute, Return, End Call). |
| `AudioSessionActionReceiver` | Non-exported `BroadcastReceiver` handling notification buttons even when the WebView is suspended or cold-starting. |
| `NativeAudioStateStore` | `EncryptedSharedPreferences` store holding non-credential session state, short-lived Supabase session token, pending offline/cold-start actions, and direct REST callers for `update_audio_room_mic_state`, `leave_audio_room`, and `/api/calls/:id/media-state`. |

## 2. Manifest Permissions & Foreground Service Types

Declared in `android/app/src/main/AndroidManifest.xml`:

- `android.permission.FOREGROUND_SERVICE`
- `android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK` (added for Audio Room listener playback)
- `android.permission.FOREGROUND_SERVICE_PHONE_CALL`
- `android.permission.FOREGROUND_SERVICE_MICROPHONE` (only engaged when role is `host|admin|speaker` or active 1:1 call AND `RECORD_AUDIO` runtime permission is granted)
- `android.permission.RECORD_AUDIO`, `android.permission.MODIFY_AUDIO_SETTINGS`, `android.permission.BLUETOOTH_CONNECT`, `android.permission.WAKE_LOCK`, `android.permission.POST_NOTIFICATIONS`

## 3. Audio Routing & System Interruptions

- `NativeAudioManager.activateRoomAudioSession(canSpeak, route)`:
  - Configures `MODE_IN_COMMUNICATION` + `USAGE_VOICE_COMMUNICATION` for speaking roles, and `MODE_NORMAL` + `USAGE_MEDIA` for listeners.
  - Only acquires `PROXIMITY_SCREEN_OFF_WAKE_LOCK` during 1:1 voice calls on `earpiece` (never turns the screen off during Audio Rooms).
  - Listens for `AudioManager.AUDIOFOCUS_LOSS` / `AUDIOFOCUS_LOSS_TRANSIENT` (e.g., incoming PSTN cellular call) and emits `onAudioInterrupted("cellular_or_system_hold")` so Handover mutes the mic without auto-unmuting afterward.

## 4. Background WebRTC Media Notes & Platform Limits

- Holding an active Android Foreground Service + `PARTIAL_WAKE_LOCK` + `AudioFocus` keeps the Chromium WebView process scheduled while minimized or screen-locked on standard AOSP/Pixel configurations.
- **OEM Battery Savers / Force-Stop**: Aggressive vendor task killers (e.g. MIUI, ColorOS, OneUI Sleeping Apps) or explicit user Force Stop can terminate the WebView process or sever network sockets; Handover persists session pointers and reconciles live room state on relaunch, never faking an active audio stream after OS termination.
- **Physical Device Verification Required**: Extended 30-minute screen-off battery, Doze mode, and vendor ROM WebRTC continuity remain unverified until executed on physical Android hardware.
