# HANDOVER — Persistent Background Audio Test Report

## 1. Automated & Build Verification (Observed Locally)

| Check | Command | Outcome | Notes |
|---|---|---|---|
| Production Web Build | `npm run build` (`vite build`) | PASSED | 174 modules transformed, `dist/` built in 4.18s |
| Capacitor Android Sync | `npx cap sync android` | PASSED | Synced web bundle & plugins (`@capacitor/haptics`, `@capacitor/status-bar`) |
| Android Debug APK Build | `.\gradlew.bat assembleDebug` | PASSED | Built successfully in 19s (`GRADLE_EXIT=0`) |
| Server Syntax Check | `node --check services/rtc-server/server.js` | PASSED | Exit code 0 |
| Automated Test Suite | `node --test scripts/test_audio_rooms.mjs scripts/test_private_calls.mjs scripts/test_self_hosted_rtc.mjs scripts/test_chat_voice_calling.mjs scripts/test_persistent_audio_sessions.mjs` | PASSED | 18/18 tests passed (`0` failed, `0` skipped) |

## 2. Physical Device & Native Runtime Verification Status (Blocked in Local Environment)

`adb devices` returned **zero attached devices**, and this workstation runs Windows 11 without macOS/Xcode. Consequently, the following real-device scenarios remain **NOT EXECUTED** and must be run on two physical phones before production sign-off:

- Background Audio Rooms & Private Calls with screen off for 30+ minutes (battery, RSS memory, wake-lock release verification).
- Notification drawer Mute/Unmute, Mute Audio/Unmute Audio, Return to Room/Call, Leave Room (including Host transfer confirmation), and End Call across AOSP and vendor OEM Android ROMs (Android 10–15).
- Speaker demotion (`speaker -> listener`) while app is backgrounded or screen-locked.
- Bluetooth SCO / wired headset route switches and incoming cellular PSTN call interruptions.
- Wi-Fi ↔ cellular network handoffs during locked-screen WebRTC audio sessions.
- iOS Xcode target build, signing/provisioning, Live Activity widget compilation, and physical iPhone lock-screen audio testing.
