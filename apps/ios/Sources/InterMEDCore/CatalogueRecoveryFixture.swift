#if DEBUG && targetEnvironment(simulator)
import Foundation

private enum RecoveryFixtureFailure: Error {
    case invalidCountEncoding
}

extension NativeCatalogueRuntime {
    public static func recoveryFixture(directory: URL, failFirstDownload: Bool, validUntil: Date = .distantFuture) throws -> Self {
        let publication = "2026-01-01T00:00:00Z"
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
        snapshot["dataSources"] = [[
            "id": sourceID, "sourceKey": "anmdmr.nomenclator", "name": "Fictional recovery catalogue",
            "authority": "Fictional", "jurisdiction": missing, "url": "https://example.invalid",
            "licenseOrPermissionReference": ["status": "present", "value": rights],
            "rightsStatus": "granted", "allowedUses": ["display", "offline-cache"], "prohibitedUses": ["commercial-use"],
            "permissionExpiresAt": ["status": "present", "value": "2099-01-01T00:00:00.000Z"],
            "attributionRequirements": ["status": "present", "value": coverage],
            "expectedUpdateCadence": missing, "importMethod": "xlsx-identity-only",
            "coverageDescription": coverage, "reviewOwner": "Fictional", "reviewedAt": publication
        ]]
        var counts = snapshot.mapValues(\.count)
        counts["datasetVersions"] = 1
        snapshot["datasetVersions"] = [[
            "id": generationID, "dataset": "anmdmr", "sourceIds": [sourceID], "upstreamVersion": missing,
            "version": version, "publishedAt": ["status": "present", "value": publication],
            "upstreamPublishedAt": missing, "importedAt": publication, "schemaVersion": schema,
            "minimumClientVersion": "0.0.0", "recordCounts": counts, "coverage": coverage,
            "rightsApprovalReference": rights, "clinicalReviewReference": review,
            "previousVersionId": missing, "status": "published"
        ]]
        let fingerprint = try CatalogueSnapshotEnvelope.fingerprintOf(snapshot)
        snapshot["datasetVersions"]?[0]["checksum"] = fingerprint
        let bytes = try JSONSerialization.data(withJSONObject: snapshot, options: .sortedKeys)
        let checksum = appleCatalogueDigest(bytes)
        let encodedCountsData = try JSONSerialization.data(withJSONObject: counts)
        guard let encodedCounts = String(bytes: encodedCountsData, encoding: .utf8) else {
            throw RecoveryFixtureFailure.invalidCountEncoding
        }
        let row: [String: Any] = [
            "$id": "cache-recovery", "datasetVersionId": generationID, "dataset": "anmdmr", "version": version,
            "sourceIds": [sourceID], "schemaVersion": schema, "minimumClientVersion": "0.0.0",
            "checksum": checksum, "recordCounts": encodedCounts,
            "status": "published", "importedAt": publication, "publishedAt": publication, "coverage": coverage,
            "rightsApprovalReference": rights, "clinicalReviewReference": review
        ]
        let manifest = try ShellTestCatalogueTransport().decodeManifest(JSONSerialization.data(withJSONObject: ["rows": [row]]))
        let grant = ShellTestCatalogueApproval(generationID: generationID, checksum: checksum, rightsReference: rights,
                                              clinicalReviewReference: review, validUntil: validUntil)
        return Self(directory: directory, grants: [grant],
                    loader: RecoveryFixtureLoader(candidate: .init(manifest: manifest, payload: bytes),
                                                  failNextDownload: failFirstDownload), clock: { Date() })
    }
}

private actor RecoveryFixtureLoader: NativeCatalogueLoading {
    let candidate: NativeCatalogueCandidate
    var failNextDownload: Bool

    init(candidate: NativeCatalogueCandidate, failNextDownload: Bool) {
        self.candidate = candidate
        self.failNextDownload = failNextDownload
    }

    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate? {
        if failNextDownload {
            failNextDownload = false
            throw URLError(.notConnectedToInternet)
        }
        guard permits(candidate.manifest) else { throw NativeCatalogueRuntime.Failure.noGrant }
        if currentIdentity == candidate.manifest.identity, currentChecksum == candidate.manifest.checksum { return nil }
        return candidate
    }
}
#endif
