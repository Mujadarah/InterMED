#if canImport(Darwin) && canImport(Security)
import Foundation
import Security

/// One Appwrite end-user identity. Credentials are never derived from a
/// publication and requests never use service keys or an anonymous fallback.
public actor AppleCatalogueAccount {
    static let project = "6ac4b25b0012379cf3d0"
    static let accountID = "intermed-personal-ios"
    static let endpoint = "https://fra.cloud.appwrite.io/v1"

    public enum Failure: Error, Equatable, Sendable {
        case invalidEmail, invalidCode, invalidResponse, unauthorized, transport, keychain
    }

    struct Credential: Codable, Equatable, Sendable {
        let cookie: String
        let expires: Date
    }

    private struct EmailToken: Decodable {
        let id: String
        private enum CodingKeys: String, CodingKey { case id = "$id" }
    }

    private struct CreatedSession: Decodable {
        let userId: String
        let expire: String
    }

    private struct AppwriteUser: Decodable {
        let id: String
        private enum CodingKeys: String, CodingKey { case id = "$id" }
    }

    private var pendingToken: String?
    private var locallyBlocked = false
    private let serviceName = (Bundle.main.bundleIdentifier ?? "InterMED") + ".private-anmdmr"
    private static let keychainAccount = "catalogue-session"

    public init() {}

    public func sendEmailCode(to email: String) async throws -> String {
        pendingToken = nil
        let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard address.utf8.count <= 254, address.contains("@"),
              !address.unicodeScalars.contains(where: {
                  CharacterSet.whitespacesAndNewlines.contains($0) || CharacterSet.controlCharacters.contains($0)
              }) else { throw Failure.invalidEmail }
        let (bytes, _) = try await request("/account/tokens/email", method: "POST",
                                           body: ["userId": Self.accountID, "email": address])
        let token = try JSONDecoder().decode(EmailToken.self, from: bytes)
        guard !token.id.isEmpty, token.id.utf8.count <= 128 else { throw Failure.invalidResponse }
        pendingToken = token.id
        return address
    }

    public func cancelPendingEmailCode() { pendingToken = nil }

    public func verifyEmailCode(_ code: String) async throws {
        guard let token = pendingToken, code.utf8.count == 6,
              code.utf8.allSatisfy({ (48...57).contains($0) }) else { throw Failure.invalidCode }
        let (bytes, response) = try await request("/account/sessions/token", method: "POST",
                                                   body: ["tokenId": token, "secret": code])
        pendingToken = nil
        let session = try JSONDecoder().decode(CreatedSession.self, from: bytes)
        guard session.userId == Self.accountID, let expiry = Self.expiration(session.expire), expiry > .now,
              let url = response.url, let rawCookie = response.value(forHTTPHeaderField: "Set-Cookie"),
              let cookie = Self.sessionCookie(from: rawCookie, for: url)
        else { throw Failure.unauthorized }
        let credential = Credential(cookie: cookie, expires: expiry)
        let (account, _) = try await request("/account", method: "GET", credential: credential)
        guard try JSONDecoder().decode(AppwriteUser.self, from: account).id == Self.accountID
        else { throw Failure.unauthorized }
        try store(credential)
        locallyBlocked = false
    }

    public var authorizedUntil: Date? { credential()?.expires }

    func credential() -> Credential? {
        guard !locallyBlocked else { return nil }
        var query = keychainQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data,
              let credential = try? JSONDecoder().decode(Credential.self, from: data),
              credential.expires > .now
        else { return nil }
        return credential
    }

    public func signOutLocal() throws {
        pendingToken = nil
        locallyBlocked = true
        let status = SecItemDelete(keychainQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.keychain }
    }

    func reject(_ invalid: Credential) {
        guard credential() == invalid else { return }
        try? signOutLocal()
    }

    private var keychainQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: serviceName,
         kSecAttrAccount as String: Self.keychainAccount,
         kSecAttrSynchronizable as String: false]
    }

    private func store(_ credential: Credential) throws {
        let data = try JSONEncoder().encode(credential)
        let attributes: [String: Any] = [kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let status = SecItemUpdate(keychainQuery as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            let item = keychainQuery.merging(attributes) { _, value in value }
            guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw Failure.keychain }
        } else if status != errSecSuccess {
            throw Failure.keychain
        }
    }

    static func sessionCookie(from header: String, for url: URL) -> String? {
        guard url.scheme == "https", url.host == "fra.cloud.appwrite.io" else { return nil }
        let cookieName = "a_session_" + project
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: url)
        let cookie = cookies.first(where: { $0.name == cookieName && $0.isSecure })
        guard let cookie, !cookie.value.isEmpty, cookie.value.utf8.count <= 4096,
              cookie.value.utf8.allSatisfy({
                  // RFC 6265 cookie-octet; disallow new header or cookie separators.
                  $0 == 0x21 || (0x23...0x2b).contains($0) || (0x2d...0x3a).contains($0)
                      || (0x3c...0x5b).contains($0) || (0x5d...0x7e).contains($0)
              }) else { return nil }
        return cookieName + "=" + cookie.value
    }

    private static func expiration(_ raw: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: raw) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: raw)
    }

    static func applyClientHeaders(to request: inout URLRequest) {
        request.setValue(project, forHTTPHeaderField: "X-Appwrite-Project")
        request.setValue("2.7.2", forHTTPHeaderField: "X-Appwrite-Response-Format")
        if let bundleID = Bundle.main.bundleIdentifier {
            #if os(iOS)
            request.setValue("appwrite-ios://" + bundleID, forHTTPHeaderField: "Origin")
            #else
            request.setValue("appwrite-macos://" + bundleID, forHTTPHeaderField: "Origin")
            #endif
        }
    }

    private func request(_ path: String, method: String, body: [String: String]? = nil,
                         credential: Credential? = nil) async throws -> (Data, HTTPURLResponse) {
        guard let url = URL(string: Self.endpoint + path) else { throw Failure.invalidResponse }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        Self.applyClientHeaders(to: &request)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        if let credential { request.setValue(credential.cookie, forHTTPHeaderField: "Cookie") }
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.url == url else { throw Failure.invalidResponse }
        if http.statusCode == 401 || http.statusCode == 403 { throw Failure.unauthorized }
        guard (200...299).contains(http.statusCode), response.expectedContentLength <= 128 * 1024
        else { throw Failure.transport }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 128 * 1024 else { throw Failure.invalidResponse }
            data.append(byte)
        }
        return (data, http)
    }
}
#endif
