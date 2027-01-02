#if canImport(CryptoKit) && canImport(Darwin)
import CryptoKit
import Foundation

func appleCatalogueDigest(_ data: Data) -> String {
    let digits = Array("0123456789abcdef".utf8)
    let hex = SHA256.hash(data: data).flatMap { byte in
        [digits[Int(byte >> 4)], digits[Int(byte & 0x0f)]]
    }
    return "sha256:" + (String(bytes: hex, encoding: .utf8) ?? "")
}

public enum NativeCatalogueLoadStage: Equatable, Sendable {
    case openingLocalCopy
    case validatingLocalCopy
    case preparingSearch
    case checkingCatalogueSource
    case savingVerifiedCopy
}

public struct NativeApprovedCatalogue: Sendable {
    public let manifest: NativeCatalogueManifest
    public let publication: CataloguePublicationEvidence
    public let recoveredPrevious: Bool
    public let validUntil: Date
    private let clock: @Sendable () -> Date
    private let display: CatalogueDisplayProjection

    /// InterMED's own generation publication: the raw manifest value that
    /// `checkedSnapshot` matched to the stored stamp. Never a source date.
    public var generationPublishedAt: CatalogueDisplayField {
        manifest.publicationDate.map(CatalogueDisplayField.present) ?? .missing
    }

    fileprivate init(manifest: NativeCatalogueManifest, publication: CataloguePublicationEvidence, recoveredPrevious: Bool,
                     validUntil: Date, clock: @escaping @Sendable () -> Date, display: CatalogueDisplayProjection) {
        self.validUntil = validUntil
        self.clock = clock
        self.manifest = manifest
        self.publication = publication
        self.recoveredPrevious = recoveredPrevious
        self.display = display
    }

    public var isCurrentlyValid: Bool {
        clock() < validUntil
    }

    public var filterFacets: CatalogueFilterFacets {
        guard isCurrentlyValid else { return CatalogueFilterFacets() }
        return display.catalogueIndex.filterFacets
    }

    public func search(_ query: String) -> CatalogueSearchResults {
        search(query, filters: CatalogueSearchFilters())
    }

    public func search(_ query: String, filters: CatalogueSearchFilters) -> CatalogueSearchResults {
        guard clock() < validUntil else { return CatalogueSearchResults(matches: [], total: 0) }
        return display.catalogueIndex.search(query, filters: filters)
    }

    public func availableFilterValues(for dimension: CatalogueFilterDimension, query: String,
                                      filters: CatalogueSearchFilters) -> [String] {
        guard clock() < validUntil else { return [] }
        return display.catalogueIndex.availableFilterValues(for: dimension, query: query, filters: filters)
    }

    public func favoriteAvailability(_ id: String) -> NativeFavoriteAvailability {
        guard clock() < validUntil else { return .notCheckable }
        return NativeFavoriteAvailability(checked: true, sourceStatus: display.record(id: id)?.status)
    }

    public func medicine(_ id: String) -> CatalogueDisplayRecord? {
        guard clock() < validUntil else { return nil }
        return display.record(id: id, now: clock())
    }

    /// Reauthorize the open action at the deliberate tap time. A stale displayed
    /// resolution or URL is never sufficient by itself.
    public func regulatoryDocumentResolution(
        productID: String,
        documentID: String
    ) -> CatalogueDocumentDirectLinkResolution? {
        let instant = clock()
        guard instant < validUntil else { return nil }
        return display.directLinkResolution(productID: productID, documentID: documentID, now: instant)
    }

    public func verifiedRegulatoryDocumentURL(productID: String, documentID: String) -> URL? {
        guard case .verifiedAuthorized(let url, _, _, _, _) = regulatoryDocumentResolution(
            productID: productID, documentID: documentID
        ) else { return nil }
        return url
    }
}

/// Owns the authorized offline catalogue. The no-grant initialization is the
/// default for both developer and release builds; it will never make a request.
public actor NativeCatalogueRuntime {
    public enum Failure: Error, Equatable, Sendable {
        case noGrant, invalidPublicationTime, invalidStoredGeneration
    }

    // One-account Shell Test only. The Appwrite ACL still denies anonymous or other accounts.
    private static let trustedShellTestGrants: [ShellTestCatalogueApproval] = [
        .init(generationID: "dv\u{1f}anmdmr.nomenclator\u{1f}dryrun-2026-12-17-personal-ios",
              checksum: "sha256:8699099f95c9c32cf239ce17228ba445e62f75b7e1bc41f56242ab69a2180a08",
              rightsReference: "intermed-owner-authorized-personal-evaluation-2026-12-18-no-public-redistribution",
              clinicalReviewReference: "intermed-owner-lookup-only-review-2026-12-18-no-clinical-use",
              validUntil: Date(timeIntervalSince1970: 1800166341))
    ]
    private let grants: [ShellTestCatalogueApproval]
    private let store: OfflineCatalogueStore
    private let loader: any NativeCatalogueLoading
    private let clock: @Sendable () -> Date
    private let privateAccessUntil: @Sendable () async -> Date?
    private var progressHandler: (@Sendable (NativeCatalogueLoadStage) -> Void)?
    private var revision: UInt64 = 0

    public static var hasConfiguredPrivatePublication: Bool { !trustedShellTestGrants.isEmpty }

    public init(directory: URL, account: AppleCatalogueAccount = AppleCatalogueAccount()) {
        self.init(directory: directory, grants: Self.trustedShellTestGrants,
                  loader: AppleCatalogueLoader(account: account,
                                               generationIDs: Self.trustedShellTestGrants.map(\.generationID)),
                  clock: { Date() }, privateAccessUntil: { await account.authorizedUntil })
    }

    init(directory: URL, grants: [ShellTestCatalogueApproval], loader: any NativeCatalogueLoading,
         clock: @escaping @Sendable () -> Date,
         privateAccessUntil: @escaping @Sendable () async -> Date? = { .distantFuture }) {
        self.grants = grants
        self.loader = loader
        self.clock = clock
        self.privateAccessUntil = privateAccessUntil
        self.store = OfflineCatalogueStore(directory: directory) { generation in
            _ = try Self.checkedSnapshot(generation, grants: grants, now: clock())
        }
    }

    /// The interface can identify a missing authorization without a network
    /// request or examining a previously stored catalogue.
    public var hasCurrentGrant: Bool {
        get async {
            guard grants.contains(where: { clock() < $0.validUntil }),
                  let expiry = await privateAccessUntil() else { return false }
            return clock() < expiry
        }
    }

    public func setProgressHandler(_ handler: (@Sendable (NativeCatalogueLoadStage) -> Void)?) {
        progressHandler = handler
    }

    public func current() async throws -> NativeApprovedCatalogue? {
        let started = revision
        guard await hasCurrentGrant, revision == started else { return nil }
        let grants = self.grants
        let now = clock
        let report = progressHandler
        report?(.openingLocalCopy)
        let stored = try await store.current(validating: { generation in
            report?(.validatingLocalCopy)
            let validated = try Self.checkedSnapshot(generation, grants: grants, now: now())
            guard let manifest = generation.stamp.manifest else { throw Failure.invalidStoredGeneration }
            report?(.preparingSearch)
            // Projection errors remain separate from slot validation: they do not
            // turn an otherwise valid active generation into a fallback.
            let view = Result {
                let publication = try CataloguePublicationEvidence(validatedSnapshot: validated.snapshot)
                let display = try CatalogueDisplayProjection(validatedSnapshot: validated.snapshot, now: now())
                return (publication: publication, display: display)
            }
            return (manifest: manifest, validUntil: validated.validUntil, view: view)
        })
        guard let stored, revision == started else { return nil }
        let view = try stored.value.view.get()
        guard let privateExpiry = await privateAccessUntil(), revision == started
        else { return nil }
        let validUntil = min(stored.value.validUntil, privateExpiry)
        guard clock() < validUntil else { throw Failure.noGrant }
        return .init(manifest: stored.value.manifest, publication: view.publication, recoveredPrevious: stored.recoveredPrevious,
                     validUntil: validUntil, clock: clock, display: view.display)
    }

    /// Reopen a verified local catalogue without using the network. Only a
    /// first launch with an active grant and no local copy downloads a candidate.
    public func openOrDownload() async throws -> NativeApprovedCatalogue? {
        let started = revision
        guard await hasCurrentGrant, revision == started else { return nil }
        if let cached = try await current() { return cached }
        try Task.checkCancellation()
        guard await hasCurrentGrant, revision == started else { return nil }
        return try await update()
    }

    public func clearLocalCatalogue() async throws {
        revision &+= 1
        try await store.clear()
    }

    /// A failed check/download does not discard the current visible generation.
    public func update() async throws -> NativeApprovedCatalogue? {
        let started = revision
        guard await hasCurrentGrant, revision == started else { throw Failure.noGrant }
        let expected = await store.accessEpoch
        let current: OfflineCatalogueRead?
        do { current = try await store.current() }
        catch OfflineCatalogueStore.Failure.cannotRecover { current = nil }
        guard revision == started else { throw OfflineCatalogueStore.Failure.clearedDuringUpdate }
        let known = current?.generation.stamp
        let eligibleGrants = grants
        let now = clock
        let report = progressHandler
        report?(.checkingCatalogueSource)
        let downloaded = try await loader.checkAndDownload(currentIdentity: known?.identity,
                                                           currentChecksum: known?.checksum) { manifest in
            eligibleGrants.contains { $0.generationID.utf8.elementsEqual(manifest.identity.utf8) &&
                $0.checksum == manifest.checksum && now() < $0.validUntil }
        }
        guard revision == started else { throw OfflineCatalogueStore.Failure.clearedDuringUpdate }
        guard await hasCurrentGrant, revision == started else { throw Failure.noGrant }
        if let downloaded {
            report?(.savingVerifiedCopy)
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
