import Foundation
import XCTest
@testable import InterMEDCore

final class CatalogueDisplayProjectionTests: XCTestCase {
    func testProjectsVerbatimIdentityAndSearchesLeafFields() throws {
        let root = try readWebFixture()
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root)
        let brand = projection.catalogueIndex.search("fictivol").matches.first
        let code = projection.catalogueIndex.search("FICT-CIM-0001").matches.first
        let ingredient = projection.catalogueIndex.search("Fictivolinum").matches.first
        XCTAssertNotNil(brand)
        XCTAssertEqual(brand?.productID, code?.productID)
        XCTAssertEqual(brand?.productID, ingredient?.productID)
        let productID = try XCTUnwrap(brand?.productID)
        let record = try XCTUnwrap(projection.record(id: productID))
        let product = try XCTUnwrap(root["products"]?.first { $0["id"] as? String == productID })
        XCTAssertEqual(record.name, product["commercialName"] as? String)
        XCTAssertEqual(record.sourceRecordKey, product["sourceProductId"] as? String)
        XCTAssertEqual(record.datasetVersionID, product["datasetVersionId"] as? String)
        XCTAssertEqual(record.cim, .present("FICT-CIM-0001"))
        XCTAssertFalse(record.sourceName.isEmpty)
    }

    func testUnknownAndMissingRemainSeparate() throws {
        var root = try readWebFixture()
        root["products"]?[0]["strengthText"] = ["status": "unknown", "reason": "conflicting-values"]
        root["products"]?[0]["dosageFormId"] = ["status": "missing"]
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root)
        let id = try XCTUnwrap(root["products"]?.first?["id"] as? String)
        let detail = try XCTUnwrap(projection.record(id: id))
        XCTAssertEqual(detail.strength, .unknown(reason: "conflicting-values"))
        XCTAssertEqual(detail.form, .missing)
        XCTAssertNil(detail.strength.value)
    }

    func testProjectsPackRouteAndRegulatoryIdentityWithoutInferringMissingFields() throws {
        var root = try readWebFixture()
        root["products"]?[0]["presentationOrPackDescription"] = ["status": "present", "value": "Cutie fictivă × 20"]
        root["products"]?[0]["route"] = ["status": "unknown", "reason": "source-marked-unknown"]
        root["products"]?[0]["authorizationNumber"] = ["status": "missing"]
        root["products"]?[0]["authorizationStatus"] = ["status": "present", "value": "Statut de test"]
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root)
        let id = try XCTUnwrap(root["products"]?.first?["id"] as? String)
        let detail = try XCTUnwrap(projection.record(id: id))
        XCTAssertEqual(detail.pack, .present("Cutie fictivă × 20"))
        XCTAssertEqual(detail.route, .unknown(reason: "source-marked-unknown"))
        XCTAssertEqual(detail.authorizationNumber, .missing)
        XCTAssertEqual(detail.authorizationStatus, .present("Statut de test"))
    }

    private func readWebFixture() throws -> [String: [[String: Any]]] {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "web-synthetic-catalogue", withExtension: "fixture",
                                                 subdirectory: "Fixtures"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: [[String: Any]]])
    }
}
