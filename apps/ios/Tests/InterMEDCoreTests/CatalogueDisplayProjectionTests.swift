import Foundation
import XCTest
@testable import InterMEDCore

final class CatalogueDisplayProjectionTests: XCTestCase {
    func testPublicationEvidenceKeepsBothPayloadFieldsDistinctAndVerbatim() throws {
        var root = try readCatalogueFixture()
        let initial = try CataloguePublicationEvidence(validatedSnapshot: root)
        XCTAssertEqual(initial.publishedAt, .present("2026-01-01T00:00:00Z"))
        XCTAssertEqual(initial.upstreamPublishedAt, .missing)
        root["datasetVersions"]?[0]["publishedAt"] = ["status": "unknown", "reason": "not-determinable"]
        root["datasetVersions"]?[0]["upstreamPublishedAt"] = ["status": "present", "value": " 31.12.2025 "]
        let changed = try CataloguePublicationEvidence(validatedSnapshot: root)
        XCTAssertEqual(changed.publishedAt, .unknown(reason: "not-determinable"))
        XCTAssertEqual(changed.upstreamPublishedAt, .present(" 31.12.2025 "))
        root["datasetVersions"]?[0]["publishedAt"] = ["status": "missing"]
        root["datasetVersions"]?[0]["upstreamPublishedAt"] = ["status": "unknown", "reason": "source-marked-unknown"]
        let undated = try CataloguePublicationEvidence(validatedSnapshot: root)
        XCTAssertEqual(undated.publishedAt, .missing)
        XCTAssertEqual(undated.upstreamPublishedAt, .unknown(reason: "source-marked-unknown"))
        root["datasetVersions"] = []
        XCTAssertThrowsError(try CataloguePublicationEvidence(validatedSnapshot: root))
    }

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
        XCTAssertEqual(document.directLinkResolution, try XCTUnwrap(verifiedDirectLinkResolution()))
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
            .init(name: "generic register", override: ["url": presentFieldValue("https://nomenclator.anm.ro/medicamente")], reason: .unsafeURL),
            .init(name: "dot segment", override: ["url": presentFieldValue("https://www.anm.ro/_/_RCP/a/../FICT.pdf")], reason: .unsafeURL),
            .init(name: "encoded dot segment", override: ["url": presentFieldValue("https://www.anm.ro/_/_RCP/%2E%2E/FICT.pdf")], reason: .unsafeURL),
            .init(name: "backslash", override: ["url": presentFieldValue("https://www.anm.ro/_/_RCP/a\\FICT.pdf")], reason: .unsafeURL),
            .init(name: "encoded control", override: ["url": presentFieldValue("https://www.anm.ro/_/_RCP/a%00FICT.pdf")], reason: .unsafeURL),
            .init(name: "EMA family single scope", override: ["url": presentFieldValue("https://www.ema.europa.eu/en/documents/product-information/fictional-product-information-ro.pdf")], reason: .unsafeURL),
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
            "subdocumentReference": presentFieldValue("synthetic exact 500 mg fictional tablet section"),
            "approvalScope": presentFieldValue("explicit-multi-product-subdocument-direct-link")
        ])
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       try XCTUnwrap(verifiedDirectLinkResolution(
                        approvalScope: "explicit-multi-product-subdocument-direct-link"
                       )))

        root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "productScope": "explicit-multi-product-subdocument",
            "subdocumentReference": presentFieldValue("synthetic exact 500 mg fictional tablet section"),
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
        var duplicateDirect = try XCTUnwrap(duplicate["directLink"] as? [String: Any])
        duplicateDirect["documentId"] = presentFieldValue(duplicateID)
        duplicateDirect["documentSourceRecordKey"] = presentFieldValue("RD-FICT-DUPLICATE")
        duplicate["directLink"] = duplicateDirect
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

    func testRepeatedByteExactDocumentIDRendersOnceWithoutFalseAmbiguity() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root)
        let firstID = try XCTUnwrap(root["regulatoryDocuments"]?[0]["id"] as? String)
        root["products"]?[0]["regulatoryDocumentIds"] = [firstID, firstID]
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        let rows = try XCTUnwrap(projection.record(id: productID)?.regulatoryDocuments)
        XCTAssertEqual(rows.map(\.id), [firstID])
        guard case .verifiedAuthorized = rows[0].directLinkResolution else {
            return XCTFail("A repeated exact declared ID must render once and must not count as two candidates")
        }
    }

    func testComposedDecomposedDistinctDocumentIDsRemainSeparateInBothOrders() throws {
        for reversed in [false, true] {
            var root = try readCatalogueFixture()
            try makeFirstDocumentDirectLinked(&root)
            var documents = try XCTUnwrap(root["regulatoryDocuments"])
            let composedID = "rd\u{1f}source.synthetic\u{1f}RD-Fictivă"
            let decomposedID = "rd\u{1f}source.synthetic\u{1f}RD-Fictiva\u{0306}"
            var first = try XCTUnwrap(documents.first)
            first["id"] = composedID
            first["sourceRecordKey"] = "RD-COMPOSED-DISTINCT"
            var firstDirect = try XCTUnwrap(first["directLink"] as? [String: Any])
            firstDirect["documentId"] = presentFieldValue(composedID)
            firstDirect["documentSourceRecordKey"] = presentFieldValue("RD-COMPOSED-DISTINCT")
            first["directLink"] = firstDirect
            var second = first
            second["id"] = decomposedID
            second["sourceRecordKey"] = "RD-DECOMPOSED-DISTINCT"
            var secondDirect = try XCTUnwrap(second["directLink"] as? [String: Any])
            secondDirect["documentId"] = presentFieldValue(decomposedID)
            secondDirect["documentSourceRecordKey"] = presentFieldValue("RD-DECOMPOSED-DISTINCT")
            second["directLink"] = secondDirect
            let ordered = reversed ? [second, first] : [first, second]
            documents[0] = ordered[0]
            documents.insert(ordered[1], at: 1)
            root["regulatoryDocuments"] = documents
            root["products"]?[0]["regulatoryDocumentIds"] = ordered.compactMap { $0["id"] as? String }
            try CatalogueSnapshotShape.verify(root)
            try CatalogueSnapshotReferences.verify(root)
            let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
            let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
            let rows = try XCTUnwrap(projection.record(id: productID)?.regulatoryDocuments)
            XCTAssertEqual(rows.map(\.id), ordered.compactMap { $0["id"] as? String })
            XCTAssertEqual(rows.map(\.directLinkResolution), [
                .unavailable(reason: .ambiguousDocument), .unavailable(reason: .ambiguousDocument)
            ], "byte-distinct composed/decomposed IDs must remain two distinct same-type candidates")
        }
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
        direct["documentId"] = presentFieldValue(secondID)
        direct["documentSourceRecordKey"] = presentFieldValue("RD-FICT-SHARED-SECOND")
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
                           try XCTUnwrap(verifiedDirectLinkResolution(
                            approvalScope: "explicit-shared-authorization-direct-link"
                           )))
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

    func testDirectLinkReevaluatesApprovalAndFreshnessAtCurrentClock() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "approvedAt": presentFieldValue("2026-06-01T00:00:00Z"),
            "approvalExpiresAt": presentFieldValue("2026-06-01T00:00:10Z"),
            "verifiedAt": presentFieldValue("2026-06-01T00:00:00Z"),
            "freshnessExpiresAt": presentFieldValue("2026-06-01T00:00:30Z")
        ])
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        let documentID = try XCTUnwrap(root["regulatoryDocuments"]?[0]["id"] as? String)
        guard case .verifiedAuthorized = projection.record(id: productID)?.regulatoryDocuments
            .first(where: { $0.id == documentID })?.directLinkResolution else {
            return XCTFail("Initial controlled instant must be verified")
        }
        for second in [9] {
            guard case .verifiedAuthorized = projection.directLinkResolution(
                productID: productID, documentID: documentID,
                now: directLinkNow.addingTimeInterval(TimeInterval(second))
            ) else { return XCTFail("T+9 must remain inside the approval interval") }
        }
        for second in [10, 11] {
            XCTAssertEqual(projection.directLinkResolution(
                productID: productID, documentID: documentID,
                now: directLinkNow.addingTimeInterval(TimeInterval(second))
            ), .unavailable(reason: .approvalExpired), "T+\(second) is outside approval")
            XCTAssertEqual(projection.record(id: productID, now: directLinkNow.addingTimeInterval(TimeInterval(second)))?
                .regulatoryDocuments.first?.directLinkResolution,
                .unavailable(reason: .approvalExpired), "The refreshed row must not retain the stale verified state")
        }

        root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "approvedAt": presentFieldValue("2026-06-01T00:00:00Z"),
            "approvalExpiresAt": presentFieldValue("2026-06-01T00:00:30Z"),
            "verifiedAt": presentFieldValue("2026-06-01T00:00:00Z"),
            "freshnessExpiresAt": presentFieldValue("2026-06-01T00:00:10Z")
        ])
        let freshnessFirst = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        XCTAssertEqual(freshnessFirst.directLinkResolution(
            productID: productID, documentID: documentID, now: directLinkNow.addingTimeInterval(10)
        ), .unavailable(reason: .verificationStale))
    }

    func testDirectLinkUsesOriginalFormByIDAndRejectsDisplayLabelGuessing() throws {
        var root = try readCatalogueFixture()
        root["dosageForms"]?[0]["displayName"] = "Etichetă afișată diferită"
        try makeFirstDocumentDirectLinked(&root)
        var projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        guard case .verifiedAuthorized = projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution else {
            return XCTFail("The exact original form text resolved by ID must remain authoritative")
        }

        root = try readCatalogueFixture()
        root["dosageForms"]?[0]["displayName"] = "Etichetă afișată diferită"
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "dosageForm": presentFieldValue("Etichetă afișată diferită")
        ])
        projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .productIdentityMismatch))
    }

    func testDirectLinkRejectsChangedDocumentProvenance() throws {
        let cases: [(String, [String: Any])] = [
            ("document id", ["documentId": presentFieldValue("rd\u{1f}source.synthetic\u{1f}RD-OTHER")]),
            ("source id", ["documentSourceId": presentFieldValue("ds\u{1f}intermed\u{1f}source.other")]),
            ("source record", ["documentSourceRecordKey": presentFieldValue("RD-OTHER")]),
            ("source version", ["documentSourceVersion": presentFieldValue("synthetic-2")])
        ]
        for (name, override) in cases {
            var root = try readCatalogueFixture()
            try makeFirstDocumentDirectLinked(&root, directOverride: override)
            let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
            let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
            XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: .documentMismatch), name)
        }
    }

    func testDirectLinkRejectsUnicodeCanonicalEquivalenceAsMismatch() throws {
        let composed = "Fictivă iOS-Fixture-1"
        let decomposed = "Fictiva\u{0306} iOS-Fixture-1"
        var root = try readCatalogueFixture()
        root["products"]?[0]["commercialName"] = composed
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "commercialName": presentFieldValue(composed)
        ])
        var projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        guard case .verifiedAuthorized = projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution else {
            return XCTFail("Byte-identical composed evidence must be accepted")
        }

        root = try readCatalogueFixture()
        root["products"]?[0]["commercialName"] = composed
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "commercialName": presentFieldValue(decomposed)
        ])
        projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .productIdentityMismatch))

        root = try readCatalogueFixture()
        root["products"]?[0]["commercialName"] = decomposed
        try makeFirstDocumentDirectLinked(&root, directOverride: [
            "commercialName": presentFieldValue(composed)
        ])
        projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .productIdentityMismatch))
    }

    func testProductIDsUseUTF8BytesInBothOrders() throws {
        for reversed in [false, true] {
            var root = try readCatalogueFixture()
            let composedID = "mp\u{1f}source.synthetic\u{1f}SP-Fictivă"
            let decomposedID = "mp\u{1f}source.synthetic\u{1f}SP-Fictiva\u{0306}"
            let firstID = reversed ? decomposedID : composedID
            let secondID = reversed ? composedID : decomposedID
            for key in ["activeIngredients", "medicationIngredients", "atcCodes", "manufacturers",
                        "marketingAuthorizationHolders", "regulatoryDocuments"] {
                root[key] = []
            }
            for index in 0..<2 {
                let id = index == 0 ? firstID : secondID
                let isComposed = id.utf8.elementsEqual(composedID.utf8)
                root["products"]?[index]["id"] = id
                root["products"]?[index]["sourceProductId"] = isComposed ? "SP-COMPOSED-CONTROL" : "SP-DECOMPOSED-CONTROL"
                root["products"]?[index]["commercialName"] = isComposed ? "Composed identity control" : "Decomposed identity control"
                root["products"]?[index]["atcCodeIds"] = [String]()
                root["products"]?[index]["manufacturerIds"] = [String]()
                root["products"]?[index]["marketingAuthorizationHolderId"] = ["status": "missing"]
                root["products"]?[index]["regulatoryDocumentIds"] = [String]()
            }
            try CatalogueSnapshotShape.verify(root)
            try CatalogueSnapshotReferences.verify(root)
            let projection = try CatalogueDisplayProjection(validatedSnapshot: root)
            XCTAssertEqual(projection.record(id: composedID)?.name, "Composed identity control")
            XCTAssertEqual(projection.record(id: decomposedID)?.name, "Decomposed identity control")
        }
    }

    func testSharedDocumentOwnerLookupUsesUTF8BytesInBothOrders() throws {
        XCTAssertTrue(canonicalComposedProductID == canonicalDecomposedProductID)
        XCTAssertFalse(canonicalComposedProductID.utf8.elementsEqual(canonicalDecomposedProductID.utf8))
        let expected = try XCTUnwrap(verifiedDirectLinkResolution(
            approvalScope: "explicit-shared-authorization-direct-link"
        ))
        for reversed in [false, true] {
            let root = try makeCanonicalSharedOwnerFixture(reversed: reversed)
            let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
            for (productID, documentID) in [
                (canonicalComposedProductID, canonicalComposedDocumentID),
                (canonicalDecomposedProductID, canonicalDecomposedDocumentID)
            ] {
                let record = try XCTUnwrap(projection.record(id: productID))
                XCTAssertEqual(record.regulatoryDocuments.map(\.id), [documentID])
                XCTAssertEqual(record.regulatoryDocuments.first?.directLinkResolution, expected)
                XCTAssertEqual(projection.directLinkResolution(productID: productID, documentID: documentID, now: directLinkNow),
                               expected)
            }
            XCTAssertEqual(projection.directLinkResolution(productID: canonicalComposedProductID,
                                                           documentID: canonicalDecomposedDocumentID,
                                                           now: directLinkNow),
                           .unavailable(reason: .missingEvidence),
                           "a deliberate open must not borrow the canonically equivalent other owner's document")
            XCTAssertEqual(projection.directLinkResolution(productID: canonicalDecomposedProductID,
                                                           documentID: canonicalComposedDocumentID,
                                                           now: directLinkNow),
                           .unavailable(reason: .missingEvidence),
                           "a deliberate open must not borrow the canonically equivalent other owner's document")

            var mismatch = try makeCanonicalSharedOwnerFixture(reversed: reversed)
            let composedProduct = try XCTUnwrap(mismatch["products"]?.first {
                ($0["id"] as? String)?.utf8.elementsEqual(canonicalComposedProductID.utf8) == true
            })
            let decomposedDocumentIndex = try XCTUnwrap(mismatch["regulatoryDocuments"]?.firstIndex {
                ($0["id"] as? String)?.utf8.elementsEqual(canonicalDecomposedDocumentID.utf8) == true
            })
            var mismatchedDocument = try XCTUnwrap(mismatch["regulatoryDocuments"]?[decomposedDocumentIndex])
            mismatchedDocument["directLink"] = try exactDirectEvidence(product: composedProduct, document: mismatchedDocument)
            mismatch["regulatoryDocuments"]?[decomposedDocumentIndex] = mismatchedDocument
            try CatalogueSnapshotShape.verify(mismatch)
            try CatalogueSnapshotReferences.verify(mismatch)
            let mismatchProjection = try CatalogueDisplayProjection(validatedSnapshot: mismatch, now: directLinkNow)
            XCTAssertEqual(mismatchProjection.record(id: canonicalDecomposedProductID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: .productIdentityMismatch),
                           "evidence for the other owner must fail closed on its actual byte-exact owner")
            XCTAssertEqual(mismatchProjection.record(id: canonicalComposedProductID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: .approvalScopeMismatch),
                           "one cross-owner participant must close the entire shared destination")
        }
    }

    func testExactDuplicateProductIDIsRejectedRatherThanLastWins() throws {
        var root = try readCatalogueFixture()
        var duplicate = try XCTUnwrap(root["products"]?.first)
        duplicate["commercialName"] = "Last-wins duplicate control"
        root["products"]?.append(duplicate)
        XCTAssertThrowsError(try CatalogueDisplayProjection(validatedSnapshot: root)) {
            XCTAssertEqual($0 as? CatalogueSnapshotReferences.Failure, .duplicateIdentity)
        }
    }

    func testSharedDocumentDoesNotIgnoreParticipantWhoseOwnerIsMissing() throws {
        var root = try makeSharedDirectLinkFixture(count: 2)
        var orphan = try XCTUnwrap(root["regulatoryDocuments"]?.first)
        orphan["id"] = "rd\u{1f}source.synthetic\u{1f}RD-SHARED-MISSING-OWNER"
        orphan["sourceRecordKey"] = "RD-SHARED-MISSING-OWNER"
        orphan["productId"] = "mp\u{1f}source.synthetic\u{1f}SP-SHARED-MISSING-OWNER"
        root["regulatoryDocuments"]?.append(orphan)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        for product in root["products", default: []].prefix(2) {
            let productID = try XCTUnwrap(product["id"] as? String)
            XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: .approvalScopeMismatch),
                           "a participant whose owner is absent must close the shared destination")
        }
    }

    func testDirectLinkDocumentIDsUseUTF8BytesInBothOrders() throws {
        for reversed in [false, true] {
            var root = try readCatalogueFixture()
            let composedID = "rd\u{1f}source.synthetic\u{1f}RD-Fictivă"
            let decomposedID = "rd\u{1f}source.synthetic\u{1f}RD-Fictiva\u{0306}"
            let firstID = reversed ? decomposedID : composedID
            let secondID = reversed ? composedID : decomposedID
            try makeFirstDocumentDirectLinked(&root)
            root["regulatoryDocuments"]?[0]["id"] = firstID
            root["regulatoryDocuments"]?[0]["sourceRecordKey"] = firstID
            var firstDirect = try XCTUnwrap(root["regulatoryDocuments"]?[0]["directLink"] as? [String: Any])
            firstDirect["documentId"] = presentFieldValue(firstID)
            firstDirect["documentSourceRecordKey"] = presentFieldValue(firstID)
            root["regulatoryDocuments"]?[0]["directLink"] = firstDirect
            var second = try XCTUnwrap(root["regulatoryDocuments"]?[0])
            second["id"] = secondID
            second["sourceRecordKey"] = secondID
            second.removeValue(forKey: "directLink")
            root["regulatoryDocuments"]?.append(second)
            root["products"]?[0]["regulatoryDocumentIds"] = [firstID, secondID]
            try CatalogueSnapshotShape.verify(root)
            try CatalogueSnapshotReferences.verify(root)
            let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
            let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
            let rows = try XCTUnwrap(projection.record(id: productID)?.regulatoryDocuments)
            guard case .verifiedAuthorized = rows[0].directLinkResolution else {
                return XCTFail("The byte-exact composed/decomposed reference must not be overwritten")
            }
            XCTAssertEqual(rows[1].directLinkResolution, .unavailable(reason: .missingEvidence))
        }
    }

    func testDirectLinkRejectsBlankEvidenceAndBlankProductAuthorization() throws {
        var root = try readCatalogueFixture()
        try makeFirstDocumentDirectLinked(&root)
        var blankDirect = try XCTUnwrap(root["regulatoryDocuments"]?[0]["directLink"] as? [String: Any])
        blankDirect["approvalReference"] = presentFieldValue("  \t  ")
        root["regulatoryDocuments"]?[0]["directLink"] = blankDirect
        XCTAssertThrowsError(try CatalogueSnapshotShape.verify(root))

        root = try readCatalogueFixture()
        root["products"]?[0]["authorizationNumber"] = presentFieldValue("   ")
        try makeFirstDocumentDirectLinked(&root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .missingProductIdentity))
    }

    func testSharedDocumentRejectsSingleMixedAndIncompleteParticipantScopes() throws {
        var root = try makeSharedDirectLinkFixture(count: 6)
        var projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        for product in root["products", default: []].prefix(6) {
            let productID = try XCTUnwrap(product["id"] as? String)
            guard case .verifiedAuthorized = projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution else {
                return XCTFail("All six explicitly evidenced shared authorizations must remain available")
            }
        }

        root = try makeSharedDirectLinkFixture(count: 6)
        for index in 0..<6 {
            var direct = try XCTUnwrap(root["regulatoryDocuments"]?[index]["directLink"] as? [String: Any])
            direct["productScope"] = "single-product"
            direct["approvalScope"] = presentFieldValue("exact-product-direct-link")
            root["regulatoryDocuments"]?[index]["directLink"] = direct
        }
        projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        for product in root["products", default: []].prefix(6) {
            let productID = try XCTUnwrap(product["id"] as? String)
            XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: .approvalScopeMismatch), "single-product participants must not share")
        }

        root = try makeSharedDirectLinkFixture(count: 6)
        var firstDirect = try XCTUnwrap(root["regulatoryDocuments"]?[0]["directLink"] as? [String: Any])
        firstDirect["authorizationNumber"] = presentFieldValue("COPIED-OR-MISSING")
        root["regulatoryDocuments"]?[0]["directLink"] = firstDirect
        projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let firstID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        let secondID = try XCTUnwrap(root["products"]?[1]["id"] as? String)
        XCTAssertEqual(projection.record(id: firstID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .productIdentityMismatch))
        XCTAssertEqual(projection.record(id: secondID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .approvalScopeMismatch), "an incomplete participant taints the shared destination")

        root = try makeSharedDirectLinkFixture(count: 6)
        firstDirect = try XCTUnwrap(root["regulatoryDocuments"]?[0]["directLink"] as? [String: Any])
        firstDirect["authorizationNumber"] = ["status": "missing"]
        root["regulatoryDocuments"]?[0]["directLink"] = firstDirect
        projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        XCTAssertEqual(projection.record(id: firstID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .missingEvidence))
        XCTAssertEqual(projection.record(id: secondID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .approvalScopeMismatch), "a missing-evidence participant taints the shared destination")
    }

    func testSharedDocumentRejectsOwnersMissingActualCIMOrAuthorization() throws {
        for field in ["cim", "authorizationNumber"] {
            var root = try makeSharedDirectLinkFixture(count: 6)
            root["products"]?[0][field] = ["status": "missing"]
            try CatalogueSnapshotShape.verify(root)
            try CatalogueSnapshotReferences.verify(root)
            let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
            let firstID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
            let secondID = try XCTUnwrap(root["products"]?[1]["id"] as? String)
            XCTAssertEqual(projection.record(id: firstID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: .missingProductIdentity), "missing actual \(field) must fail its owner")
            XCTAssertEqual(projection.record(id: secondID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: .approvalScopeMismatch),
                           "an owner missing actual \(field) must taint the shared destination")
        }
    }

    func testSharedDocumentDoesNotSkipUnknownSingleProductParticipant() throws {
        var root = try makeSharedDirectLinkFixture(count: 6)
        for index in 0..<6 {
            var direct = try XCTUnwrap(root["regulatoryDocuments"]?[index]["directLink"] as? [String: Any])
            direct["productScope"] = "single-product"
            direct["approvalScope"] = presentFieldValue("exact-product-direct-link")
            root["regulatoryDocuments"]?[index]["directLink"] = direct
        }
        root["products"]?[1]["authorizationNumber"] = ["status": "missing"]
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let firstID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        let secondID = try XCTUnwrap(root["products"]?[1]["id"] as? String)
        XCTAssertEqual(projection.record(id: secondID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .missingProductIdentity))
        XCTAssertEqual(projection.record(id: firstID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .approvalScopeMismatch),
                       "an unknown participant must not disappear merely because every visible declaration is single-product")
    }

    func testSharedDocumentRejectsWrongParticipantApprovalScope() throws {
        var root = try makeSharedDirectLinkFixture(count: 6)
        var firstDirect = try XCTUnwrap(root["regulatoryDocuments"]?[0]["directLink"] as? [String: Any])
        firstDirect["approvalScope"] = presentFieldValue("exact-product-direct-link")
        root["regulatoryDocuments"]?[0]["directLink"] = firstDirect
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        for product in root["products", default: []].prefix(6) {
            let productID = try XCTUnwrap(product["id"] as? String)
            XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: .approvalScopeMismatch),
                           "one wrong participant approval scope must close the whole shared destination")
        }
    }

    func testSharedDocumentRejectsMissingParticipantApprovalReference() throws {
        var root = try makeSharedDirectLinkFixture(count: 6)
        var firstDirect = try XCTUnwrap(root["regulatoryDocuments"]?[0]["directLink"] as? [String: Any])
        firstDirect["approvalReference"] = ["status": "missing"]
        root["regulatoryDocuments"]?[0]["directLink"] = firstDirect
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        let firstID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
        let secondID = try XCTUnwrap(root["products"]?[1]["id"] as? String)
        XCTAssertEqual(projection.record(id: firstID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .approvalMissing))
        XCTAssertEqual(projection.record(id: secondID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .approvalScopeMismatch),
                       "one missing participant approval reference must close the whole shared destination")
    }

    func testSharedDocumentRejectsExpiredOrStaleParticipantAtUseTime() throws {
        for (key, value, firstReason) in [
            ("approvalExpiresAt", "2026-05-01T00:00:00Z", DocumentLinkUnavailableReason.approvalExpired),
            ("freshnessExpiresAt", "2026-05-15T00:00:00Z", DocumentLinkUnavailableReason.verificationStale)
        ] {
            var root = try makeSharedDirectLinkFixture(count: 6)
            var firstDirect = try XCTUnwrap(root["regulatoryDocuments"]?[0]["directLink"] as? [String: Any])
            firstDirect[key] = presentFieldValue(value)
            root["regulatoryDocuments"]?[0]["directLink"] = firstDirect
            try CatalogueSnapshotShape.verify(root)
            try CatalogueSnapshotReferences.verify(root)
            let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
            let firstID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
            let secondID = try XCTUnwrap(root["products"]?[1]["id"] as? String)
            XCTAssertEqual(projection.record(id: firstID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: firstReason))
            XCTAssertEqual(projection.record(id: secondID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: .approvalScopeMismatch),
                           "one temporally invalid participant must close the whole shared destination")
        }
    }

    func testSharedDocumentReturnsEarliestParticipantApprovalAndFreshnessDeadlines() throws {
        for key in ["approvalExpiresAt", "freshnessExpiresAt"] {
            var root = try makeSharedDirectLinkFixture(count: 6)
            let peerExpiry = "2026-06-01T00:00:10Z"
            let selectedExpiry = "2026-06-01T00:00:30Z"
            for index in 0..<6 {
                var direct = try XCTUnwrap(root["regulatoryDocuments"]?[index]["directLink"] as? [String: Any])
                direct[key] = presentFieldValue(index == 0 ? peerExpiry : index == 1 ? selectedExpiry : "2027-01-01T00:00:00Z")
                root["regulatoryDocuments"]?[index]["directLink"] = direct
            }
            try CatalogueSnapshotShape.verify(root)
            try CatalogueSnapshotReferences.verify(root)
            let selectedID = try XCTUnwrap(root["products"]?[1]["id"] as? String)
            let before = try CatalogueDisplayProjection(
                validatedSnapshot: root,
                now: directLinkDate("2026-06-01T00:00:09Z")
            )
            let resolution = try XCTUnwrap(before.record(id: selectedID)?.regulatoryDocuments.first?.directLinkResolution)
            guard case .verifiedAuthorized(_, let approvalReference, let approvalScope, let approvalExpiresAt, let freshnessExpiresAt) = resolution else {
                return XCTFail("The selected shared product must be authorized before the peer deadline")
            }
            XCTAssertEqual(approvalReference, directLinkApprovalReference)
            XCTAssertEqual(approvalScope, "explicit-shared-authorization-direct-link")
            XCTAssertEqual(key == "approvalExpiresAt" ? approvalExpiresAt : freshnessExpiresAt, directLinkDate(peerExpiry))
            for rawNow in ["2026-06-01T00:00:10Z", "2026-06-01T00:00:11Z"] {
                let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkDate(rawNow))
                XCTAssertEqual(projection.record(id: selectedID)?.regulatoryDocuments.first?.directLinkResolution,
                               .unavailable(reason: .approvalScopeMismatch),
                               "the shared destination must close at the peer deadline boundary")
            }
        }
    }

    func testSharedDocumentIndexesCanonicalURLRegardlessMetadata() throws {
        var root = try makeSharedDirectLinkFixture(count: 2)
        for index in 0..<2 {
            let version = "shared-metadata-v\(index + 1)"
            root["regulatoryDocuments"]?[index]["documentVersion"] = presentFieldValue(version)
            var direct = try XCTUnwrap(root["regulatoryDocuments"]?[index]["directLink"] as? [String: Any])
            direct["documentVersion"] = presentFieldValue(version)
            direct["productScope"] = "single-product"
            direct["approvalScope"] = presentFieldValue("exact-product-direct-link")
            root["regulatoryDocuments"]?[index]["directLink"] = direct
        }
        let projection = try CatalogueDisplayProjection(validatedSnapshot: root, now: directLinkNow)
        for product in root["products", default: []].prefix(2) {
            let productID = try XCTUnwrap(product["id"] as? String)
            XCTAssertEqual(projection.record(id: productID)?.regulatoryDocuments.first?.directLinkResolution,
                           .unavailable(reason: .approvalScopeMismatch))
        }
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
    private let canonicalComposedProductID = "mp\u{1f}source.synthetic\u{1f}SP-CANONICAL-Fictivă"
    private let canonicalDecomposedProductID = "mp\u{1f}source.synthetic\u{1f}SP-CANONICAL-Fictiva\u{0306}"
    private let canonicalComposedDocumentID = "rd\u{1f}source.synthetic\u{1f}RD-CANONICAL-COMPOSED"
    private let canonicalDecomposedDocumentID = "rd\u{1f}source.synthetic\u{1f}RD-CANONICAL-DECOMPOSED"
    private var directLinkNow: Date { directLinkDate("2026-06-01T00:00:00Z") }

    private func verifiedDirectLinkResolution(
        url: String? = nil,
        approvalScope: String = "exact-product-direct-link"
    ) -> CatalogueDocumentDirectLinkResolution? {
        guard let linkURL = URL(string: url ?? directLinkURL) else { return nil }
        return .verifiedAuthorized(
            url: linkURL,
            approvalReference: directLinkApprovalReference,
            approvalScope: approvalScope,
            approvalExpiresAt: directLinkDate("2027-01-01T00:00:00Z"),
            freshnessExpiresAt: directLinkDate("2026-12-01T00:00:00Z")
        )
    }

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
            "documentId": presentFieldValue("rd\u{1f}source.synthetic\u{1f}RD-SP-FICTIVOL"),
            "documentSourceId": presentFieldValue("ds\u{1f}intermed\u{1f}source.synthetic"),
            "documentSourceRecordKey": presentFieldValue("RD-SP-FICTIVOL"),
            "documentSourceVersion": presentFieldValue("synthetic-1"),
            "subdocumentReference": ["status": "missing"],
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

    private func exactDirectEvidence(
        product: [String: Any],
        document: [String: Any],
        productScope: String = "explicit-shared-authorizations"
    ) throws -> [String: Any] {
        var direct = directLinkEvidence()
        direct["productScope"] = productScope
        direct["approvalScope"] = presentFieldValue(
            productScope == "explicit-shared-authorizations" ?
                "explicit-shared-authorization-direct-link" : "exact-product-direct-link"
        )
        direct["documentId"] = presentFieldValue(try XCTUnwrap(document["id"] as? String))
        direct["documentSourceId"] = presentFieldValue(try XCTUnwrap(document["sourceId"] as? String))
        direct["documentSourceRecordKey"] = presentFieldValue(try XCTUnwrap(document["sourceRecordKey"] as? String))
        direct["documentSourceVersion"] = presentFieldValue(try XCTUnwrap(document["sourceVersion"] as? String))
        direct["cim"] = presentFieldValue(try XCTUnwrap((product["cim"] as? [String: Any])?["value"] as? String))
        direct["authorizationNumber"] = presentFieldValue(
            try XCTUnwrap((product["authorizationNumber"] as? [String: Any])?["value"] as? String)
        )
        direct["commercialName"] = presentFieldValue(try XCTUnwrap(product["commercialName"] as? String))
        direct["strength"] = presentFieldValue(try XCTUnwrap((product["strengthText"] as? [String: Any])?["value"] as? String))
        direct["route"] = presentFieldValue(try XCTUnwrap((product["route"] as? [String: Any])?["value"] as? String))
        return direct
    }

    private func makeCanonicalSharedOwnerFixture(reversed: Bool) throws -> [String: [[String: Any]]] {
        var root = try readCatalogueFixture()
        for key in ["activeIngredients", "medicationIngredients", "atcCodes", "manufacturers",
                    "marketingAuthorizationHolders"] {
            root[key] = []
        }
        var products = try XCTUnwrap(root["products"])
        var documents = try XCTUnwrap(root["regulatoryDocuments"])
        let orderedIDs = reversed ?
            [canonicalDecomposedProductID, canonicalComposedProductID] :
            [canonicalComposedProductID, canonicalDecomposedProductID]
        for (index, ownerID) in orderedIDs.enumerated() {
            let isComposed = ownerID.utf8.elementsEqual(canonicalComposedProductID.utf8)
            var product = products[index]
            product["id"] = ownerID
            product["sourceProductId"] = isComposed ? "SP-CANONICAL-COMPOSED" : "SP-CANONICAL-DECOMPOSED"
            product["commercialName"] = isComposed ? "Fictivol canonical composed owner" : "Fictivol canonical decomposed owner"
            product["cim"] = presentFieldValue(isComposed ? "FICT-CIM-CANONICAL-COMPOSED" : "FICT-CIM-CANONICAL-DECOMPOSED")
            product["authorizationNumber"] = presentFieldValue(isComposed ? "AUTH-CANONICAL-COMPOSED" : "AUTH-CANONICAL-DECOMPOSED")
            product["atcCodeIds"] = [String]()
            product["manufacturerIds"] = [String]()
            product["marketingAuthorizationHolderId"] = ["status": "missing"]
            let documentID = isComposed ? canonicalComposedDocumentID : canonicalDecomposedDocumentID
            var document = documents[index]
            document["id"] = documentID
            document["sourceRecordKey"] = isComposed ? "RD-CANONICAL-COMPOSED" : "RD-CANONICAL-DECOMPOSED"
            document["productId"] = ownerID
            document["type"] = "RCP"
            document["url"] = directLinkURL
            document["language"] = presentFieldValue("ro")
            document["documentVersion"] = presentFieldValue(directLinkDocumentVersion)
            product["regulatoryDocumentIds"] = [documentID]
            document["directLink"] = try exactDirectEvidence(product: product, document: document)
            products[index] = product
            documents[index] = document
        }
        root["products"] = products
        root["regulatoryDocuments"] = documents
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        return root
    }

    private func makeSharedDirectLinkFixture(count: Int) throws -> [String: [[String: Any]]] {
        var root = try readCatalogueFixture()
        var products = try XCTUnwrap(root["products"])
        var documents = try XCTUnwrap(root["regulatoryDocuments"])
        let productTemplate = products[0]
        let documentTemplate = documents[0]
        for index in 0..<count {
            let suffix = String(format: "%02d", index + 1)
            var product = index < products.count ? products[index] : productTemplate
            if index >= products.count {
                product["id"] = "mp\u{1f}source.synthetic\u{1f}SP-SHARED-\(suffix)"
                product["sourceProductId"] = "SP-SHARED-\(suffix)"
            }
            product["commercialName"] = "Fictivol Shared \(suffix)"
            product["cim"] = presentFieldValue("FICT-CIM-SHARED-\(suffix)")
            product["authorizationNumber"] = presentFieldValue("AUTH-SHARED-\(suffix)")
            let documentID = index < documents.count ?
                try XCTUnwrap(documents[index]["id"] as? String) :
                "rd\u{1f}source.synthetic\u{1f}RD-SHARED-\(suffix)"
            var document = index < documents.count ? documents[index] : documentTemplate
            document["id"] = documentID
            document["sourceRecordKey"] = "RD-SHARED-\(suffix)"
            document["productId"] = try XCTUnwrap(product["id"] as? String)
            document["type"] = "RCP"
            document["url"] = directLinkURL
            document["language"] = presentFieldValue("ro")
            document["documentVersion"] = presentFieldValue(directLinkDocumentVersion)
            product["regulatoryDocumentIds"] = [documentID]
            document["directLink"] = try exactDirectEvidence(product: product, document: document)
            if index < products.count { products[index] = product } else { products.append(product) }
            if index < documents.count { documents[index] = document } else { documents.append(document) }
        }
        root["products"] = products
        root["regulatoryDocuments"] = documents
        try CatalogueSnapshotShape.verify(root)
        try CatalogueSnapshotReferences.verify(root)
        return root
    }

    private func readCatalogueFixture() throws -> [String: [[String: Any]]] {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "synthetic-catalogue", withExtension: "fixture",
                                                 subdirectory: "Fixtures"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: [[String: Any]]])
    }
}
