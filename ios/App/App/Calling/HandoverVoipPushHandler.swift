import Foundation
import PushKit

/**
 * PushKit VoIP delegate dedicated exclusively to incoming Handover voice call
 * wakeups; reports every valid non-expired invitation directly to CallKit.
 */
final class HandoverVoipPushHandler: NSObject, PKPushRegistryDelegate {
    static let shared = HandoverVoipPushHandler()
    private var registry: PKPushRegistry?
    private(set) var latestVoipToken: String = ""

    private override init() {
        super.init()
    }

    func registerForVoipPushes() {
        if registry != nil { return }
        let reg = PKPushRegistry(queue: DispatchQueue.main)
        reg.delegate = self
        reg.desiredPushTypes = [.voIP]
        self.registry = reg
    }

    func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
        guard type == .voIP else { return }
        let token = pushCredentials.token.map { String(format: "%02.2hhx", $0) }.joined()
        latestVoipToken = token
        HandoverKeychainStore.shared.saveSecret(token, for: "voip_token")
        HandoverCallKitManager.shared.pluginDelegate?.emitPushToken(token: token)
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        guard type == .voIP else { return }
        latestVoipToken = ""
        HandoverKeychainStore.shared.saveSecret("", for: "voip_token")
    }

    func pushRegistry(
        _ registry: PKPushRegistry,
        didReceiveIncomingPushWith payload: PKPushPayload,
        for type: PKPushType,
        completion: @escaping () -> Void
    ) {
        guard type == .voIP else {
            completion()
            return
        }

        let dict = payload.dictionaryPayload
        let callId = (dict["callId"] as? String) ?? ""
        let callerName = (dict["callerName"] as? String) ?? "Handover Member"

        // Always report immediately to CallKit on iOS 13+ when PushKit wakes the app
        HandoverCallKitManager.shared.reportIncomingCall(callId: callId, callerName: callerName) { _ in
            // If payload was already expired on arrival, immediately end the CallKit ring
            if let expStr = dict["expiresAt"] as? String,
               let expDate = ISO8601DateFormatter().date(from: expStr),
               expDate <= Date() {
                HandoverCallKitManager.shared.endCall(callId: callId, reason: .unanswered)
            }
            completion()
        }
    }
}
