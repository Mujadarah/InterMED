import Foundation

/// Shared by both entry points. This only tracks form state, never session authorization.
public struct CatalogueSignIn {
    public enum Action: Sendable { case send, resend, verify, changeEmail }
    public enum LocalChallenge: Sendable { case pending, absent }
    public enum Outcome {
        case sent(String), requestFailed, changed, verified, verificationFailed(LocalChallenge)
    }

    public struct Request: Sendable {
        fileprivate let id = UUID()
        public let action: Action
        public let address: String
        public let code: String
    }

    /// A public mailbox readiness check. Only the service can accept the address.
    public static func address(_ input: String) -> String? {
        let address = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard address.utf8.count <= 254, let separator = address.lastIndex(of: "@"),
              !address.unicodeScalars.contains(where: {
                  CharacterSet.whitespacesAndNewlines.contains($0) || CharacterSet.controlCharacters.contains($0)
              }) else { return nil }
        let local = address[..<separator]
        let domain = address[address.index(after: separator)...]
        let labels = domain.split(separator: ".", omittingEmptySubsequences: false)
        guard readyLocalPart(local), labels.count >= 2, let suffix = labels.last, suffix.count >= 2,
              labels.allSatisfy({ label in
                  !label.isEmpty && label.first != "-" && label.last != "-" &&
                      label.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" }
              }) else { return nil }
        return address
    }

    private static func readyLocalPart(_ local: Substring) -> Bool {
        guard !local.isEmpty else { return false }
        guard local.first == "\"" else { return !local.contains("@") && !local.contains("\"") }
        // An @ inside a quoted local part belongs to the mailbox name.
        guard local.count > 2, local.last == "\"" else { return false }
        var escaped = false
        for character in local.dropFirst().dropLast() {
            if escaped { escaped = false }
            else if character == "\\" { escaped = true }
            else if character == "\"" { return false }
        }
        return !escaped
    }

    public static func validCode(_ code: String) -> Bool {
        code.utf8.count == 6 && code.utf8.allSatisfy { (48...57).contains($0) }
    }

    private var draft = ""
    private var secret = ""
    private var activeID: UUID?
    public private(set) var action: Action?
    public private(set) var sentAddress: String?
    public private(set) var lastCompletion: UUID?
    public private(set) var needsFreshCode = false

    public init() {}

    public var email: String {
        get { draft }
        set { if action == nil && sentAddress == nil { draft = newValue } }
    }

    public var code: String {
        get { secret }
        set { if action == nil && sentAddress != nil { secret = newValue } }
    }

    public func canBegin(_ next: Action) -> Bool {
        guard action == nil else { return false }
        switch next {
        case .send: return sentAddress == nil && Self.address(draft) != nil
        case .resend, .changeEmail: return sentAddress != nil
        case .verify: return sentAddress != nil && Self.validCode(secret)
        }
    }

    public mutating func begin(_ next: Action) -> Request? {
        guard canBegin(next), let address = sentAddress ?? Self.address(draft) else { return nil }
        let request = Request(action: next, address: address, code: next == .verify ? secret : "")
        secret = ""
        needsFreshCode = false
        activeID = request.id
        action = next
        return request
    }

    public mutating func finish(_ request: Request, _ outcome: Outcome) -> Bool {
        guard activeID == request.id else { return false }
        draft = request.address
        switch outcome {
        case .sent(let address):
            sentAddress = address
            draft = address
        case .verificationFailed(.pending):
            break // Only local availability is known. The server may reject another attempt.
        case .verificationFailed(.absent):
            needsFreshCode = true
            sentAddress = nil
        case .changed, .requestFailed, .verified:
            sentAddress = nil
        }
        lastCompletion = request.id
        activeID = nil
        action = nil
        return true
    }
}
