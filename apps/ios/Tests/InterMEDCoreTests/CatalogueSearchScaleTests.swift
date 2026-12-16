import Foundation
import XCTest
@testable import InterMEDCore

@MainActor
final class CatalogueSearchScaleTests: XCTestCase {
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
