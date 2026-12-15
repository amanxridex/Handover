import Foundation
import AVFoundation
import MediaPlayer

/**
 * Coordinates iOS AVAudioSession background audio execution, Bluetooth/speaker routing,
 * interruption handling, and Lock Screen / Control Center NowPlaying integration for
 * Handover live Audio Rooms (private 1:1 calls continue using HandoverCallKitManager).
 */
final class HandoverAudioSessionManager: NSObject {
    static let shared = HandoverAudioSessionManager()

    weak var pluginDelegate: HandoverAudioPlugin?
    private(set) var activeSession: [String: Any]?
    private var pendingAction: [String: Any]?
    private var remoteCommandsConfigured = false

    private override init() {
        super.init()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleInterruption(_:)),
            name: AVAudioSession.interruptionNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleRouteChange(_:)),
            name: AVAudioSession.routeChangeNotification,
            object: nil
        )
    }

    func syncAuthContext(
        supabaseUrl: String,
        supabaseAnonKey: String,
        sessionToken: String,
        userId: String,
        apiBaseUrl: String
    ) {
        let store = HandoverKeychainStore.shared
        store.saveSecret(supabaseUrl, for: "audio_supabase_url")
        store.saveSecret(supabaseAnonKey, for: "audio_supabase_anon_key")
        store.saveSecret(sessionToken, for: "audio_session_token")
        store.saveSecret(userId, for: "audio_user_id")
        store.saveSecret(apiBaseUrl, for: "audio_api_base_url")
    }

    func startOrUpdateSession(_ payload: [String: Any]) {
        activeSession = payload
        if let jsonData = try? JSONSerialization.data(withJSONObject: payload),
           let jsonStr = String(data: jsonData, encoding: .utf8) {
            HandoverKeychainStore.shared.saveSecret(jsonStr, for: "active_audio_session")
        }

        let sessionType = (payload["sessionType"] as? String) ?? "PUBLIC_ROOM"
        let canSpeak = (payload["canSpeak"] as? Bool) ?? false
        let speakerState = (payload["speakerState"] as? String) ?? (sessionType == "PRIVATE_VOICE_CALL" ? "earpiece" : "speaker")

        // Private voice calls own AVAudioSession through CallKit (HandoverCallKitManager).
        if sessionType == "PRIVATE_VOICE_CALL" {
            clearNowPlaying()
            return
        }

        configureRoomAudioSession(canSpeak: canSpeak, speakerRoute: speakerState)
        updateNowPlayingInfo(payload)
        configureRemoteCommandsIfNeeded()
    }

    func endSession() {
        let wasRoom = (activeSession?["sessionType"] as? String) != "PRIVATE_VOICE_CALL"
        activeSession = nil
        HandoverKeychainStore.shared.saveSecret("", for: "active_audio_session")
        clearNowPlaying()
        if wasRoom {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    func setAudioRoute(_ route: String) {
        let session = AVAudioSession.sharedInstance()
        do {
            if route == "speaker" {
                try session.overrideOutputAudioPort(.speaker)
            } else {
                try session.overrideOutputAudioPort(.none)
            }
            if var cur = activeSession {
                cur["speakerState"] = route
                activeSession = cur
            }
            pluginDelegate?.emitAudioRouteChanged(route: route)
        } catch {
            // Route override depends on hardware availability
        }
    }

    func consumePendingAction() -> [String: Any]? {
        let out = pendingAction
        pendingAction = nil
        return out
    }

    private func configureRoomAudioSession(canSpeak: Bool, speakerRoute: String) {
        let session = AVAudioSession.sharedInstance()
        do {
            if canSpeak {
                try session.setCategory(
                    .playAndRecord,
                    mode: .voiceChat,
                    options: [.allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker]
                )
            } else {
                try session.setCategory(
                    .playback,
                    mode: .spokenAudio,
                    options: [.allowBluetooth, .allowBluetoothA2DP]
                )
            }
            try session.setActive(true)
            setAudioRoute(speakerRoute)
        } catch {
            // Handled cleanly; WebView fallback continues if OS rejects category change
        }
    }

    private func configureRemoteCommandsIfNeeded() {
        guard !remoteCommandsConfigured else { return }
        remoteCommandsConfigured = true

        let center = MPRemoteCommandCenter.shared()
        center.togglePlayPauseCommand.isEnabled = true
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            return self?.handleRemoteToggleAction() ?? .commandFailed
        }
        center.pauseCommand.isEnabled = true
        center.pauseCommand.addTarget { [weak self] _ in
            return self?.handleRemoteMuteAction(muted: true) ?? .commandFailed
        }
        center.playCommand.isEnabled = true
        center.playCommand.addTarget { [weak self] _ in
            return self?.handleRemoteMuteAction(muted: false) ?? .commandFailed
        }
    }

    private func handleRemoteToggleAction() -> MPRemoteCommandHandlerStatus {
        guard let session = activeSession else { return .noSuchContent }
        let canSpeak = (session["canSpeak"] as? Bool) ?? false
        if canSpeak {
            let currentlyMuted = (session["micMuted"] as? Bool) ?? true
            emitOrQueueAction(currentlyMuted ? "unmute" : "mute")
        } else {
            let playbackMuted = (session["playbackMuted"] as? Bool) ?? false
            emitOrQueueAction(playbackMuted ? "unmute_playback" : "mute_playback")
        }
        return .success
    }

    private func handleRemoteMuteAction(muted: Bool) -> MPRemoteCommandHandlerStatus {
        guard let session = activeSession else { return .noSuchContent }
        let canSpeak = (session["canSpeak"] as? Bool) ?? false
        if canSpeak {
            emitOrQueueAction(muted ? "mute" : "unmute")
        } else {
            emitOrQueueAction(muted ? "mute_playback" : "unmute_playback")
        }
        return .success
    }

    private func emitOrQueueAction(_ action: String) {
        if let delegate = pluginDelegate {
            delegate.emitSessionAction(action: action, session: activeSession)
        } else {
            var next = activeSession ?? [:]
            next["action"] = action
            pendingAction = next
        }
    }

    private func updateNowPlayingInfo(_ payload: [String: Any]) {
        let title = (payload["title"] as? String) ?? "Handover Audio Room"
        let role = ((payload["role"] as? String) ?? "listener").capitalized
        let participantCount = (payload["participantCount"] as? Int) ?? 1
        let conn = (payload["connectionState"] as? String) ?? "ACTIVE"
        let subtitle = conn == "RECONNECTING"
            ? "Reconnecting... · \(role)"
            : "LIVE · \(role) · \(participantCount) in room"

        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: subtitle,
            MPNowPlayingInfoPropertyIsLiveStream: true,
            MPNowPlayingInfoPropertyPlaybackRate: 1.0,
        ]
        if let startedAtMs = payload["startedAtMs"] as? Double, startedAtMs > 0 {
            let elapsed = max(0, (Date().timeIntervalSince1970 * 1000.0 - startedAtMs) / 1000.0)
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = elapsed
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func clearNowPlaying() {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    @objc private func handleInterruption(_ notification: Notification) {
        guard activeSession != nil,
              let info = notification.userInfo,
              let typeVal = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeVal) else {
            return
        }
        if type == .began {
            pluginDelegate?.emitAudioInterrupted(reason: "cellular_or_system_hold")
        }
    }

    @objc private func handleRouteChange(_ notification: Notification) {
        guard activeSession != nil else { return }
        let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
        let route: String
        if outputs.contains(where: { $0.portType == .bluetoothHFP || $0.portType == .bluetoothA2DP || $0.portType == .bluetoothLE }) {
            route = "bluetooth"
        } else if outputs.contains(where: { $0.portType == .builtInSpeaker }) {
            route = "speaker"
        } else {
            route = "earpiece"
        }
        pluginDelegate?.emitAudioRouteChanged(route: route)
    }
}
