import Foundation
import XCTest
@testable import InterMEDCore

final class CataloguePayloadTests: XCTestCase {
    let zipped = Data(base64Encoded: "H4sIAAAAAAACA6tWKq7MK8lILclMVrIqKSpNrQUAsgPIGBIAAAA=")!
    let canonical = Data(#"{"synthetic":true}"#.utf8)
    let compressedHash = "sha256:" + String(repeating: "a", count: 64)
    let manifestHash = "sha256:" + String(repeating: "b", count: 64)
    let generation = "dv\u{1f}intermed-test\u{1f}fixture"

    func testBoundedInflaterSupportsOneCompleteGzipMemberOnly() throws {
        XCTAssertEqual(try GzipCatalogueInflater.decode(zipped, limit: 18), canonical)
        XCTAssertThrowsError(try GzipCatalogueInflater.decode(zipped, limit: 17))
        XCTAssertThrowsError(try GzipCatalogueInflater.decode(zipped + Data([1]), limit: 24))
        XCTAssertThrowsError(try GzipCatalogueInflater.decode(zipped.dropLast(), limit: 24))
    }

    func testCatalogueNeedsBothHashesAndExactCompressedSize() throws {
        let transport = ShellTestCatalogueTransport()
        let manifestData = try JSONSerialization.data(withJSONObject: ["rows": [[
            "$id": "public-v1", "datasetVersionId": generation, "dataset": "anmdmr", "version": "fixture",
            "sourceIds": ["synthetic-test"], "schemaVersion": "medication-catalogue-1",
            "minimumClientVersion": "0.0.0", "checksum": manifestHash,
            "recordCounts": "{\"products\":1}", "status": "published",
            "importedAt": "2026-03-05T00:00:00.000Z", "coverage": "Synthetic test",
            "rightsApprovalReference": "fictional-test", "clinicalReviewReference": "not for clinical use"
        ]]])
        let manifest = try transport.decodeManifest(manifestData)
        let descriptorData = try JSONSerialization.data(withJSONObject: ["rows": [[
            "$id": "descriptor-1", "datasetVersionId": generation, "fileId": "catalogue-1",
            "fileName": "catalogue.json.gz", "contentType": "application/gzip",
            "byteSize": zipped.count, "checksum": compressedHash
        ]]])
        let descriptor = try transport.decodeDescriptor(descriptorData, manifest: manifest)
        let compressed = zipped
        let plain = canonical
        let compressedHash = compressedHash
        let manifestHash = manifestHash
        let verify = CataloguePayloadVerifier { data in
            if data == compressed { return compressedHash }
            if data == plain { return manifestHash }
            return "invalid"
        }
        let noPlainHash = CataloguePayloadVerifier { _ in compressedHash }
        XCTAssertEqual(try verify.verify(zipped, manifest: manifest, descriptor: descriptor), plain)
        XCTAssertThrowsError(try verify.verify(zipped.dropLast(), manifest: manifest, descriptor: descriptor)) {
            XCTAssertEqual($0 as? CataloguePayloadError, .unexpectedSize)
        }
        XCTAssertThrowsError(try noPlainHash.verify(zipped, manifest: manifest, descriptor: descriptor)) {
            XCTAssertEqual($0 as? CataloguePayloadError, .integrityMismatch)
        }
    }
}
