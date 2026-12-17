import Foundation
import XCTest
@testable import InterMEDCore

final class CatalogueSnapshotRecordsTests: XCTestCase {
    // Canonical output of buildSyntheticCatalogueBundle({label: "iOS-Fixture-1",
    // dataset: "anmdmr"}); no real product, source or patient records.
    func testNativeReaderAcceptsCanonicalWebSyntheticBundle() throws {
        let data = try fixtureData()
        let raw = try fixtureRoot()
        let version = try XCTUnwrap(raw["datasetVersions"]?.first)
        let counts = try XCTUnwrap(String(data: JSONSerialization.data(withJSONObject: raw.mapValues(\.count)),
                                          encoding: .utf8))
        let row: [String: Any] = [
            "$id": "public-v1", "datasetVersionId": try XCTUnwrap(version["id"]), "dataset": "anmdmr",
            "version": try XCTUnwrap(version["version"]), "sourceIds": try XCTUnwrap(version["sourceIds"]),
            "schemaVersion": "medication-catalogue-1", "minimumClientVersion": "0.0.0",
            "checksum": "sha256:80ef7d34f3c418053a8b3e4c91760f20f8fd6e68e6099e0862ec5d61d0d9fa2f",
            "recordCounts": counts, "status": "published", "importedAt": "2026-01-01T00:00:00Z",
            "coverage": "Synthetic test", "rightsApprovalReference": "fictional-test",
            "clinicalReviewReference": "not for clinical use"
        ]
        let read = ShellTestCatalogueTransport()
        let manifest = try read.decodeManifest(JSONSerialization.data(withJSONObject: ["rows": [row]]))
        let snapshot = try CatalogueSnapshotEnvelope.verify(data, manifest: manifest)
        try CatalogueSnapshotShape.verify(snapshot)
        try CatalogueSnapshotReferences.verify(snapshot)
        XCTAssertEqual(snapshot["products"]?.count, 2)
        XCTAssertEqual(snapshot["medicationIngredients"]?.count, 4)
    }

    func testRejectsCommercialNamesThatCannotBeIndexedBeforeActivation() throws {
        for name in [" \t\u{00a0}", "\u{0326}"] {
            var root = try fixtureRoot()
            root["products"]?[0]["commercialName"] = name
            XCTAssertThrowsError(try CatalogueSnapshotShape.verify(root)) { error in
                XCTAssertEqual(error as? CatalogueSnapshotShape.InvalidRecord,
                               .init(collection: "products", index: 0))
            }
        }
        var root = try fixtureRoot()
        root["products"]?[0]["commercialName"] = "Șirexină fictivă"
        XCTAssertNoThrow(try CatalogueSnapshotShape.verify(root))
    }

    func testRejectsWrongEnumUnknownFieldStateTypeAndImpossibleTimestamp() throws {
        for (field, wrong) in [
            ("status", "estimated" as Any), ("commercialName", 8),
            ("firstSeenAt", "2026-02-30T00:00:00Z"),
            ("cim", ["status": "unknown", "reason": "guess"])
        ] {
            var root = try fixtureRoot()
            root["products"]?[0][field] = wrong
            XCTAssertThrowsError(try CatalogueSnapshotShape.verify(root)) { error in
                XCTAssertEqual(error as? CatalogueSnapshotShape.InvalidRecord,
                               .init(collection: "products", index: 0))
            }
        }
        var root = try fixtureRoot()
        root["atcCodes"]?[0]["illustrative"] = 1
        XCTAssertThrowsError(try CatalogueSnapshotShape.verify(root))
        root = try fixtureRoot()
        root["products"]?[0]["futureField"] = "unknown"
        XCTAssertThrowsError(try CatalogueSnapshotShape.verify(root))
    }

    func testRejectsDuplicateIDsAndDanglingLinksEvenWhenShapeIsValid() throws {
        var root = try fixtureRoot()
        let product = try XCTUnwrap(root["products"]?.first)
        root["products"]?.append(product)
        XCTAssertNoThrow(try CatalogueSnapshotShape.verify(root))
        expect(.duplicateIdentity, root)
        root = try fixtureRoot()
        root["products"]?[0]["dosageFormId"] = ["status": "present", "value": "df\u{1f}source\u{1f}absent"]
        XCTAssertNoThrow(try CatalogueSnapshotShape.verify(root))
        expect(.missingReference, root)
        root = try fixtureRoot()
        root["activeIngredients"]?[0]["externalMappings"] = [[
            "sourceId": "ds\u{1f}intermed\u{1f}absent", "sourceIngredientId": "fictional",
            "mappingVersion": "1", "reviewStatus": "reviewed"
        ]]
        XCTAssertNoThrow(try CatalogueSnapshotShape.verify(root))
        expect(.missingReference, root)
    }

    func testNeverAssumesIngredientOrAcceptsDocumentForDifferentProduct() throws {
        var root = try fixtureRoot()
        root["medicationIngredients"]?[0]["mappingStatus"] = "confirmed"
        root["medicationIngredients"]?[0]["ingredientId"] = ["status": "missing"]
        expect(.missingConfirmedIngredient, root)
        root["medicationIngredients"]?[0]["mappingStatus"] = "unresolved"
        XCTAssertNoThrow(try CatalogueSnapshotReferences.verify(root))

        root = try fixtureRoot()
        let otherID = try XCTUnwrap(root["products"]?[1]["id"] as? String)
        let first = try XCTUnwrap(root["products"]?[0]["regulatoryDocumentIds"] as? [String])
        let firstDocument = try XCTUnwrap(first.first)
        let documentIndex = try XCTUnwrap(root["regulatoryDocuments"]?.firstIndex { $0["id"] as? String == firstDocument })
        root["regulatoryDocuments"]?[documentIndex]["productId"] = otherID
        expect(.wrongDocumentOwner, root)
    }

    func testIdentifiersDoNotCanonicallyFoldDifferentSourceKeys() throws {
        var root = try fixtureRoot()
        root["dosageForms"]?[0]["id"] = "df\u{1f}source\u{1f}Capsulă"
        for index in (root["products"] ?? []).indices {
            root["products"]?[index]["dosageFormId"] = [
                "status": "present", "value": "df\u{1f}source\u{1f}Capsula\u{0306}"
            ]
        }
        try CatalogueSnapshotShape.verify(root)
        expect(.missingReference, root)
    }

    private func fixtureData() throws -> Data {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "web-synthetic-catalogue",
                                                 withExtension: "fixture", subdirectory: "Fixtures"))
        return try Data(contentsOf: url)
    }

    private func fixtureRoot() throws -> [String: [[String: Any]]] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: fixtureData()) as? [String: [[String: Any]]])
    }

    private func expect(_ error: CatalogueSnapshotReferences.Failure, _ root: [String: [[String: Any]]],
                        line: UInt = #line) {
        XCTAssertThrowsError(try CatalogueSnapshotReferences.verify(root), line: line) { actual in
            XCTAssertEqual(actual as? CatalogueSnapshotReferences.Failure, error, line: line)
        }
    }
}
