#if DEBUG
import XCTest
@testable import InterMEDCore

final class SyntheticInteractionPreviewTests: XCTestCase {
    private typealias Preview = SyntheticInteractionPreview

    func testWebFixtureReportsOnePairWithoutTreatingUncoveredAsNoRecord() throws {
        let result = Preview.evaluate([.fictivol, .placebex])
        XCTAssertEqual(result.rows.count, 6)
        XCTAssertEqual(result.rows.filter { $0.coverage == .notEvaluated }.count, 3)
        XCTAssertEqual(result.rows.filter { $0.coverage == .coveredNoRecord }.count, 2)
        XCTAssertFalse(result.coverageComplete)
        let evidence = try XCTUnwrap(result.rows.compactMap { row -> Preview.Evidence? in
            if case .reported(let evidence) = row.coverage { return evidence }
            return nil
        }.first)
        XCTAssertEqual(evidence.source, "source.synthetic.ddi")
        XCTAssertEqual(evidence.version, "Synthetic DDI Fixture v1.0")
        XCTAssertEqual(evidence.title, "Synthetic fixture 001")
        XCTAssertEqual(evidence.reportedBand, "Fixture band A")
    }

    func testUnmappedAndDuplicateSelectionDoNotHideExistingEvidenceOrEvaluateSelfPairs() {
        let result = Preview.evaluate([.fictivol, .placebex, .duplicateExample, .unresolvedExample])
        XCTAssertEqual(result.rows.count, 6)
        XCTAssertEqual(result.unmapped, [.unresolvedExample])
        XCTAssertEqual(result.duplicateIngredients, [.fictivolinum])
        XCTAssertTrue(result.rows.allSatisfy { $0.pair.first != $0.pair.second })
        XCTAssertFalse(result.coverageComplete)
    }

    func testZeroPairsIsNotAnInteractionSafetyResult() {
        let result = Preview.evaluate([.fictivol, .duplicateExample])
        XCTAssertTrue(result.rows.isEmpty)
        XCTAssertFalse(result.coverageComplete)
        XCTAssertEqual(result.duplicateIngredients, [.fictivolinum])
        XCTAssertFalse(Preview.evaluate([]).coverageComplete)
    }
}
#endif
