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

    func testLegacyDocumentsHaveMissingDirectLinkEvidence() throws {
        let root = try readCatalogueFixture()
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        let document = try XCTUnwrap(projection.record(id: productID)?.regulatoryDocuments.first)
        XCTAssertEqual(document.directLinkResolution, .unavailable(reason: .missingEvidence))
    }

    func testExactSyntheticDirectLinkIsVerifiedWithoutGuessing() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        let document = try XCTUnwrap(projection.record(id: productID)?.regulatoryDocuments.first)
        XCTAssertEqual(document.directLinkResolution, .verifiedAuthorized(
            url: try XCTUnwrap(URL(string: directLinkURL)),
            approvalReference: directLinkApprovalReference,
            approvalScope: "exact-product-direct-link"
        ))
    }

    func testDirectLinkRejectsMalformedUnsafeAndMismatchedEvidence() throws {
        struct NegativeCase {
            let name: String
            let override: [String: Any]
            let reason: DocumentLinkUnavailableReason
        }
        let cases: [NegativeCase] = [
            .init(name: "version", override: ["matcherVersion": "future-2"], reason: .unsupportedVersion),
            .init(name: "register target", override: ["targetKind": "register-search"], reason: .unsupportedTarget),
            .init(name: "approval scope", override: ["approvalScope": presentFieldValue("unscoped")], reason: .approvalScopeMismatch),
            .init(name: "malformed", override: ["url": presentFieldValue("not a url")], reason: .malformedURL),
            .init(name: "host", override: ["url": presentFieldValue("https://example.invalid/fictional.pdf")], reason: .unsafeURL),
            .init(name: "userinfo", override: ["url": presentFieldValue("https://user@www.anm.ro/_/_RCP/FICT-PRODUCT.pdf")], reason: .unsafeURL),
            .init(name: "query", override: ["url": presentFieldValue(directLinkURL + "?download=1")], reason: .unsafeURL),
            .init(name: "document URL", override: ["url": presentFieldValue("https://www.anm.ro/_/_RCP/FICT-OTHER.pdf")], reason: .documentMismatch),
            .init(name: "type", override: ["documentType": presentFieldValue("PIL")], reason: .documentMismatch),
            .init(name: "language", override: ["language": presentFieldValue("en")], reason: .documentMismatch),
            .init(name: "document version", override: ["documentVersion": presentFieldValue("other-ios-rcp-2026-02")], reason: .documentMismatch),
            .init(name: "missing document version evidence", override: ["documentVersion": ["status": "missing"]], reason: .missingEvidence),
            .init(name: "strength", override: ["strength": presentFieldValue("250 mg")], reason: .productIdentityMismatch),
            .init(name: "form", override: ["dosageForm": presentFieldValue("fictional syrup iOS-Fixture-1")], reason: .productIdentityMismatch),
            .init(name: "authorization", override: ["authorizationNumber": presentFieldValue("AUTH-SYN-SP-PLACEBEX")], reason: .productIdentityMismatch),
            .init(name: "CIM", override: ["cim": presentFieldValue("FICT-CIM-0002")], reason: .productIdentityMismatch),
            .init(name: "commercial name", override: ["commercialName": presentFieldValue("Fictivol Duo iOS-Fixture-1")], reason: .productIdentityMismatch),
            .init(name: "route", override: ["route": presentFieldValue("intravenous-fictional")], reason: .productIdentityMismatch)
        ]
        for negative in cases {
            var root = try readCatalogueFixture()
            try makeFirstDocumentDirectLinked(&root, directOverride: negative.override)
            let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
            let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
            XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: negative.reason), negative.name)
        }
    }

    func testDirectLinkRejectsIncompleteExactProductIdentity() throws {
        var root = try readCatalogueFixture()
        root["products"]?[0]["route"] = ["status": "missing"]
        try makeFirstDocumentDirectLinked(&root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .missingProductIdentity))
    }

    func testDirectLinkRejectsAnInvalidClock() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: Date(timeIntervalSince1970: .nan))
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .invalidClock))
    }

    func testDirectLinkRejectsMissingMalformedExpiredOrStaleApprovalEvidence() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "approvalReference": ["status": "missing"]
        ])
        var projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        var productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .approvalMissing))

        root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "approvedAt": presentFieldValue("2026-02-31T00:00:00Z")
        ])
        projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .approvalMalformed))

        root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root)
        projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkDate("2027-01-01T00:00:00Z"))
        productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .approvalExpired))

        root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root)
        projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkDate("2026-12-01T00:00:00Z"))
        productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .verificationStale))
    }

    func testDirectLinkRequiresMatchingMultiProductSubdocumentApprovalScope() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "productScope": "explicit-multi-product-subdocument",
            "approvalScope": presentFieldValue("explicit-multi-product-subdocument-direct-link")
        ])
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .verifiedAuthorized(url: try XCTUnwrap(URL(string: directLinkURL)),
                                           approvalReference: directLinkApprovalReference,
                                           approvalScope: "explicit-multi-product-subdocument-direct-link"))

        root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "productScope": "explicit-multi-product-subdocument",
            "approvalScope": presentFieldValue("exact-product-direct-link")
        ])
        let wrongScope = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        XCTAssertEqual(wrongScope.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .approvalScopeMismatch))
    }

    func testDirectLinkRejectsDuplicatedExactProductAuthorizationAcrossProducts() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root)
        root["products"]?[1]["cim"] = presentFieldValue("FICT-CIM-0001")
        root["products"]?[1]["authorizationNumber"] = presentFieldValue("AUTH-SYN-SP-FICTIVOL")
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .duplicateProductIdentity))
    }

    func testDirectLinkMarksTwoVerifiedSameTypeCandidatesAmbiguous() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root)
        var documents = try XCTUnwrap(root["regulatoryDocuments"])
        var duplicate = try XCTUnwrap(documents.first)
        let firstID = try XCTUnwrap(duplicate["id"] as? String)
        let duplicateID = "rd\u{1f}source.synthetic\u{1f}RD-FICT-DUPLICATE"
        duplicate["id"] = duplicateID
        duplicate["sourceRecordKey"] = "RD-FICT-DUPLICATE"
        documents.insert(duplicate, at: 1)
        root["regulatoryDocuments"] = documents
        root["products"]?[0]["regulatoryDocumentIds"] = [firstID, duplicateID]
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.map(\.directLinkResolution), [
            .unavailable(reason: .ambiguousDocument), .unavailable(reason: .ambiguousDocument)
        ])
    }

    func testSharedDocumentURLRequiresExplicitEvidenceForEachAuthorization() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "productScope": "explicit-shared-authorizations",
            "approvalScope": presentFieldValue("explicit-shared-authorization-direct-link")
        ])
        root["products"]?[1]["cim"] = presentFieldValue("FICT-CIM-0002")
        var second = try XCTUnwrap(root["regulatoryDocuments"]?.first)
        let secondID = "rd\u{1f}source.synthetic\u{1f}RD-FICT-SHARED-SECOND"
        second["id"] = secondID
        second["sourceRecordKey"] = "RD-FICT-SHARED-SECOND"
        second["productId"] = try XCTUnwrap(root["products"]?[1]["id"] as? String)
        var direct = try XCTUnwrap(second["directLink"] as? [String: Any])
        direct["cim"] = presentFieldValue("FICT-CIM-0002")
        direct["authorizationNumber"] = presentFieldValue("AUTH-SYN-SP-PLACEBEX")
        direct["commercialName"] = presentFieldValue("Placebex iOS-Fixture-1")
        direct["productScope"] = "explicit-shared-authorizations"
        direct["approvalScope"] = presentFieldValue("explicit-shared-authorization-direct-link")
        second["directLink"] = direct
        root["regulatoryDocuments"]?.append(second)
        root["products"]?[1]["regulatoryDocumentIds"] = [secondID]
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        for index in [0, 1] {
            let productID = try XCTUnwrap(root["products"]?[index]["id"] as? String)
            XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                           .verifiedAuthorized(url: try XCTUnwrap(URL(string: directLinkURL)),
                                               approvalReference: directLinkApprovalReference,
                                               approvalScope: "explicit-shared-authorization-direct-link"))
        }
    }

    func testDirectLinkRejectsPartialStrengthForCombinationText() throws {
        var root = try readCatalogueFixture()
        root["products"]?[0]["strengthText"] = presentFieldValue("100 mg/20 mg/5 mg")
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "strength": presentFieldValue("20 mg")
        ])
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .productIdentityMismatch))
    }

    func testDirectLinkShapeRejectsUnknownAndMissingEvidenceKeys() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root)
        var direct = try XCTUnwrap(root["regulatoryDocuments"]?[0]["directLink"] as? [String: Any])
        direct["unexpected"] = true
        root["regulatoryDocuments"]?[0]["directLink"] = direct
        XCTAssertThrowsError(try CatalogueSnapshotShape.verify(root))

        root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root)
        direct = try XCTUnwrap(root["regulatoryDocuments"]?[0]["directLink"] as? [String: Any])
        direct.removeValue(forKey: "matcherVersion")
        root["regulatoryDocuments"]?[0]["directLink"] = direct
        XCTAssertThrowsError(try CatalogueSnapshotShape.verify(root))
    }

    private let directLinkURL = "https://www.anm.ro/_/_RCP/FICT-PRODUCT.pdf"
    private let directLinkDocumentVersion = "ios-rcp-2026-01"
    private let directLinkApprovalReference = "synthetic-ios-link-approval-001"
    private var directLinkNow: Date { directLinkDate("2026-06-01T00:00:00Z") }

    private func directLinkDate(_ raw: String) -> Date {
        let formatter = ISO8601DateFormatter()
        return formatter.date(from: raw) ?? Date(timeIntervalSince1970: 0)
    }

    private func presentFieldValue(_ value: String) -> [String: String] {
        ["status": "present", "value": value]
    }

    private func directLinkEvidence() -> [String: Any] {
        [
            "matcherVersion": "product-document-link-resolver-1",
            "targetKind": "direct-document",
            "productScope": "single-product",
            "documentType": presentFieldValue("RCP"),
            "language": presentFieldValue("ro"),
            "documentVersion": presentFieldValue(directLinkDocumentVersion),
            "url": presentFieldValue(directLinkURL),
            "cim": presentFieldValue("FICT-CIM-0001"),
            "authorizationNumber": presentFieldValue("AUTH-SYN-SP-FICTIVOL"),
            "commercialName": presentFieldValue("Fictivol iOS-Fixture-1"),
            "strength": presentFieldValue("500 mg"),
            "dosageForm": presentFieldValue("fictional tablet iOS-Fixture-1"),
            "route": presentFieldValue("oral-fictional"),
            "approvalReference": presentFieldValue(directLinkApprovalReference),
            "approvalScope": presentFieldValue("exact-product-direct-link"),
            "approvedAt": presentFieldValue("2026-01-01T00:00:00Z"),
            "approvalExpiresAt": presentFieldValue("2027-01-01T00:00:00Z"),
            "verifiedAt": presentFieldValue("2026-05-01T00:00:00Z"),
            "freshnessExpiresAt": presentFieldValue("2026-12-01T00:00:00Z")
        ]
    }

    private func makeFirstDocumentDirectLinked(
        _ root: inout [String: [[String: Any]]],
        directOverride: [String: Any] = [:]
    ) throws {
        var direct = directLinkEvidence()
        for (key, value) in directOverride { direct[key] = value }
        root["regulatoryDocuments"]?[0]["type"] = "RCP"
        root["regulatoryDocuments"]?[0]["url"] = directLinkURL
        root["regulatoryDocuments"]?[0]["language"] = presentFieldValue("ro")
        root["regulatoryDocuments"]?[0]["documentVersion"] = presentFieldValue(directLinkDocumentVersion)
        root["regulatoryDocuments"]?[0]["directLink"] = direct
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
    }

    private func readCatalogueFixture() throws -> [String: [[String: Any]]] {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "synthetic-catalogue", withExtension: "fixture",
                                                 subdirectory: "Fixtures"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: [[String: Any]]])
    }
}
