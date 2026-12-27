#if DEBUG && targetEnvironment(simulator)
import Foundation

private enum RecoveryFixtureFailure: Error {
    case invalidCountEncoding
    case invalidDirectLinkFixture
}

extension NativeCatalogueRuntime {
    public static func recoveryFixture(directory: URL, failFirstDownload: Bool, validUntil: Date = .distantFuture,
                                       includeDirectLinkProduct: Bool = false,
                                       includeExpiringSharedDirectLinkPeer: Bool = false) throws -> Self {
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
                let selectedDeadline = formatter.string(from: Date().addingTimeInterval(90))
                let peerDeadline = formatter.string(from: Date().addingTimeInterval(35))
                selectedDirect["productScope"] = "explicit-shared-authorizations"
                selectedDirect["approvalScope"] = evidence("explicit-shared-authorization-direct-link")
                selectedDirect["approvalExpiresAt"] = evidence(selectedDeadline)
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
                peerDirect["approvalExpiresAt"] = evidence(peerDeadline)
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
                                              clinicalReviewReference: review, validUntil: validUntil,
                                              permitsRegulatoryDocumentDirectLinks: includeDirectLinkProduct)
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
