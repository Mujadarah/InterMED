import Foundation
import XCTest
@testable import InterMEDCore

@MainActor
final class CatalogueSearchScaleTests: XCTestCase {
    func testSearchKeepsByteDistinctSourceKeysWhileFoldingRomanianNames() throws {
        let composed = "fictional-\u{0219}"
        let decomposed = "fictional-s\u{0326}"
        let a = CatalogueSearchRecord(productID: composed, commercialName: "Șirexină")
        let b = CatalogueSearchRecord(productID: decomposed, commercialName: "Sirexina")
        let result = try CatalogueSearchIndex([a, b]).search("ȘIREXINA")
        XCTAssertEqual(result.total, 2)
        XCTAssertEqual(Set(result.matches.map(\.identity)).count, 2)
        var preferences = LocalPreferences()
        preferences.setFavorite(productID: composed, commercialName: "Șirexină", saved: true)
        preferences.setFavorite(productID: decomposed, commercialName: "Sirexina", saved: true)
        XCTAssertEqual(Set(preferences.favorites.map(\.id)).count, 2)
        XCTAssertEqual(result.matches.map { Data($0.productID.utf8) }, [Data(decomposed.utf8), Data(composed.utf8)])
        XCTAssertEqual(result.matches.map(\.rank), [.exact, .exact])
        XCTAssertThrowsError(try CatalogueSearchIndex([a, a])) {
            XCTAssertEqual($0 as? CatalogueSearchError, .duplicateIdentity)
        }
    }

    func testTwinVisibleRowsUseSourceThenExactReferencesWithoutChangingOrder() {
        let twins = ["Fictivolină", "20 mg", "Comprimate", "CIM 9"]
        let refs = CatalogueRowReferences.labels([
            .init(productID: "mp\u{1f}source-a\u{1f}ș", visibleText: twins, sourceReference: "XF-1"),
            .init(productID: "mp\u{1f}source-a\u{1f}s\u{0326}", visibleText: twins, sourceReference: "XF-1"),
            .init(productID: "mp\u{1f}source-b\u{1f}XF-2", visibleText: twins, sourceReference: "XF-2"),
            .init(productID: "mp\u{1f}source-b\u{1f}XF-3", visibleText: twins + ["2 comprimate"], sourceReference: "XF-3")
        ])
        XCTAssertEqual(refs.map(\.source), ["XF-1", "XF-1", "XF-2", nil])
        XCTAssertNotNil(refs[0].exact)
        XCTAssertNotNil(refs[1].exact)
        XCTAssertNotEqual(refs[0].exact, refs[1].exact)
        XCTAssertNil(refs[2].exact)
        XCTAssertNil(refs[3].exact)
        XCTAssertFalse(refs[0].exact?.contains("\u{1f}") ?? true)
    }

    func testRepresentativeSyntheticCataloguePreservesCountAndBoundedOrdering() throws {
        let count = 32_873
        let records = (0..<count).map { index in
            CatalogueSearchRecord(productID: String(format: "synthetic-%05d", index),
                                  commercialName: String(format: "Fictiv %05d", index),
                                  searchText: ["Șirexină"], searchCodes: ["FICT-\(index)"])
        }
        let index = try CatalogueSearchIndex(records.reversed())
        let result = index.search("șirexină")
        XCTAssertEqual(result.total, count)
        XCTAssertEqual(result.matches.count, 50)
        XCTAssertEqual(result.matches.first?.productID, "synthetic-00000")
        XCTAssertEqual(result.matches.last?.productID, "synthetic-00049")
        XCTAssertTrue(result.truncated)
    }

    func testAlreadyCancelledBackgroundTaskDoesNotScanCatalogue() async throws {
        let index = try CatalogueSearchIndex((0..<2_000).map {
            .init(productID: "fict-\($0)", commercialName: "Fictiv \($0)")
        })
        let task = Task.detached {
            // Ensure the task reached search in its cancelled state.
            try? await Task.sleep(for: .seconds(30))
            return index.search("fictiv")
        }
        task.cancel()
        let result = await task.value
        XCTAssertTrue(result.matches.isEmpty)
        XCTAssertEqual(result.total, 0)
    }
}
