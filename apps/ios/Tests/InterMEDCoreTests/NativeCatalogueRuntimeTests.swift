#if canImport(CryptoKit) && canImport(Darwin)
import Foundation
import XCTest
@testable import InterMEDCore

@MainActor
final class NativeCatalogueRuntimeTests: XCTestCase {
    func testDefaultBuildCannotOpenOrDownloadAnOfficialCatalogue() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let runtime = NativeCatalogueRuntime(directory: directory)
        let authorized = await runtime.hasCurrentGrant
        XCTAssertFalse(authorized)
        let local = try await runtime.current()
        XCTAssertNil(local)
        do {
            _ = try await runtime.update()
            XCTFail("No official download can start without an independent grant")
        } catch let error as NativeCatalogueRuntime.Failure {
            XCTAssertEqual(error, .noGrant)
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.path))
    }

    func testColdOpenNeedsIndependentExactGrantAndKeepsSourceFields() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (manifest, data) = try identityFixture()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let staging = OfflineCatalogueStore(directory: directory) { _ in }
        let publishedAt = instant.addingTimeInterval(-3600)
        _ = try await staging.activate(.init(stamp: .init(identity: manifest.identity, checksum: manifest.checksum,
                                                        publishedAt: publishedAt, manifest: manifest),
                                            bytes: data))

        let grant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                              rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                              validUntil: instant.addingTimeInterval(100))
        let clock = TestClock(instant)
        let allowed = NativeCatalogueRuntime(directory: directory, grants: [grant], loader: .init(), clock: { clock.now })
        let opened = try await allowed.current()
        let catalogue = try XCTUnwrap(opened)
        let result = try XCTUnwrap(catalogue.search("FICT-CIM-0001").matches.first)
        let item = try XCTUnwrap(catalogue.medicine(result.productID))
        XCTAssertEqual(item.cim, .present("FICT-CIM-0001"))
        XCTAssertFalse(catalogue.recoveredPrevious)
        XCTAssertEqual(catalogue.validUntil, grant.validUntil)
        XCTAssertEqual(catalogue.favoriteAvailability(result.productID), .available)
        XCTAssertEqual(catalogue.favoriteAvailability("absent-fixture"), .notListed)
        clock.advance(to: grant.validUntil)
        XCTAssertEqual(catalogue.favoriteAvailability(result.productID), .notCheckable)
        XCTAssertEqual(catalogue.favoriteAvailability("absent-fixture"), .notCheckable)
        XCTAssertNil(catalogue.medicine(result.productID))


        let readWithoutGrant = NativeCatalogueRuntime(directory: directory)
        let unavailable = try await readWithoutGrant.current()
        XCTAssertNil(unavailable)
        let elapsed = NativeCatalogueRuntime(directory: directory, grants: [grant], loader: .init(),
                                            clock: { instant.addingTimeInterval(100) })
        let expired = try await elapsed.current()
        XCTAssertNil(expired)
    }

    private func identityFixture() throws -> (NativeCatalogueManifest, Data) {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "web-synthetic-catalogue", withExtension: "fixture",
                                                 subdirectory: "Fixtures"))
        var root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: [[String: Any]]])
        let removed = ["activeIngredients", "medicationIngredients", "atcCodes", "manufacturers",
                       "marketingAuthorizationHolders", "regulatoryDocuments"]
        for key in removed { root[key] = [] }
        let missing = ["status": "missing"]
        for index in (root["products"] ?? []).indices {
            for field in ["route", "marketingAuthorizationHolderId", "authorizationNumber",
                          "authorizationDate", "authorizationStatus", "presentationOrPackDescription"] {
                root["products"]?[index][field] = missing
            }
            for field in ["atcCodeIds", "manufacturerIds", "regulatoryDocumentIds"] {
                root["products"]?[index][field] = [String]()
            }
        }
        let counts = root.mapValues(\.count)
        let rights = "fictional-rights-v1"
        let review = "fictional-review-v1"
        root["datasetVersions"]?[0]["recordCounts"] = counts
        root["datasetVersions"]?[0]["rightsApprovalReference"] = rights
        root["datasetVersions"]?[0]["clinicalReviewReference"] = review
        root["dataSources"]?[0]["sourceKey"] = "anmdmr.nomenclator"
        root["dataSources"]?[0]["importMethod"] = "xlsx-identity-only"
        root["dataSources"]?[0]["rightsStatus"] = "granted"
        root["dataSources"]?[0]["allowedUses"] = ["display", "offline-cache"]
        root["dataSources"]?[0]["prohibitedUses"] = ["commercial-use"]
        root["dataSources"]?[0]["licenseOrPermissionReference"] = ["status": "present", "value": rights]
        root["dataSources"]?[0]["attributionRequirements"] = ["status": "present", "value": "Fixture only"]
        root["dataSources"]?[0]["permissionExpiresAt"] = ["status": "present", "value": "2027-01-01T00:00:00.000Z"]
        let fingerprint = try CatalogueSnapshotEnvelope.fingerprintOf(root)
        root["datasetVersions"]?[0]["checksum"] = fingerprint

        let bytes = try JSONSerialization.data(withJSONObject: root)
        let version = try XCTUnwrap(root["datasetVersions"]?.first)
        let encodedCounts = String(decoding: try JSONSerialization.data(withJSONObject: counts), as: UTF8.self)
        let row: [String: Any] = [
            "$id": "public-v1", "datasetVersionId": try XCTUnwrap(version["id"]), "dataset": "anmdmr",
            "version": try XCTUnwrap(version["version"]), "sourceIds": try XCTUnwrap(version["sourceIds"]),
            "schemaVersion": "medication-catalogue-1", "minimumClientVersion": "0.0.0",
            "checksum": appleCatalogueDigest(bytes), "recordCounts": encodedCounts,
            "status": "published", "importedAt": "2026-01-01T00:00:00Z", "publishedAt": "2025-12-31T23:00:00Z",
            "coverage": "Synthetic identity test", "rightsApprovalReference": rights, "clinicalReviewReference": review
        ]
        let manifest = try ShellTestCatalogueTransport().decodeManifest(JSONSerialization.data(withJSONObject: ["rows": [row]]))
        return (manifest, bytes)
    }
}
private final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Date

    init(_ value: Date) { self.value = value }
    var now: Date { lock.withLock { value } }
    func advance(to date: Date) { lock.withLock { value = date } }
}
#endif
