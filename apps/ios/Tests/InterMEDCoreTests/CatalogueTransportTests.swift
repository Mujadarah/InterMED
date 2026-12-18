import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import InterMEDCore

final class CatalogueTransportTests: XCTestCase {
    private let source = ShellTestCatalogueTransport()
    private let versionID = "dv\u{1f}native-test\u{1f}v1"
    private let testDigest = "sha256:" + String(repeating: "a", count: 64)

    func testUsesExactGenerationManifestRequestAndVersionScopedDescriptor() throws {
        let request = try source.manifestRequest(identities: [versionID])
        XCTAssertEqual(request.httpMethod, "GET")
        XCTAssertEqual(request.url?.host, "fra.cloud.appwrite.io")
        XCTAssertEqual(request.url?.path, "/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows")
        XCTAssertNil(request.value(forHTTPHeaderField: "X-Appwrite-Key"))
        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
        XCTAssertNotNil(request.value(forHTTPHeaderField: "X-Appwrite-Project"))
        XCTAssertFalse(request.httpShouldHandleCookies)
        let requestComponents = try XCTUnwrap(request.url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false) })
        let queries = try XCTUnwrap(requestComponents.queryItems).map(\.value)
        XCTAssertTrue(queries.contains { $0?.contains(#""published""#) == true })
        let match = queries.compactMap { $0 }.first { $0.contains("datasetVersionId") }
        let predicate = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(try XCTUnwrap(match).utf8)) as? [String: Any])
        XCTAssertEqual(predicate["values"] as? [String], [versionID])
        XCTAssertThrowsError(try source.manifestRequest(identities: []))
        XCTAssertThrowsError(try source.manifestRequest(identities: ["untrusted-row-id"]))
        let manifest = try source.decodeManifest(makeManifest())
        let query = try XCTUnwrap(source.descriptorRequest(for: manifest).url)
        XCTAssertTrue(query.absoluteString.contains("dataset-bundles"))
    }

    func testRejectsWrongStatusSchemaCountAndNonCanonicalIdentifier() throws {
        for update in [
            ["status": "superseded"], ["schemaVersion": "future"], ["minimumClientVersion": "2.0.0"],
            ["recordCounts": "{\"products\":-1}"], ["datasetVersionId": "row-id"],
            ["checksum": "sha256:INVALID"], ["dataset": "clinical-live"]
        ] {
            XCTAssertThrowsError(try source.decodeManifest(makeManifest(update))) { _ in }
        }
        XCTAssertThrowsError(try source.decodeManifest(Data(repeating: 0, count: 1_048_577)))
    }

    func testDescriptorRequiresMatchedVersionAndStrictBound() throws {
        let manifest = try source.decodeManifest(makeManifest())
        let valid = try source.decodeDescriptor(makeDescriptor(), manifest: manifest)
        let request = try source.bundleRequest(for: valid)
        XCTAssertEqual(request.url?.host, "fra.cloud.appwrite.io")
        XCTAssertEqual(request.url?.path, "/v1/storage/buckets/published-datasets/files/catalogue-1/view")
        for update: [String: Any] in [
            ["fileId": "../keys"], ["fileId": "https://example.org"], ["byteSize": 8_388_609],
            ["datasetVersionId": "wrong"], ["contentType": "text/html"]
        ] {
            XCTAssertThrowsError(try source.decodeDescriptor(makeDescriptor(update), manifest: manifest))
        }
    }

    private func makeManifest(_ update: [String: String] = [:]) throws -> Data {
        var row: [String: Any] = [
            "$id": "public-v1", "datasetVersionId": versionID, "dataset": "anmdmr", "version": "v1",
            "sourceIds": ["synthetic-test"], "schemaVersion": "medication-catalogue-1",
            "minimumClientVersion": "0.0.0", "checksum": testDigest,
            "recordCounts": "{\"products\":1}", "status": "published",
            "importedAt": "2026-03-05T00:00:00.000Z", "coverage": "Synthetic test",
            "rightsApprovalReference": "fictional-test", "clinicalReviewReference": "not for clinical use"
        ]
        for (key, value) in update { row[key] = value }
        return try JSONSerialization.data(withJSONObject: ["rows": [row]])
    }

    private func makeDescriptor(_ update: [String: Any] = [:]) throws -> Data {
        var row: [String: Any] = [
            "$id": "descriptor-1", "datasetVersionId": versionID, "fileId": "catalogue-1",
            "fileName": "catalogue.json.gz", "contentType": "application/gzip", "byteSize": "42", "checksum": testDigest
        ]
        for (key, value) in update { row[key] = value }
        return try JSONSerialization.data(withJSONObject: ["rows": [row]])
    }
}
