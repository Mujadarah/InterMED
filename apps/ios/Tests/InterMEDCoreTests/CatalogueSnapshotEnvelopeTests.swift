import Foundation
import XCTest
@testable import InterMEDCore

final class CatalogueSnapshotEnvelopeTests: XCTestCase {
    private let versionID = "dv\u{1f}native-test\u{1f}v1"
    private let sourceID = "ds\u{1f}intermed\u{1f}synthetic"
    // Generated with the web client's catalogueFingerprint() for this fixture.
    private let expectedFingerprint = "78880b8c85eadc2e"

    func testMatchesWebFingerprintWithUnicodeAndEscapes() throws {
        var root = fixture()
        XCTAssertEqual(try CatalogueSnapshotEnvelope.fingerprintOf(root), expectedFingerprint)
        root["datasetVersions"]?[0]["checksum"] = expectedFingerprint
        let parsed = try CatalogueSnapshotEnvelope.verify(encoded(root), manifest: manifest())
        XCTAssertEqual(parsed["products"]?.first?["commercialName"] as? String,
                       "Șirex 💊 / \"A\"\\\n\u{1f}")
    }

    func testWrongSchemaGenerationAndBothCountBoundariesAreRejected() throws {
        for (field, wrong) in [
            ("id", "other"), ("schemaVersion", "future"), ("minimumClientVersion", "7.0.0"),
            ("version", "v2"), ("dataset", "test-other")
        ] {
            var root = fixture()
            root["datasetVersions"]?[0][field] = wrong
            try expect(.generationMismatch, root)
        }
        var root = fixture()
        root["datasetVersions"]?[0]["sourceIds"] = [sourceID, sourceID]
        try expect(.generationMismatch, root)
        root = fixture()
        root["products"]?.append(["commercialName": "Extra"])
        try expect(.countMismatch, root)
        root = fixture()
        var counts = root["datasetVersions"]?[0]["recordCounts"] as? [String: Int] ?? [:]
        counts["products"] = 2
        root["datasetVersions"]?[0]["recordCounts"] = counts
        try expect(.countMismatch, root)

        root = fixture()
        root["datasetVersions"]?[0]["recordCounts"] = counts.mapValues { $0 != 0 }
        try expect(.countMismatch, root)
        try expect(.countMismatch, fixture(), expectedProducts: 2)
    }

    func testContentEditsAndUnknownCollectionFailClosed() throws {
        var root = fixture()
        root["products"]?[0]["commercialName"] = "Changed"
        try expect(.fingerprintMismatch, root)
        root = fixture()
        root["futureRecords"] = []
        try expect(.malformed, root)
    }

    private func fixture() -> [String: [[String: Any]]] {
        var root = Dictionary(uniqueKeysWithValues: CatalogueSnapshotEnvelope.collections.map { ($0, [[String: Any]]()) })
        root["products"] = [["commercialName": "Șirex 💊 / \"A\"\\\n\u{1f}"]]
        root["dataSources"] = [["id": sourceID]]
        var counts = root.mapValues(\.count)
        counts["datasetVersions"] = 1
        root["datasetVersions"] = [[
            "id": versionID, "dataset": "anmdmr", "version": "v1",
            "sourceIds": [sourceID], "schemaVersion": "medication-catalogue-1",
            "minimumClientVersion": "0.0.0", "checksum": expectedFingerprint, "recordCounts": counts
        ]]
        return root
    }

    private func manifest(_ products: Int = 1) throws -> NativeCatalogueManifest {
        let row: [String: Any] = [
            "$id": "public-v1", "datasetVersionId": versionID, "dataset": "anmdmr", "version": "v1",
            "sourceIds": [sourceID], "schemaVersion": "medication-catalogue-1",
            "minimumClientVersion": "0.0.0", "checksum": "sha256:" + String(repeating: "a", count: 64),
            "recordCounts": "{\"products\":\(products)}", "status": "published",
            "importedAt": "2026-03-05T00:00:00Z", "coverage": "Synthetic test",
            "rightsApprovalReference": "fictional-test", "clinicalReviewReference": "not for clinical use"
        ]
        return try ShellTestCatalogueTransport().decodeManifest(encoded(["rows": [row]]))
    }

    private func encoded(_ value: Any) throws -> Data {
        try JSONSerialization.data(withJSONObject: value)
    }

    private func expect(_ error: CatalogueSnapshotEnvelope.Failure, _ root: [String: [[String: Any]]],
                        expectedProducts: Int = 1, line: UInt = #line) throws {
        XCTAssertThrowsError(try CatalogueSnapshotEnvelope.verify(encoded(root), manifest: manifest(expectedProducts)),
                             line: line) { actual in
            XCTAssertEqual(actual as? CatalogueSnapshotEnvelope.Failure, error, line: line)
        }
    }
}
