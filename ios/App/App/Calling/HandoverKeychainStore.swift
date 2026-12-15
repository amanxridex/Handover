import Foundation
import Security

/**
 * Keychain-backed secure store for iOS native VoIP session context and pending
 * CallKit actions triggered before the Capacitor WebView initializes.
 */
final class HandoverKeychainStore {
    static let shared = HandoverKeychainStore()
    private let service = "com.handover.app.calling"
    private let defaults = UserDefaults.standard
    private var seenCallIds = Set<String>()

    private init() {}

    func saveSecret(_ value: String, for key: String) {
        let data = Data(value.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
        SecItemDelete(query as CFDictionary)
        if value.isEmpty { return }
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(addQuery as CFDictionary, nil)
    }

    func readSecret(for key: String) -> String {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data,
              let str = String(data: data, encoding: .utf8) else {
            return ""
        }
        return str
    }

    func saveAuthContext(apiBaseUrl: String, sessionToken: String, userId: String, installationId: String) {
        saveSecret(apiBaseUrl, for: "api_base_url")
        saveSecret(sessionToken, for: "session_token")
        saveSecret(userId, for: "user_id")
        saveSecret(installationId, for: "installation_id")
    }

    func markCallSeenIfNew(_ callId: String) -> Bool {
        guard !callId.isEmpty else { return false }
        if seenCallIds.count > 250 { seenCallIds.removeAll() }
        return seenCallIds.insert(callId).inserted
    }

    func savePendingAction(action: String, callId: String) {
        let payload: [String: Any] = [
            "action": action,
            "callId": callId,
            "ts": Date().timeIntervalSince1970 * 1000,
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload),
           let str = String(data: data, encoding: .utf8) {
            defaults.set(str, forKey: "handover_pending_call_action")
        }
    }

    func consumePendingAction() -> [String: Any]? {
        guard let raw = defaults.string(forKey: "handover_pending_call_action"),
              let data = raw.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        defaults.removeObject(forKey: "handover_pending_call_action")
        let ts = obj["ts"] as? Double ?? 0
        if (Date().timeIntervalSince1970 * 1000) - ts > 60_000 {
            return nil
        }
        return obj
    }

    func postCallAction(callId: String, actionPath: String) {
        let baseUrl = readSecret(for: "api_base_url")
        let token = readSecret(for: "session_token")
        let deviceId = readSecret(for: "installation_id")
        guard !callId.isEmpty, !baseUrl.isEmpty, !token.isEmpty else { return }

        let cleanBase = baseUrl.hasSuffix("/") ? String(baseUrl.dropLast()) : baseUrl
        guard let url = URL(string: "\(cleanBase)/api/calls/\(callId)/\(actionPath)") else { return }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 8
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue(token, forHTTPHeaderField: "x-session-token")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["deviceId": deviceId])
        URLSession.shared.dataTask(with: req).resume()
    }
}
