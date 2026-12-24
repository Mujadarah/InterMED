import Foundation
import XCTest
@testable import InterMEDCore

final class CatalogueDisplayProjectionTests: XCTestCase {
    func testProjectsVerbatimIdentityAndSearchesLeafFields() throws {
        let root = try readCatalogueFixture()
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

    func testProjectionFacetsFilterExactVerbatimSourceFields() throws {
        var root = try readCatalogueFixture()
        root["products"]?[0]["originalDciText"] = ["status": "present", "value": "Șirexină"]
        root["products"]?[0]["strengthText"] = ["status": "present", "value": "10 mg"]
        root["products"]?[1]["originalDciText"] = ["status": "present", "value": "Sirexina"]
        root["products"]?[1]["strengthText"] = ["status": "present", "value": "10 mg/ml"]
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root)
        let firstID = try XCTUnwrap(root["products"]?[0]["id"] as? String)

        XCTAssertEqual(projection.catalogueIndex.filterFacets.activeSubstances, ["Sirexina", "Șirexină"])
        XCTAssertEqual(projection.catalogueIndex.filterFacets.strengths, ["10 mg", "10 mg/ml"])
        XCTAssertEqual(projection.catalogueIndex.filterFacets.forms, ["fictional tablet iOS-Fixture-1"])
        let filters = CatalogueSearchFilters(activeSubstance: "Șirexină", strength: "10 mg",
                                             form: "fictional tablet iOS-Fixture-1")
        let result = projection.catalogueIndex.search("ios-fixture", filters: filters)
        XCTAssertEqual(result.total, 1)
        XCTAssertEqual(result.matches.map(\.productID), [firstID])
        XCTAssertEqual(projection.catalogueIndex.search("ios-fixture", filters: CatalogueSearchFilters(activeSubstance: "Absentă")).total, 0)
    }

    func testUnknownAndMissingRemainSeparate() throws {
        var root = try readCatalogueFixture()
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
        var root = try readCatalogueFixture()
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

    func testCompositionRetainsVerbatimStrengthAndDoesNotConfirmAnUnresolvedCandidate() throws {
        var root = try readCatalogueFixture()
        root["medicationIngredients"]?[0]["mappingStatus"] = "unresolved"
        root["medicationIngredients"]?[0]["strengthOriginalText"] = ["status": "present", "value": "1,000 mg"]
        root["medicationIngredients"]?[0]["strengthValueNormalized"] = ["status": "unknown", "reason": "ambiguous-decimal"]
        root["medicationIngredients"]?[0]["denominatorUnit"] = [
            "status": "invalid", "sourceText": "?", "reason": "unrecognized-unit"
        ]
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root)
        let products = try XCTUnwrap(root["products"])
        let first = try XCTUnwrap(projection.record(id: XCTUnwrap(products[0]["id"] as? String)))
        let other = try XCTUnwrap(projection.record(id: XCTUnwrap(products[1]["id"] as? String)))
        XCTAssertEqual(first.linkedIngredients.count, 1)
        let row = try XCTUnwrap(first.linkedIngredients.first)
        XCTAssertEqual(row.mapping, .unresolved)
        XCTAssertEqual(row.preferredName, "Fictivolinum iOS-Fixture-1")
        XCTAssertEqual(row.dci, .missing)
        XCTAssertEqual(row.strength, .present("1,000 mg"))
        XCTAssertEqual(row.qualityNotes, [.invalidUnit, .ambiguousDecimal])
        XCTAssertEqual(other.linkedIngredients.count, 3)
        XCTAssertTrue(other.linkedIngredients.allSatisfy { $0.mapping == .confirmed && $0.dci.value != nil })
        XCTAssertFalse(other.linkedIngredients.contains { $0.identity == row.identity })
    }

    func testDocumentOrderAndUnavailableLinksFollowOnlyTheProductsDeclaredReferences() throws {
        var root = try readCatalogueFixture()
        var documents = try XCTUnwrap(root["regulatoryDocuments"])
        let first = try XCTUnwrap(documents.first)
        let firstID = try XCTUnwrap(first["id"] as? String)
        let otherID = try XCTUnwrap(documents[1]["id"] as? String)
        let missingID = "rd\u{1f}source.synthetic\u{1f}RD-FICT-MISSING"
        let invalidID = "rd\u{1f}source.synthetic\u{1f}RD-FICT-INVALID"
        var missing = first
        missing["id"] = missingID
        missing["sourceRecordKey"] = "RD-FICT-MISSING"
        missing["url"] = "  "
        missing["title"] = ["status": "missing"]
        var invalid = first
        invalid["id"] = invalidID
        invalid["sourceRecordKey"] = "RD-FICT-INVALID"
        invalid["url"] = "file:///fictional.pdf"
        invalid["title"] = ["status": "unknown", "reason": "source-marked-unknown"]
        documents[0]["cacheRightsStatus"] = "permitted"
        documents[0]["cachedContentReference"] = ["status": "present", "value": "fictional-opaque-reference"]
        documents.append(contentsOf: [missing, invalid])
        root["regulatoryDocuments"] = documents
        root["products"]?[0]["regulatoryDocumentIds"] = [invalidID, firstID, missingID]
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)

        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        let otherProductID = try XCTUnwrap(root["products"]?[1]["id"] as? String)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root)
        let rows = try XCTUnwrap(projection.record(id: productID)).regulatoryDocuments
        XCTAssertEqual(rows.map(\.id), [invalidID, firstID, missingID])
        XCTAssertEqual(rows.map(\.linkState), [.invalid, .notEnabled, .missing])
        XCTAssertEqual(rows.map(\.hasCachedReference), [false, true, false])
        XCTAssertEqual(rows[0].title, .unknown(reason: "source-marked-unknown"))
        XCTAssertEqual(rows[2].title, .missing)
        XCTAssertEqual(projection.record(id: otherProductID)?.regulatoryDocuments.map(\.id), [otherID])

        root["products"]?[0]["regulatoryDocumentIds"] = [String]()
        let noLinks = try CatalogueDisplayProjection(validatedSnapshot: root)
        XCTAssertEqual(noLinks.record(id: productID)?.regulatoryDocuments, [])
        root["products"]?[0]["regulatoryDocumentIds"] = [otherID]
        XCTAssertThrowsError(try CatalogueSnapshotReferences.verify(root)) {
            XCTAssertEqual($0 as? CatalogueSnapshotReferences.Failure, .wrongDocumentOwner)
        }
    }

    func testDocumentURLsRemainInactiveAndBypassFormsStayInvalid() throws {
        let cases: [(String, CatalogueRegulatoryDocumentDetail.LinkState)] = [
            ("https://nomenclator.anm.ro/medicamente", .notEnabled),
            ("https://foreign.example/fictional.pdf", .notEnabled),
            ("http://www.anm.ro/_/_RCP/fictional.pdf", .notEnabled),
            ("file:///fictional.pdf", .invalid),
            ("javascript:fictional", .invalid),
            ("https://user@nomenclator.anm.ro/fictional.pdf", .invalid),
            ("https://user:password@nomenclator.anm.ro/fictional.pdf", .invalid),
            ("https://nomenclator.anm.ro/fictional document.pdf", .invalid)
        ]
        for (url, expected) in cases {
            var root = try readCatalogueFixture()
            root["regulatoryDocuments"]?[0]["url"] = url
            try CatalogueSnapshotShape.verify(root)
            try CatalogueSnapshotReferences.verify(root)
            let projection = try CatalogueDisplayProjection(validatedSnapshot: root)
            let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
            XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.linkState, expected, url)
        }
    }

    private func readCatalogueFixture() throws -> [String: [[String: Any]]] {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "synthetic-catalogue", withExtension: "fixture",
                                                 subdirectory: "Fixtures"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: [[String: Any]]])
    }
}
