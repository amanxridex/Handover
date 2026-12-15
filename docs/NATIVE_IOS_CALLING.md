# Native iOS Calling Integration (`com.handover.app`)

## 1. Architecture & Components

Located under `ios/App/App/`:

| Component | Role |
| --- | --- |
| `Calling/HandoverCallPlugin.swift` & `.m` | Capacitor 7 bridged Swift plugin (`HandoverCall`) matching the Android & JS calling contract. |
| `Calling/HandoverCallKitManager.swift` | Apple `CXProvider` + `CXCallController` + `AVAudioSession` coordinator handling native lock-screen incoming call UI, Answer/Decline/End, speaker & Bluetooth routing, and audio interruptions. |
| `Calling/HandoverVoipPushHandler.swift` | `PKPushRegistry` (`.voIP`) handler that registers PushKit VoIP device tokens and reports incoming pushes synchronously to CallKit per Apple's iOS 13+ policy. |
| `Calling/HandoverKeychainStore.swift` | iOS Keychain wrapper (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`) storing auth context & VoIP token securely and buffering pending CallKit actions before WebView readiness. |
| `AppDelegate.swift` | Initializes `HandoverVoipPushHandler.shared.registerForVoipPushes()` at app launch. |
| `Info.plist` & `App.entitlements` | Configures `NSMicrophoneUsageDescription`, `UIBackgroundModes` (`voip`, `audio`, `remote-notification`), and `aps-environment`. |

---

## 2. Apple Platform & PushKit Compliance

- **Immediate CallKit reporting:** Every incoming `.voIP` push received by `HandoverVoipPushHandler` calls `provider.reportNewIncomingCall(...)` immediately before expiry checks end stale rings, complying with Apple's requirement that PushKit VoIP pushes never wake the app silently without reporting a call.
- **Single VoIP push per invitation:** The backend sends an APNs VoIP push (`apns-push-type: voip`, `apns-topic: com.handover.app.voip`) strictly for initial `call.incoming`. Subsequent state updates and cancellation flow through the established Handover WebSocket/session.

---

## 3. Build Instructions (Requires macOS + Xcode)

```bash
npm install @capacitor/ios
npm run build
npx cap add ios   # if Xcode project wrapper not yet generated
npx cap sync ios
npx cap open ios
```

In **Xcode → Signing & Capabilities** for target `App`:
1. Set **Bundle Identifier** to `com.handover.app`.
2. Enable **Push Notifications**.
3. Enable **Background Modes** → check **Voice over IP**, **Audio, AirPlay, and Picture in Picture**, and **Remote notifications**.
4. Configure your Apple Developer Team & Provisioning Profile supporting PushKit VoIP.

---

## 4. Current Environment Limitation

The current development workspace runs on **Windows**, where macOS, Xcode, iOS Simulator, and Apple signing credentials are unavailable. All Swift/Objective-C plugin files, entitlements, and `Info.plist` configurations are implemented in source; iOS compilation and physical device verification remain pending on a macOS Xcode runner.
