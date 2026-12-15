import Foundation
import AVFoundation
import CallKit

/**
 * Apple CallKit CXProvider + CXCallController + AVAudioSession coordinator.
 * Manages native iOS incoming call UI, lock-screen presentation, audio interruptions,
 * Bluetooth/speaker routing, and outgoing/incoming CallKit lifecycle synchronization.
 */
final class HandoverCallKitManager: NSObject, CXProviderDelegate {
    static let shared = HandoverCallKitManager()

    private let provider: CXProvider
    private let callController = CXCallController()
    private var callIdToUuid: [String: UUID] = [:]
    private var uuidToCallId: [UUID: String] = [:]
    private(set) var activeCallSnapshot: [String: Any]?

    weak var pluginDelegate: HandoverCallPlugin?

    private override init() {
        let config = CXProviderConfiguration(localizedName: "Handover")
        config.supportsVideo = false
        config.maximumCallsPerCallGroup = 1
        config.maximumCallGroups = 1
        config.supportedHandleTypes = [.generic]
        config.includesCallsInRecents = true
        config.ringtoneSound = "handover_ringtone.wav"

        self.provider = CXProvider(configuration: config)
        super.init()
        self.provider.setDelegate(self, queue: nil)

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAudioRouteChange(_:)),
            name: AVAudioSession.routeChangeNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAudioInterruption(_:)),
            name: AVAudioSession.interruptionNotification,
            object: nil
        )
    }

    func reportIncomingCall(callId: String, callerName: String, completion: ((Error?) -> Void)? = nil) {
        guard !callId.isEmpty else {
            completion?(nil)
            return
        }

        let uuid = callIdToUuid[callId] ?? UUID()
        callIdToUuid[callId] = uuid
        uuidToCallId[uuid] = callId

        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: callerName)
        update.localizedCallerName = callerName
        update.hasVideo = false
        update.supportsHolding = true
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false

        activeCallSnapshot = [
            "callId": callId,
            "callerName": callerName,
            "direction": "incoming",
            "state": "RINGING",
        ]

        // Promptly report incoming VoIP push to CallKit as required by Apple PushKit policy
        provider.reportNewIncomingCall(with: uuid, update: update) { [weak self] err in
            if err == nil {
                HandoverKeychainStore.shared.postCallAction(callId: callId, actionPath: "ringing")
                self?.pluginDelegate?.emitIncomingCall(callId: callId, callerName: callerName)
            }
            completion?(err)
        }
    }

    func startOutgoingCall(callId: String, peerName: String) {
        guard !callId.isEmpty else { return }
        let uuid = callIdToUuid[callId] ?? UUID()
        callIdToUuid[callId] = uuid
        uuidToCallId[uuid] = callId

        activeCallSnapshot = [
            "callId": callId,
            "peerName": peerName,
            "direction": "outgoing",
            "state": "INITIATED",
        ]

        let handle = CXHandle(type: .generic, value: peerName)
        let action = CXStartCallAction(call: uuid, handle: handle)
        action.isVideo = false
        callController.request(CXTransaction(action: action)) { _ in }
    }

    func reportCallConnected(callId: String) {
        guard let uuid = callIdToUuid[callId] else { return }
        provider.reportOutgoingCall(with: uuid, connectedAt: Date())
    }

    func endCall(callId: String, reason: CXCallEndedReason = .remoteEnded) {
        guard let uuid = callIdToUuid.removeValue(forKey: callId) else {
            activeCallSnapshot = nil
            return
        }
        uuidToCallId.removeValue(forKey: uuid)
        activeCallSnapshot = nil
        provider.reportCall(with: uuid, endedAt: Date(), reason: reason)
    }

    func setMuted(callId: String, muted: Bool) {
        guard let uuid = callIdToUuid[callId] else { return }
        let action = CXSetMutedCallAction(call: uuid, muted: muted)
        callController.request(CXTransaction(action: action)) { _ in }
    }

    func setAudioRoute(_ route: String) {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .allowBluetoothA2DP])
            if route == "speaker" {
                try session.overrideOutputAudioPort(.speaker)
            } else {
                try session.overrideOutputAudioPort(.none)
            }
            pluginDelegate?.emitAudioRouteChanged(route: route)
        } catch {
            // Ignore audio route errors on unsupported simulators
        }
    }

    // MARK: - CXProviderDelegate

    func providerDidReset(_ provider: CXProvider) {
        callIdToUuid.removeAll()
        uuidToCallId.removeAll()
        activeCallSnapshot = nil
        deactivateAudioSession()
    }

    func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
        configureVoiceAudioSession()
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        configureVoiceAudioSession()
        if let callId = uuidToCallId[action.callUUID] {
            HandoverKeychainStore.shared.savePendingAction(action: "accept", callId: callId)
            HandoverKeychainStore.shared.postCallAction(callId: callId, actionPath: "accept")
            pluginDelegate?.emitCallAccepted(callId: callId)
        }
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        if let callId = uuidToCallId.removeValue(forKey: action.callUUID) {
            callIdToUuid.removeValue(forKey: callId)
            let isIncomingUnanswered = (activeCallSnapshot?["state"] as? String) == "RINGING"
            activeCallSnapshot = nil
            if isIncomingUnanswered {
                HandoverKeychainStore.shared.savePendingAction(action: "decline", callId: callId)
                HandoverKeychainStore.shared.postCallAction(callId: callId, actionPath: "decline")
                pluginDelegate?.emitCallDeclined(callId: callId)
            } else {
                HandoverKeychainStore.shared.postCallAction(callId: callId, actionPath: "end")
                pluginDelegate?.emitCallEnded(callId: callId, reason: "callkit_end")
            }
        }
        deactivateAudioSession()
        action.fulfill()
    }

    func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        action.fulfill()
    }

    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        configureVoiceAudioSession()
    }

    func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        deactivateAudioSession()
    }

    private func configureVoiceAudioSession() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .allowBluetoothA2DP])
            try session.setActive(true)
        } catch {
            // Audio session unavailable
        }
    }

    private func deactivateAudioSession() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    @objc private func handleAudioRouteChange(_ notification: Notification) {
        let session = AVAudioSession.sharedInstance()
        let outputs = session.currentRoute.outputs
        var route = "earpiece"
        for out in outputs {
            if out.portType == .builtInSpeaker { route = "speaker"; break }
            if out.portType == .bluetoothHFP || out.portType == .bluetoothA2DP || out.portType == .bluetoothLE {
                route = "bluetooth"; break
            }
        }
        pluginDelegate?.emitAudioRouteChanged(route: route)
    }

    @objc private func handleAudioInterruption(_ notification: Notification) {
        guard let info = notification.userInfo,
              let typeVal = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeVal) else { return }
        if type == .began {
            pluginDelegate?.emitCallInterrupted(reason: "ios_audio_interruption_began")
        }
    }
}
