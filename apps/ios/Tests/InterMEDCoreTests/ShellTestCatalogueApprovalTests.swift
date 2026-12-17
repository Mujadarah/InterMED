import Foundation
import XCTest
@testable import InterMEDCore

final class ShellTestCatalogueApprovalTests: XCTestCase {
    private let identity = "dv\u{1f}test\u{1f}v1"
    private let sourceID = "ds\u{1f}intermed\u{1f}example"
    private let testChecksum = "sha256:" + String(repeating: "a", count: 64)
    private let instant = Date(timeIntervalSince1970: 1_767_225_600)

    func testIndependentPermissionAllowsOnlyTheReviewedGeneration() throws {
        let version = try manifest()
        let exact = approval()
        try exact.check(snapshot(), manifest: version, now: instant)
        XCTAssertThrowsError(try approval(generation: "different").check(snapshot(), manifest: version, now: instant)) {
            XCTAssertEqual($0 as? ShellTestCatalogueApproval.Failure, .wrongGeneration)
        }
        XCTAssertThrowsError(try exact.check(snapshot(), manifest: manifest(["rightsApprovalReference": "unreviewed"]), now: instant)) {
            XCTAssertEqual($0 as? ShellTestCatalogueApproval.Failure, .missingEvidence)
        }
    }

    func testExpiredOrBroaderPermissionsNeverActivate() throws {
        let version = try manifest()
        let exact = approval()
        for change in [
            ["allowedUses": ["display", "offline-cache", "automated-test"]] as [String: Any],
            ["prohibitedUses": ["offline-cache"]],
            ["sourceKey": "unreviewed-source"]
        ] {
            var root = snapshot()
            root["dataSources"]?[0].merge(change) { _, updated in updated }
            XCTAssertThrowsError(try exact.check(root, manifest: version, now: instant)) {
                XCTAssertEqual($0 as? ShellTestCatalogueApproval.Failure, .unsupportedScope)
            }
        }
        var root = snapshot()
        root["regulatoryDocuments"] = [["id": "not-within-the-approved-identity-scope"]]
        XCTAssertThrowsError(try exact.check(root, manifest: version, now: instant)) {
            XCTAssertEqual($0 as? ShellTestCatalogueApproval.Failure, .unsupportedScope)
        }
        XCTAssertThrowsError(try exact.check(snapshot(), manifest: version, now: instant.addingTimeInterval(101))) {
            XCTAssertEqual($0 as? ShellTestCatalogueApproval.Failure, .outsideValidity)
        }
        root = snapshot()
        root["dataSources"]?[0]["permissionExpiresAt"] = ["status": "present", "value": "2025-01-01T00:00:00.000Z"]
        XCTAssertThrowsError(try exact.check(root, manifest: version, now: instant)) {
            XCTAssertEqual($0 as? ShellTestCatalogueApproval.Failure, .outsideValidity)
        }
    }

    private func approval(generation: String? = nil) -> ShellTestCatalogueApproval {
        .init(generationID: generation ?? identity, checksum: testChecksum,
              rightsReference: "fictional-test-rights", clinicalReviewReference: "fictional-test-review",
              validUntil: instant.addingTimeInterval(100))
    }

    private func snapshot() -> [String: [[String: Any]]] {
        var root = Dictionary(uniqueKeysWithValues: CatalogueSnapshotEnvelope.collections.map { ($0, [[String: Any]]()) })
        root["datasetVersions"] = [[
            "rightsApprovalReference": "fictional-test-rights", "clinicalReviewReference": "fictional-test-review"
        ]]
        root["dataSources"] = [[
            "sourceKey": "anmdmr.nomenclator", "importMethod": "xlsx-identity-only", "rightsStatus": "granted",
            "allowedUses": ["display", "offline-cache"], "prohibitedUses": ["commercial-use"],
            "licenseOrPermissionReference": ["status": "present", "value": "fictional-test-rights"],
            "attributionRequirements": ["status": "present", "value": "Fictional test only"],
            "permissionExpiresAt": ["status": "present", "value": "2027-01-01T00:00:00.000Z"]
        ]]
        root["products"] = [[
            "route": ["status": "missing"], "marketingAuthorizationHolderId": ["status": "missing"],
            "authorizationNumber": ["status": "missing"], "authorizationDate": ["status": "missing"],
            "authorizationStatus": ["status": "missing"], "presentationOrPackDescription": ["status": "missing"]
        ]]
        return root
    }

    private func manifest(_ overrides: [String: String] = [:]) throws -> NativeCatalogueManifest {
        var row: [String: Any] = [
            "$id": "public-v1", "datasetVersionId": identity, "dataset": "anmdmr", "version": "v1",
            "sourceIds": [sourceID], "schemaVersion": "medication-catalogue-1", "minimumClientVersion": "0.0.0",
            "checksum": testChecksum, "recordCounts": "{\"products\":1}", "status": "published",
            "importedAt": "2026-01-01T00:00:00Z", "coverage": "Synthetic test",
            "rightsApprovalReference": "fictional-test-rights", "clinicalReviewReference": "fictional-test-review"
        ]
        for (key, value) in overrides { row[key] = value }
        return try ShellTestCatalogueTransport().decodeManifest(JSONSerialization.data(withJSONObject: ["rows": [row]]))
    }
}
