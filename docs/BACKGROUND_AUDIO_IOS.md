# HANDOVER — iOS Background Audio & CallKit Integration

## 1. Source Implementation

Located in `ios/App/App/Calling/`:

| File | Responsibility |
|---|---|
| `HandoverAudioSessionManager.swift` | Configures `AVAudioSession` categories (`.playAndRecord` + `.voiceChat` for authorized speakers; `.playback` + `.spokenAudio` for listeners), handles audio interruptions and Bluetooth/speaker route changes, stores active session pointers in Keychain via `HandoverKeychainStore`, and updates Lock Screen `MPNowPlayingInfoCenter` + `MPRemoteCommandCenter`. |
| `HandoverAudioPlugin.swift` & `HandoverAudioPlugin.m` | Capacitor 7 bridge exposing `HandoverAudio` plugin methods and emitting `onSessionAction`, `onAudioRouteChanged`, and `onAudioInterrupted` events. |
| `HandoverCallKitManager.swift` | Existing `CXProvider` + `CXCallController` coordinator owning `AVAudioSession` exclusively during `PRIVATE_VOICE_CALL` sessions so room and call audio sessions never conflict. |

## 2. Background Modes & Platform Differences

Declared in `ios/App/App/Info.plist`:

- `UIBackgroundModes`: `voip`, `audio`, `remote-notification`
- **Private Voice Calls**: Presented via native iOS CallKit system UI (`CXProvider`) and lock-screen controls (Answer, Decline, Mute, Audio Route, End Call).
- **Audio Rooms**: iOS does not allow Android-style persistent custom notification bars with arbitrary 3-button action layouts; Handover surfaces lock-screen and Control Center metadata and play/pause/mute toggles via `MPNowPlayingInfoCenter` and `MPRemoteCommandCenter`.

## 3. Environment Blockers (macOS / Xcode)

- This workspace runs on Windows 11 without macOS, Xcode, CocoaPods, or Apple Developer signing/provisioning profiles.
- `HandoverAudioSessionManager.swift`, `HandoverAudioPlugin.swift`, and `HandoverAudioPlugin.m` have been authored cleanly alongside `HandoverCallPlugin.swift`, but **Xcode target linking (`project.pbxproj`), compilation, WidgetKit Live Activity extension bundling, and physical iPhone background audio testing must be completed on macOS with Xcode**.
