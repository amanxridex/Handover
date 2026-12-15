import Foundation
import Capacitor

@objc(HandoverAudioPlugin)
public class HandoverAudioPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HandoverAudioPlugin"
    public let jsName = "HandoverAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "syncAuthContext", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startAudioSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateAudioSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endAudioSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setMicMuted", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPlaybackMuted", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAudioRoute", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSessionState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "consumePendingAction", returnType: CAPPluginReturnPromise),
    ]

    public override func load() {
        super.load()
        HandoverAudioSessionManager.shared.pluginDelegate = self
    }

    func emitSessionAction(action: String, session: [String: Any]?) {
        var payload: [String: Any] = ["action": action]
        if let s = session {
            payload["sessionId"] = s["sessionId"] ?? ""
            payload["sessionType"] = s["sessionType"] ?? ""
            payload["roomId"] = s["roomId"] ?? ""
            payload["callId"] = s["callId"] ?? ""
        }
        notifyListeners("onSessionAction", data: payload)
    }

    func emitAudioRouteChanged(route: String) {
        notifyListeners("onAudioRouteChanged", data: ["route": route])
    }

    func emitAudioInterrupted(reason: String) {
        notifyListeners("onAudioInterrupted", data: ["reason": reason])
    }

    @objc func syncAuthContext(_ call: CAPPluginCall) {
        HandoverAudioSessionManager.shared.syncAuthContext(
            supabaseUrl: call.getString("supabaseUrl") ?? "",
            supabaseAnonKey: call.getString("supabaseAnonKey") ?? "",
            sessionToken: call.getString("sessionToken") ?? "",
            userId: call.getString("userId") ?? "",
            apiBaseUrl: call.getString("apiBaseUrl") ?? ""
        )
        call.resolve(["ok": true])
    }

    @objc func startAudioSession(_ call: CAPPluginCall) {
        applySession(call)
    }

    @objc func updateAudioSession(_ call: CAPPluginCall) {
        applySession(call)
    }

    private func applySession(_ call: CAPPluginCall) {
        let payload: [String: Any] = [
            "sessionId": call.getString("sessionId") ?? "",
            "sessionType": call.getString("sessionType") ?? "PUBLIC_ROOM",
            "roomId": call.getString("roomId") ?? "",
            "callId": call.getString("callId") ?? "",
            "title": call.getString("title") ?? "Handover Audio",
            "role": call.getString("role") ?? "listener",
            "canSpeak": call.getBool("canSpeak") ?? false,
            "micMuted": call.getBool("micMuted") ?? true,
            "playbackMuted": call.getBool("playbackMuted") ?? false,
            "speakerState": call.getString("speakerState") ?? "speaker",
            "connectionState": call.getString("connectionState") ?? "ACTIVE",
            "participantCount": call.getInt("participantCount") ?? 1,
            "startedAtMs": call.getDouble("startedAtMs") ?? (Date().timeIntervalSince1970 * 1000.0),
        ]
        HandoverAudioSessionManager.shared.startOrUpdateSession(payload)
        call.resolve(["ok": true])
    }

    @objc func endAudioSession(_ call: CAPPluginCall) {
        HandoverAudioSessionManager.shared.endSession()
        call.resolve(["ok": true])
    }

    @objc func setMicMuted(_ call: CAPPluginCall) {
        let muted = call.getBool("muted") ?? true
        if var cur = HandoverAudioSessionManager.shared.activeSession {
            let canSpeak = (cur["canSpeak"] as? Bool) ?? false
            let sessionType = (cur["sessionType"] as? String) ?? ""
            if !muted && sessionType != "PRIVATE_VOICE_CALL" && !canSpeak {
                call.resolve(["ok": false, "error": "ROLE_NOT_AUTHORIZED"])
                return
            }
            cur["micMuted"] = muted
            HandoverAudioSessionManager.shared.startOrUpdateSession(cur)
        }
        call.resolve(["ok": true, "muted": muted])
    }

    @objc func setPlaybackMuted(_ call: CAPPluginCall) {
        let muted = call.getBool("muted") ?? false
        if var cur = HandoverAudioSessionManager.shared.activeSession {
            cur["playbackMuted"] = muted
            HandoverAudioSessionManager.shared.startOrUpdateSession(cur)
        }
        call.resolve(["ok": true, "playbackMuted": muted])
    }

    @objc func setAudioRoute(_ call: CAPPluginCall) {
        let route = call.getString("route") ?? "earpiece"
        HandoverAudioSessionManager.shared.setAudioRoute(route)
        call.resolve(["ok": true, "route": route])
    }

    @objc func getSessionState(_ call: CAPPluginCall) {
        call.resolve([
            "ok": true,
            "session": HandoverAudioSessionManager.shared.activeSession ?? NSNull(),
        ])
    }

    @objc func consumePendingAction(_ call: CAPPluginCall) {
        if let pending = HandoverAudioSessionManager.shared.consumePendingAction() {
            call.resolve(pending)
        } else {
            call.resolve(["ok": true, "action": NSNull()])
        }
    }
}
