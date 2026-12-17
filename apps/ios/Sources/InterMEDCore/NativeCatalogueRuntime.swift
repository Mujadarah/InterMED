#if canImport(CryptoKit) && canImport(Darwin)
import CryptoKit
import Foundation

func appleCatalogueDigest(_ data: Data) -> String {
    let digits = Array("0123456789abcdef".utf8)
    let hex = SHA256.hash(data: data).flatMap { byte in
        [digits[Int(byte >> 4)], digits[Int(byte & 0x0f)]]
    }
    return "sha256:" + String(decoding: hex, as: UTF8.self)
}

public struct NativeApprovedCatalogue: Sendable {
    public let manifest: NativeCatalogueManifest
    public let recoveredPrevious: Bool
    public let validUntil: Date
    private let clock: @Sendable () -> Date
    private let display: CatalogueDisplayProjection

    fileprivate init(manifest: NativeCatalogueManifest, recoveredPrevious: Bool,
                     validUntil: Date, clock: @escaping @Sendable () -> Date, display: CatalogueDisplayProjection) {
        self.validUntil = validUntil
        self.clock = clock
        self.manifest = manifest
        self.recoveredPrevious = recoveredPrevious
        self.display = display
    }

    public func search(_ query: String) -> CatalogueSearchResults {
        guard clock() < validUntil else { return CatalogueSearchResults(matches: [], total: 0) }
        return display.catalogueIndex.search(query)
    }

    public func favoriteAvailability(_ id: String) -> NativeFavoriteAvailability {
        guard clock() < validUntil else { return .notCheckable }
        return NativeFavoriteAvailability(checked: true, sourceStatus: display.record(id: id)?.status)
    }

    public func medicine(_ id: String) -> CatalogueDisplayRecord? {
        guard clock() < validUntil else { return nil }
        return display.record(id: id)
    }
}

/// Owns the authorized offline catalogue. The no-grant initialization is the
/// default for both developer and release builds; it will never make a request.
public actor NativeCatalogueRuntime {
    public enum Failure: Error, Equatable, Sendable {
        case noGrant, invalidPublicationTime, invalidStoredGeneration
    }

    private static let trustedShellTestGrants: [ShellTestCatalogueApproval] = []
    private let grants: [ShellTestCatalogueApproval]
    private let store: OfflineCatalogueStore
    private let loader: any NativeCatalogueLoading
    private let clock: @Sendable () -> Date
    private var revision: UInt64 = 0

    public init(directory: URL) {
        self.init(directory: directory, grants: Self.trustedShellTestGrants,
                  loader: AppleCatalogueLoader(), clock: { Date() })
    }

    init(directory: URL, grants: [ShellTestCatalogueApproval], loader: any NativeCatalogueLoading,
         clock: @escaping @Sendable () -> Date) {
        self.grants = grants
        self.loader = loader
        self.clock = clock
        self.store = OfflineCatalogueStore(directory: directory) { generation in
            _ = try Self.checkedSnapshot(generation, grants: grants, now: clock())
        }
    }

    /// The interface can identify a missing authorization without a network
    /// request or examining a previously stored catalogue.
    public var hasCurrentGrant: Bool { grants.contains { clock() < $0.validUntil } }

    public func current() async throws -> NativeApprovedCatalogue? {
        guard hasCurrentGrant else { return nil }
        let started = revision
        guard let stored = try await store.current(), revision == started else { return nil }
        let validated = try Self.checkedSnapshot(stored.generation, grants: grants, now: clock())
        guard let manifest = stored.generation.stamp.manifest else { throw Failure.invalidStoredGeneration }
        let view = try CatalogueDisplayProjection(validatedSnapshot: validated.snapshot)
        guard clock() < validated.validUntil else { throw Failure.noGrant }
        return .init(manifest: manifest, recoveredPrevious: stored.recoveredPrevious,
                     validUntil: validated.validUntil, clock: clock, display: view)
    }

    /// Reopen a verified local catalogue without using the network. Only a
    /// first launch with an active grant and no local copy downloads a candidate.
    public func openOrDownload() async throws -> NativeApprovedCatalogue? {
        guard hasCurrentGrant else { return nil }
        let started = revision
        if let cached = try await current() { return cached }
        try Task.checkCancellation()
        guard revision == started, hasCurrentGrant else { return nil }
        return try await update()
    }

    public func clearLocalCatalogue() async throws {
        revision &+= 1
        try await store.clear()
    }

    /// A failed check/download does not discard the current visible generation.
    public func update() async throws -> NativeApprovedCatalogue? {
        guard hasCurrentGrant else { throw Failure.noGrant }
        let started = revision
        let expected = await store.accessEpoch
        let current = try await store.current()
        guard revision == started else { throw OfflineCatalogueStore.Failure.clearedDuringUpdate }
        let known = current?.generation.stamp
        let eligibleGrants = grants
        let now = clock
        let downloaded = try await loader.checkAndDownload(currentIdentity: known?.identity,
                                                           currentChecksum: known?.checksum) { manifest in
            eligibleGrants.contains { $0.generationID.utf8.elementsEqual(manifest.identity.utf8) &&
                $0.checksum == manifest.checksum && now() < $0.validUntil }
        }
        guard revision == started else { throw OfflineCatalogueStore.Failure.clearedDuringUpdate }
        if let downloaded {
            let manifest = downloaded.manifest
            guard let publishedAt = Self.publicationDate(manifest.publicationDate) else {
                throw Failure.invalidPublicationTime
            }
            let generation = OfflineCatalogueGeneration(stamp: .init(identity: manifest.identity, checksum: manifest.checksum,
                                                                     publishedAt: publishedAt, manifest: manifest),
                                                         bytes: downloaded.payload)
            _ = try await store.activate(generation, ifEpoch: expected)
        }
        guard revision == started else { throw OfflineCatalogueStore.Failure.clearedDuringUpdate }
        return try await self.current()
    }

    private static func checkedSnapshot(_ generation: OfflineCatalogueGeneration, grants: [ShellTestCatalogueApproval],
                                        now: Date) throws -> (snapshot: [String: [[String: Any]]], validUntil: Date) {
        guard let manifest = generation.stamp.manifest,
              manifest.identity.utf8.elementsEqual(generation.stamp.identity.utf8),
              manifest.checksum == generation.stamp.checksum,
              publicationDate(manifest.publicationDate) == generation.stamp.publishedAt,
              appleCatalogueDigest(generation.bytes) == manifest.checksum
        else { throw Failure.invalidStoredGeneration }
        guard let grant = grants.first(where: { $0.generationID.utf8.elementsEqual(manifest.identity.utf8)
            && $0.checksum == manifest.checksum && now < $0.validUntil })
        else { throw Failure.noGrant }
        let root = try CatalogueSnapshotEnvelope.verify(generation.bytes, manifest: manifest)
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let validUntil = try grant.check(root, manifest: manifest, now: now)
        return (root, validUntil)
    }

    private static func publicationDate(_ raw: String?) -> Date? {
        guard let raw, raw.utf8.count <= 30 else { return nil }
        // Appwrite datetime columns return UTC as +00:00 rather than Z.
        // Normalize only that exact offset; keep the canonical round trip.
        let canonical = raw.hasSuffix("+00:00") ? String(raw.dropLast(6)) + "Z" : raw
        guard canonical.hasSuffix("Z") else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = canonical.contains(".") ? [.withInternetDateTime, .withFractionalSeconds] : [.withInternetDateTime]
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        guard let date = formatter.date(from: canonical), formatter.string(from: date) == canonical else { return nil }
        return date
    }
}
#endif
