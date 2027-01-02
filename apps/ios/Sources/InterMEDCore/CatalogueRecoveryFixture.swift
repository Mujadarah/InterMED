#if DEBUG && targetEnvironment(simulator)
import Foundation

private final class RecoveryFixtureClock: @unchecked Sendable {
    static let shared = RecoveryFixtureClock()
    private let lock = NSLock()
    private var transition: (realDeadline: Date, offset: TimeInterval)?

    var now: Date {
        let realNow = Date()
        lock.lock()
        let activeOffset = transition.flatMap { realNow >= $0.realDeadline ? $0.offset : nil } ?? 0
        lock.unlock()
        return realNow.addingTimeInterval(activeOffset)
    }

    func align(controlledDeadline: Date, realDeadline: Date) {
        lock.lock()
        transition = (realDeadline, controlledDeadline.timeIntervalSince(realDeadline))
        lock.unlock()
    }

    /// Converts a controlled-clock deadline to the wall-clock instant when the
    /// fixture clock reaches or jumps past it. Missing source deadlines stay absent at call sites.
    func wallClockDeadline(for sourceDeadline: Date) -> Date {
        guard sourceDeadline != .distantFuture else { return .distantFuture }
        lock.lock()
        let activeTransition = transition
        lock.unlock()
        guard let activeTransition else { return sourceDeadline }
        let controlledDeadline = activeTransition.realDeadline.addingTimeInterval(activeTransition.offset)
        if sourceDeadline < activeTransition.realDeadline { return sourceDeadline }
        if sourceDeadline <= controlledDeadline { return activeTransition.realDeadline }
        return activeTransition.realDeadline.addingTimeInterval(sourceDeadline.timeIntervalSince(controlledDeadline))
    }
}

private enum RecoveryFixtureDeadline {
    static let sharedPeerApproval = Date(timeIntervalSince1970: 4_070_908_800)
    static let sharedPeerFreshness = Date(timeIntervalSince1970: 4_070_995_200)
    static let selectedApproval = Date(timeIntervalSince1970: 4_071_081_600)
    static let selectedFreshness = Date(timeIntervalSince1970: 4_071_168_000)
    static let catalogueAccess = Date(timeIntervalSince1970: 4_071_254_400)
}

/// DEBUG simulator control for recovery fixtures. It moves only the fixture's
/// injected clock; production catalogue clocks and schedulers are unchanged.
public enum RecoveryFixtureTestControl {
    public static var controlledCatalogueAccessDeadline: Date { RecoveryFixtureDeadline.catalogueAccess }

    public static func wallClockDeadline(for sourceDeadline: Date) -> Date {
        RecoveryFixtureClock.shared.wallClockDeadline(for: sourceDeadline)
    }

    public static func expireSharedDirectLinkPeer(at realDeadline: Date) {
        RecoveryFixtureClock.shared.align(controlledDeadline: RecoveryFixtureDeadline.sharedPeerApproval,
                                          realDeadline: realDeadline)
    }

    public static func expireCatalogueAccess(at realDeadline: Date) {
        RecoveryFixtureClock.shared.align(controlledDeadline: RecoveryFixtureDeadline.catalogueAccess,
                                          realDeadline: realDeadline)
    }
}

private enum RecoveryFixtureFailure: Error {
    case invalidCountEncoding
    case invalidDirectLinkFixture
}

private func recoveryFixtureEvidence(_ value: String) -> [String: String] {
    ["status": "present", "value": value]
}

private func rebasedRecoveryFixtureRows(_ rows: [[String: Any]], generationID: String,
                                        version: String) -> [[String: Any]] {
    rows.map { original in
        var row = original
        if row["datasetVersionId"] != nil { row["datasetVersionId"] = generationID }
        if row["sourceVersion"] != nil { row["sourceVersion"] = version }
        if var directLink = row["directLink"] as? [String: Any], directLink["documentSourceVersion"] != nil {
            directLink["documentSourceVersion"] = recoveryFixtureEvidence(version)
            row["directLink"] = directLink
        }
        return row
    }
}

private struct RecoveryFixtureDefinition {
    let generationID: String
    let version: String
    let publication: String
    // Payload-only publication evidence; the manifest keeps `publication`.
    let payloadPublication: String?
    let upstreamPublication: String?
    let schema: String
    let sourceID: String
    let rights: String
    let review: String
    let coverage: String
    let validUntil: Date
    let permitsDirectLinks: Bool
}

private func completedRecoveryFixtureSnapshot(base: [String: [[String: Any]]],
                                              definition: RecoveryFixtureDefinition) throws
    -> (snapshot: [String: [[String: Any]]], counts: [String: Int]) {
    var snapshot = base.mapValues {
        rebasedRecoveryFixtureRows($0, generationID: definition.generationID, version: definition.version)
    }
    var counts = snapshot.mapValues(\.count)
    counts["datasetVersions"] = 1
    snapshot["datasetVersions"] = [[
        "id": definition.generationID, "dataset": "anmdmr", "sourceIds": [definition.sourceID],
        "upstreamVersion": ["status": "missing"],
        "version": definition.version, "publishedAt": definition.payloadPublication.map(recoveryFixtureEvidence) ?? ["status": "missing"],
        "upstreamPublishedAt": definition.upstreamPublication.map(recoveryFixtureEvidence) ?? ["status": "missing"],
        "importedAt": definition.publication,
        "schemaVersion": definition.schema,
        "minimumClientVersion": "0.0.0", "recordCounts": counts, "coverage": definition.coverage,
        "rightsApprovalReference": definition.rights, "clinicalReviewReference": definition.review,
        "previousVersionId": ["status": "missing"], "status": "published"
    ]]
    let fingerprint = try CatalogueSnapshotEnvelope.fingerprintOf(snapshot)
    snapshot["datasetVersions"]?[0]["checksum"] = fingerprint
    return (snapshot, counts)
}

private struct RecoveryFixtureGeneration {
    let candidate: NativeCatalogueCandidate
    let grant: ShellTestCatalogueApproval
}

private func makeRecoveryFixtureGeneration(base: [String: [[String: Any]]],
                                           definition: RecoveryFixtureDefinition) throws -> RecoveryFixtureGeneration {
    let completed = try completedRecoveryFixtureSnapshot(base: base, definition: definition)
    let bytes = try JSONSerialization.data(withJSONObject: completed.snapshot, options: .sortedKeys)
    let checksum = appleCatalogueDigest(bytes)
    let encodedCountsData = try JSONSerialization.data(withJSONObject: completed.counts)
    guard let encodedCounts = String(bytes: encodedCountsData, encoding: .utf8) else {
        throw RecoveryFixtureFailure.invalidCountEncoding
    }
    let row: [String: Any] = [
        "$id": "cache-recovery", "datasetVersionId": definition.generationID, "dataset": "anmdmr",
        "version": definition.version,
        "sourceIds": [definition.sourceID], "schemaVersion": definition.schema, "minimumClientVersion": "0.0.0",
        "checksum": checksum, "recordCounts": encodedCounts,
        "status": "published", "importedAt": definition.publication, "publishedAt": definition.publication,
        "upstreamPublishedAt": "manifest-only", "coverage": definition.coverage,
        "rightsApprovalReference": definition.rights, "clinicalReviewReference": definition.review
    ]
    let manifest = try ShellTestCatalogueTransport().decodeManifest(JSONSerialization.data(withJSONObject: ["rows": [row]]))
    let grant = ShellTestCatalogueApproval(generationID: definition.generationID, checksum: checksum,
                                          rightsReference: definition.rights,
                                          clinicalReviewReference: definition.review,
                                          validUntil: definition.validUntil,
                                          permitsRegulatoryDocumentDirectLinks: definition.permitsDirectLinks)
    return RecoveryFixtureGeneration(candidate: .init(manifest: manifest, payload: bytes), grant: grant)
}

extension NativeCatalogueRuntime {
    public static func recoveryFixture(directory: URL, failFirstDownload: Bool, validUntil: Date = .distantFuture,
                                       includeDirectLinkProduct: Bool = false,
                                       includeExpiringSharedDirectLinkPeer: Bool = false,
                                       includeRefreshGeneration: Bool = false) throws -> Self {
        let publication = "2026-01-01T00:00:00Z"
        let refreshedPublication = "2026-01-02T00:00:00Z"
        let sourceID = "ds\u{1f}fictional\u{1f}cache-recovery"
        let generationID = "dv\u{1f}fictional\u{1f}cache-recovery"
        let version = "cache-recovery"
        let schema = "medication-catalogue-1"
        let rights = "fixture-rights"
        let review = "fixture-review"
        let coverage = "Fictional simulator data"
        let missing = ["status": "missing"]
        let formID = "df\u{1f}fictional\u{1f}cache-recovery-form"
        var snapshot: [String: [[String: Any]]] = Dictionary(
            uniqueKeysWithValues: CatalogueSnapshotEnvelope.collections.map { ($0, []) })
        snapshot["dosageForms"] = [[
            "id": formID, "displayName": "Sirop fictiv de recuperare", "originalSourceText": "Sirop fictiv de recuperare",
            "externalCode": missing, "sourceId": sourceID, "sourceRecordKey": "cache-recovery-form",
            "datasetVersionId": generationID
        ]]
        snapshot["products"] = [[
            "id": "mp\u{1f}fictional\u{1f}cache-recovery", "sourceId": sourceID, "sourceProductId": "cache-recovery",
            "commercialName": "Fictivol Recovery", "cim": missing,
            "originalDciText": ["status": "present", "value": "Recuperină"],
            "strengthText": ["status": "present", "value": "10 mg/5 ml"],
            "dosageFormId": ["status": "present", "value": formID], "route": missing,
            "atcCodeIds": [String](), "manufacturerIds": [String](), "regulatoryDocumentIds": [String](),
            "marketingAuthorizationHolderId": missing, "authorizationNumber": missing, "authorizationDate": missing,
            "authorizationStatus": missing, "presentationOrPackDescription": missing,
            "sourceVersion": version, "datasetVersionId": generationID,
            "firstSeenAt": publication, "lastSeenAt": publication, "status": "active"
        ]]
        if includeDirectLinkProduct {
            let productID = "mp\u{1f}fictional\u{1f}direct-link-ui"
            let rcpID = "rd\u{1f}fictional\u{1f}direct-link-ui-rcp"
            let pilID = "rd\u{1f}fictional\u{1f}direct-link-ui-pil"
            snapshot["products"]?.append([
                "id": productID, "sourceId": sourceID, "sourceProductId": "direct-link-ui",
                "commercialName": "Directlinkin UI", "cim": ["status": "present", "value": "FICT-CIM-DIRECT"],
                "originalDciText": ["status": "present", "value": "Directlinkina"],
                "strengthText": ["status": "present", "value": "25 mg/5 ml"],
                "dosageFormId": ["status": "present", "value": formID],
                "route": ["status": "present", "value": "oral-fictional"],
                "atcCodeIds": [String](), "manufacturerIds": [String](),
                "regulatoryDocumentIds": [rcpID, pilID],
                "marketingAuthorizationHolderId": missing,
                "authorizationNumber": ["status": "present", "value": "AUTH-DIRECT-UI"],
                "authorizationDate": missing, "authorizationStatus": missing,
                "presentationOrPackDescription": missing,
                "sourceVersion": version, "datasetVersionId": generationID,
                "firstSeenAt": publication, "lastSeenAt": publication, "status": "active"
            ])
            struct DocumentSpec {
                let documentID: String
                let recordKey: String
                let type: String
                let title: String
                let url: String
                let documentVersion: String
            }
            func evidence(_ value: String) -> [String: String] { ["status": "present", "value": value] }
            func directEvidence(_ spec: DocumentSpec) -> [String: Any] {
                [
                    "matcherVersion": "product-document-link-resolver-1",
                    "targetKind": "direct-document",
                    "productScope": "single-product",
                    "documentType": evidence(spec.type), "language": evidence("ro"),
                    "documentVersion": evidence(spec.documentVersion), "url": evidence(spec.url),
                    "documentId": evidence(spec.documentID), "documentSourceId": evidence(sourceID),
                    "documentSourceRecordKey": evidence(spec.recordKey), "documentSourceVersion": evidence(version),
                    "subdocumentReference": ["status": "missing"],
                    "cim": evidence("FICT-CIM-DIRECT"), "authorizationNumber": evidence("AUTH-DIRECT-UI"),
                    "commercialName": evidence("Directlinkin UI"), "strength": evidence("25 mg/5 ml"),
                    "dosageForm": evidence("Sirop fictiv de recuperare"), "route": evidence("oral-fictional"),
                    "approvalReference": evidence("synthetic-ui-direct-link-approval"),
                    "approvalScope": evidence("exact-product-direct-link"),
                    "approvedAt": evidence("2026-01-01T00:00:00Z"),
                    "approvalExpiresAt": evidence("2099-01-01T00:00:00Z"),
                    "verifiedAt": evidence("2026-01-01T00:00:00Z"),
                    "freshnessExpiresAt": evidence("2099-01-01T00:00:00Z")
                ]
            }
            func document(_ spec: DocumentSpec) -> [String: Any] {
                [
                    "id": spec.documentID, "productId": productID, "type": spec.type,
                    "title": evidence(spec.title), "language": evidence("ro"),
                    "documentVersion": evidence(spec.documentVersion), "url": spec.url,
                    "publishedAt": missing, "retrievedAt": missing,
                    "lastCheckedAt": publication, "checksum": missing, "cachedContentReference": missing,
                    "cacheRightsStatus": "not-assessed", "sourceId": sourceID,
                    "sourceVersion": version, "datasetVersionId": generationID,
                    "sourceRecordKey": spec.recordKey,
                    "directLink": directEvidence(spec)
                ]
            }
            snapshot["regulatoryDocuments"] = [
                document(DocumentSpec(documentID: rcpID, recordKey: "direct-link-ui-rcp", type: "RCP",
                                      title: "RCP fictiv resolver UI",
                                      url: "https://www.anm.ro/_/_RCP/FICT-UI-RCP.pdf",
                                      documentVersion: "ui-rcp-2026-01")),
                document(DocumentSpec(documentID: pilID, recordKey: "direct-link-ui-pil", type: "PIL",
                                      title: "Prospect fictiv resolver UI",
                                      url: "https://www.anm.ro/_/_PRO/FICT-UI-PIL.pdf",
                                      documentVersion: "ui-pil-2026-01"))
            ]
            if includeExpiringSharedDirectLinkPeer {
                guard var rcpDocument = snapshot["regulatoryDocuments"]?.first,
                      var selectedDirect = rcpDocument["directLink"] as? [String: Any],
                      var peerProduct = snapshot["products"]?[1] else {
                    throw RecoveryFixtureFailure.invalidDirectLinkFixture
                }
                let formatter = ISO8601DateFormatter()
                formatter.formatOptions = [.withInternetDateTime]
                let selectedApprovalDeadline = formatter.string(from: RecoveryFixtureDeadline.selectedApproval)
                let selectedFreshnessDeadline = formatter.string(from: RecoveryFixtureDeadline.selectedFreshness)
                let peerApprovalDeadline = formatter.string(from: RecoveryFixtureDeadline.sharedPeerApproval)
                let peerFreshnessDeadline = formatter.string(from: RecoveryFixtureDeadline.sharedPeerFreshness)
                selectedDirect["productScope"] = "explicit-shared-authorizations"
                selectedDirect["approvalScope"] = evidence("explicit-shared-authorization-direct-link")
                selectedDirect["approvalExpiresAt"] = evidence(selectedApprovalDeadline)
                selectedDirect["freshnessExpiresAt"] = evidence(selectedFreshnessDeadline)
                rcpDocument["directLink"] = selectedDirect
                snapshot["regulatoryDocuments"]?[0] = rcpDocument

                let peerProductID = "mp\u{1f}fictional\u{1f}direct-link-ui-peer"
                let peerDocumentID = "rd\u{1f}fictional\u{1f}direct-link-ui-peer-rcp"
                peerProduct["id"] = peerProductID
                peerProduct["sourceProductId"] = "direct-link-ui-peer"
                peerProduct["cim"] = ["status": "present", "value": "FICT-CIM-DIRECT-PEER"]
                peerProduct["authorizationNumber"] = ["status": "present", "value": "AUTH-DIRECT-UI-PEER"]
                peerProduct["regulatoryDocumentIds"] = [peerDocumentID]

                var peerDocument = rcpDocument
                peerDocument["id"] = peerDocumentID
                peerDocument["productId"] = peerProductID
                peerDocument["sourceRecordKey"] = "direct-link-ui-peer-rcp"
                var peerDirect = selectedDirect
                peerDirect["documentId"] = evidence(peerDocumentID)
                peerDirect["documentSourceRecordKey"] = evidence("direct-link-ui-peer-rcp")
                peerDirect["cim"] = evidence("FICT-CIM-DIRECT-PEER")
                peerDirect["authorizationNumber"] = evidence("AUTH-DIRECT-UI-PEER")
                peerDirect["approvalReference"] = evidence("synthetic-ui-shared-peer-approval")
                peerDirect["approvalExpiresAt"] = evidence(peerApprovalDeadline)
                peerDirect["freshnessExpiresAt"] = evidence(peerFreshnessDeadline)
                peerDocument["directLink"] = peerDirect
                snapshot["products"]?.append(peerProduct)
                snapshot["regulatoryDocuments"]?.append(peerDocument)
            }
        }
        snapshot["dataSources"] = [[
            "id": sourceID, "sourceKey": "anmdmr.nomenclator", "name": "Fictional recovery catalogue",
            "authority": "Fictional", "jurisdiction": missing, "url": "https://example.invalid",
            "licenseOrPermissionReference": ["status": "present", "value": rights],
            "rightsStatus": "granted", "allowedUses": ["display", "offline-cache"], "prohibitedUses": ["commercial-use"],
            "permissionExpiresAt": ["status": "present", "value": "2100-01-01T00:00:00.000Z"],
            "attributionRequirements": ["status": "present", "value": coverage],
            "expectedUpdateCadence": missing, "importMethod": "xlsx-identity-only",
            "coverageDescription": coverage, "reviewOwner": "Fictional", "reviewedAt": publication
        ]]
        let baseSnapshot = snapshot
        let initialDefinition = RecoveryFixtureDefinition(
            generationID: generationID, version: version, publication: publication, payloadPublication: nil,
            upstreamPublication: nil, schema: schema,
            sourceID: sourceID, rights: rights, review: review, coverage: coverage,
            validUntil: validUntil, permitsDirectLinks: includeDirectLinkProduct
        )
        let initial = try makeRecoveryFixtureGeneration(base: baseSnapshot, definition: initialDefinition)
        var generations = [initial]
        if includeRefreshGeneration {
            let refreshedDefinition = RecoveryFixtureDefinition(
                generationID: generationID + "-refresh", version: version + "-refresh",
                publication: refreshedPublication, payloadPublication: refreshedPublication,
                upstreamPublication: "2025-12-31", schema: schema,
                sourceID: sourceID, rights: rights,
                review: review, coverage: coverage, validUntil: validUntil,
                permitsDirectLinks: includeDirectLinkProduct
            )
            var refreshedSnapshot = baseSnapshot
            refreshedSnapshot["products"]?[0]["commercialName"] = "Fictivol Recovery V2"
            let refreshed = try makeRecoveryFixtureGeneration(base: refreshedSnapshot, definition: refreshedDefinition)
            generations.append(refreshed)
            // The isolated simulator store installs v1 in A and the refresh in B.
            // Exercise the real fallback reader on a subsequent cold launch.
            if ProcessInfo.processInfo.environment["INTERMED_TEST_DAMAGE_REFRESH_SLOT"] == "1" {
                try Data("corrupt".utf8).write(to: directory.appendingPathComponent("catalogue-v1-b.json"),
                                              options: .atomic)
            }
        }
        return Self(directory: directory, grants: generations.map(\.grant),
                    loader: RecoveryFixtureLoader(candidates: generations.map(\.candidate),
                                                  failNextDownload: failFirstDownload),
                    clock: { RecoveryFixtureClock.shared.now })
    }
}

private actor RecoveryFixtureLoader: NativeCatalogueLoading {
    let candidates: [NativeCatalogueCandidate]
    var failNextDownload: Bool

    init(candidates: [NativeCatalogueCandidate], failNextDownload: Bool) {
        self.candidates = candidates
        self.failNextDownload = failNextDownload
    }

    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate? {
        if failNextDownload {
            failNextDownload = false
            throw URLError(.notConnectedToInternet)
        }
        guard let first = candidates.first else { return nil }
        let candidate: NativeCatalogueCandidate
        if candidates.count > 1,
           currentIdentity == first.manifest.identity,
           currentChecksum == first.manifest.checksum {
            candidate = candidates[1]
        } else if currentIdentity == candidates.last?.manifest.identity,
                  currentChecksum == candidates.last?.manifest.checksum {
            return nil
        } else {
            candidate = first
        }
        guard permits(candidate.manifest) else { throw NativeCatalogueRuntime.Failure.noGrant }
        return candidate
    }
}
#endif
