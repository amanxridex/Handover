import Foundation
import Capacitor
import CallKit

@objc(HandoverCallPlugin)
public class HandoverCallPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HandoverCallPlugin"
    public let jsName = "HandoverCall"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "initializeCalling", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncAuthContext", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "registerDevice", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startOutgoingCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reportIncomingCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "acceptCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "declineCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setMuted", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAudioRoute", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getActiveCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPendingCallAction", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPermissionsStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestCallPermissions", returnType: CAPPluginReturnPromise),
    ]

    public override func load() {
        HandoverCallKitManager.shared.pluginDelegate = self
        HandoverVoipPushHandler.shared.registerForVoipPushes()
    }

    func emitIncomingCall(callId: String, callerName: String) {
        notifyListeners("onIncomingCall", data: ["callId": callId, "callerName": callerName])
    }

    func emitCallAccepted(callId: String) {
        notifyListeners("onCallAccepted", data: ["callId": callId])
    }

    func emitCallDeclined(callId: String) {
        notifyListeners("onCallDeclined", data: ["callId": callId])
    }

    func emitCallEnded(callId: String, reason: String) {
        notifyListeners("onCallEnded", data: ["callId": callId, "reason": reason])
    }

    func emitAudioRouteChanged(route: String) {
        notifyListeners("onAudioRouteChanged", data: ["route": route])
    }

    func emitCallInterrupted(reason: String) {
        notifyListeners("onCallInterrupted", data: ["reason": reason])
    }

    func emitPushToken(token: String) {
        notifyListeners("onPushToken", data: ["platform": "ios", "tokenType": "apns_voip", "token": token])
    }

    @objc func initializeCalling(_ call: CAPPluginCall) {
        HandoverVoipPushHandler.shared.registerForVoipPushes()
        let cached = HandoverKeychainStore.shared.readSecret(for: "voip_token")
        var res: [String: Any] = ["ok": true, "platform": "ios"]
        if !cached.isEmpty { res["voipToken"] = cached }
        call.resolve(res)
    }

    @objc func syncAuthContext(_ call: CAPPluginCall) {
        HandoverKeychainStore.shared.saveAuthContext(
            apiBaseUrl: call.getString("apiBaseUrl") ?? "",
            sessionToken: call.getString("sessionToken") ?? "",
            userId: call.getString("userId") ?? "",
            installationId: call.getString("installationId") ?? ""
        )
        call.resolve(["ok": true])
    }

    @objc func registerDevice(_ call: CAPPluginCall) {
        let cached = HandoverKeychainStore.shared.readSecret(for: "voip_token")
        call.resolve(["ok": true, "voipToken": cached])
    }

    @objc func startOutgoingCall(_ call: CAPPluginCall) {
        let callId = call.getString("callId") ?? ""
        let peerName = call.getString("peerName") ?? "Handover Member"
        HandoverCallKitManager.shared.startOutgoingCall(callId: callId, peerName: peerName)
        call.resolve(["ok": true])
    }

    @objc func reportIncomingCall(_ call: CAPPluginCall) {
        let callId = call.getString("callId") ?? ""
        let callerName = call.getString("callerName") ?? "Handover Member"
        if HandoverKeychainStore.shared.markCallSeenIfNew(callId) {
            HandoverCallKitManager.shared.reportIncomingCall(callId: callId, callerName: callerName)
        }
        call.resolve(["ok": true])
    }

    @objc func acceptCall(_ call: CAPPluginCall) {
        let callId = call.getString("callId") ?? ""
        HandoverCallKitManager.shared.reportCallConnected(callId: callId)
        call.resolve(["ok": true])
    }

    @objc func declineCall(_ call: CAPPluginCall) {
        let callId = call.getString("callId") ?? ""
        HandoverCallKitManager.shared.endCall(callId: callId, reason: .declinedElsewhere)
        call.resolve(["ok": true])
    }

    @objc func cancelCall(_ call: CAPPluginCall) {
        let callId = call.getString("callId") ?? ""
        HandoverCallKitManager.shared.endCall(callId: callId, reason: .remoteEnded)
        call.resolve(["ok": true])
    }

    @objc func endCall(_ call: CAPPluginCall) {
        let callId = call.getString("callId") ?? ""
        HandoverCallKitManager.shared.endCall(callId: callId, reason: .remoteEnded)
        call.resolve(["ok": true])
    }

    @objc func setMuted(_ call: CAPPluginCall) {
        let callId = call.getString("callId") ?? ""
        let muted = call.getBool("muted") ?? false
        HandoverCallKitManager.shared.setMuted(callId: callId, muted: muted)
        call.resolve(["ok": true])
    }

    @objc func setAudioRoute(_ call: CAPPluginCall) {
        let route = call.getString("route") ?? "earpiece"
        HandoverCallKitManager.shared.setAudioRoute(route)
        call.resolve(["ok": true, "route": route])
    }

    @objc func getActiveCall(_ call: CAPPluginCall) {
        if let active = HandoverCallKitManager.shared.activeCallSnapshot {
            call.resolve(["ok": true, "activeCall": active])
        } else {
            call.resolve(["ok": true, "activeCall": NSNull()])
        }
    }

    @objc func getPendingCallAction(_ call: CAPPluginCall) {
        if let pending = HandoverKeychainStore.shared.consumePendingAction() {
            call.resolve(["ok": true, "action": pending["action"] ?? "", "callId": pending["callId"] ?? ""])
        } else {
            call.resolve(["ok": true, "action": NSNull()])
        }
    }

    @objc func getPermissionsStatus(_ call: CAPPluginCall) {
        call.resolve(["ok": true, "recordAudio": true, "notifications": true])
    }

    @objc func requestCallPermissions(_ call: CAPPluginCall) {
        call.resolve(["ok": true, "recordAudio": true, "notifications": true])
    }
}
