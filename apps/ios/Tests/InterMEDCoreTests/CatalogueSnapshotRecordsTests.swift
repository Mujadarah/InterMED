import Foundation
import XCTest
@testable import InterMEDCore

final class CatalogueSnapshotRecordsTests: XCTestCase {
    // Canonical output of buildSyntheticCatalogueBundle({label: "iOS-Fixture-1",
    // dataset: "anmdmr"}); no real product, source or patient records.
    func testNativeReaderAcceptsCanonicalSyntheticBundle() throws {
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

    func testStrictUTCValidationKeepsRoundTripBoundaries() {
        for valid in [
            "0001-01-01T00:00:00Z", "0999-01-01T00:00:00Z", "2000-02-29T00:00:00Z",
            "2024-02-29T23:59:59Z", "9999-12-31T23:59:59Z"
        ] {
            XCTAssertTrue(CatalogueSnapshotShape.validUTC(valid), valid)
        }
        for invalid in [
            "0000-01-01T00:00:00Z", "1900-02-29T00:00:00Z", "2026-02-29T00:00:00Z",
            "2026-00-01T00:00:00Z", "2026-13-01T00:00:00Z", "2026-01-00T00:00:00Z",
            "2026-01-32T00:00:00Z", "2026-01-01T24:00:00Z", "2026-01-01T00:00:60Z",
            "2026-01-01T00:00:00z", "2026-1-01T00:00:00Z"
        ] {
            XCTAssertFalse(CatalogueSnapshotShape.validUTC(invalid), invalid)
        }

        var state: UInt64 = 0x243f6a8885a308d3
        func next(_ bound: Int) -> Int {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            return Int((state >> 33) % UInt64(bound))
        }
        for _ in 0..<1_000 {
            let year = next(10_000)
            let month = next(15)
            let day = next(35)
            let hour = next(26)
            let minute = next(62)
            let second = next(62)
            let raw = String(format: "%04d-%02d-%02dT%02d:%02d:%02dZ", year, month, day, hour, minute, second)
            XCTAssertEqual(CatalogueSnapshotShape.validUTC(raw), legacyValidUTC(raw), raw)
        }
    }

    func testExactIdentifierValidationMatchesLegacyCharacterRules() {
        let cases = [
            "mp\u{1f}source\u{1f}product", "mp\u{1f}source\u{1f}prod uct",
            "mp\u{1f}source\u{1f}", "mp\u{1f}\u{1f}product", "\u{1f}source\u{1f}product",
            "mp\u{1f}source\u{1f}product\u{1f}extra", "mp source product",
            "mp\u{1f} source\u{1f}product", "mp\u{1f}source \u{1f}product",
            "mp\u{1f}\u{00a0}source\u{1f}product", "mp\u{1f}source\u{1f}product\u{2000}",
            "mp\u{1f}sou rce\u{1f}pro duct", "mp\u{1f}source\u{1f}prod\u{200b}uct",
            "mp\u{1f}source\u{1f}șprod\u{0306}uct", "mp\u{1f}source\u{1f}prod\u{7f}uct",
            "mp\u{1f}source\u{1f}prod\u{1e}uct"
        ]
        for id in cases {
            XCTAssertEqual(CatalogueSnapshotReferences.validID(id, prefix: "mp"), legacyValidID(id, prefix: "mp"), id)
        }

        let scalars: [Unicode.Scalar] = ["a", "0", "ș", "\u{1f}", " ", "\t", "\u{00a0}", "\u{200b}", "\u{7f}"]
        var state: UInt64 = 0x9e3779b97f4a7c15
        for length in 0...80 {
            for _ in 0..<20 {
                var id = "mp\u{1f}"
                for position in 0..<length {
                    state = state &* 6364136223846793005 &+ 1442695040888963407
                    if position == length / 2 { id.append("\u{1f}") }
                    id.unicodeScalars.append(scalars[Int((state >> 33) % UInt64(scalars.count))])
                }
                XCTAssertEqual(CatalogueSnapshotReferences.validID(id, prefix: "mp"), legacyValidID(id, prefix: "mp"), id)
            }
        }
    }

    private func legacyValidID(_ value: String, prefix: String) -> Bool {
        let pieces = value.split(separator: "\u{1f}", omittingEmptySubsequences: false)
        return pieces.count == 3 && pieces[0] == prefix && pieces.dropFirst().allSatisfy {
            !$0.isEmpty && $0.trimmingCharacters(in: .whitespacesAndNewlines) == $0 &&
                $0.unicodeScalars.allSatisfy { $0.value > 0x1f && $0.value != 0x7f }
        }
    }

    private func fixtureData() throws -> Data {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "synthetic-catalogue",
                                                 withExtension: "fixture", subdirectory: "Fixtures"))
        return try Data(contentsOf: url)
    }

    private func legacyValidUTC(_ raw: String) -> Bool {
        let clock = ISO8601DateFormatter()
        clock.formatOptions = [.withInternetDateTime]
        clock.timeZone = TimeZone(secondsFromGMT: 0)
        guard raw.utf8.count == 20, let date = clock.date(from: raw) else { return false }
        return clock.string(from: date) == raw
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
