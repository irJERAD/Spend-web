import Foundation
import Security

enum Keychain {
    static func get(_ k: String) -> String {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: k, kSecReturnData as String: true]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return "" }
        return String(data: d, encoding: .utf8) ?? ""
    }
    static func set(_ k: String, _ v: String) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: k]
        SecItemDelete(base as CFDictionary)
        var add = base; add[kSecValueData as String] = Data(v.utf8)
        SecItemAdd(add as CFDictionary, nil)
    }
}

struct APIError: LocalizedError { var errorDescription: String? }

final class API {
    static let shared = API()
    var server: String { get { Keychain.get("server") } set { Keychain.set("server", newValue.trimmingCharacters(in: .whitespaces)) } }
    var token: String { get { Keychain.get("token") } set { Keychain.set("token", newValue.trimmingCharacters(in: .whitespaces)) } }
    var configured: Bool { !server.isEmpty && !token.isEmpty }

    @discardableResult
    func call(_ method: String, _ path: String, _ body: [String: Any]? = nil) async throws -> Data {
        guard let url = URL(string: server.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + path) else { throw APIError(errorDescription: "Bad server address") }
        var r = URLRequest(url: url); r.httpMethod = method
        r.setValue("Bearer " + token, forHTTPHeaderField: "authorization")
        if let body { r.setValue("application/json", forHTTPHeaderField: "content-type"); r.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let (d, resp) = try await URLSession.shared.data(for: r)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 { throw APIError(errorDescription: "Wrong access token") }
        if !(200..<300).contains(code) { throw APIError(errorDescription: "Server said \(code)") }
        return d
    }
    func state() async throws -> AppState { try JSONDecoder().decode(AppState.self, from: try await call("GET", "/api/state")) }
    func rate(_ id: String, rank: String?, impulse: Bool?) async throws {
        var b: [String: Any] = ["id": id]
        if let rank { b["rank"] = rank }
        if let impulse { b["impulse"] = impulse }
        try await call("POST", "/api/rate", b)
    }
}
