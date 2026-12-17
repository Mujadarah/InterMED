#if DEBUG
import XCTest
@testable import InterMEDCore

final class SyntheticInteractionPreviewTests: XCTestCase {
    private typealias Preview = SyntheticInteractionPreview

    func testSyntheticFixtureReportsOnePairWithoutTreatingUncoveredAsNoRecord() throws {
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

    func testComparisonShowsReportedVersusCoveredNoRecordWithoutBlending() throws {
        let single = Preview.evaluate([.fictivol, .placebex])
        XCTAssertTrue(single.rows.allSatisfy { $0.sources.count == 1 && !$0.hasDifferentReports })

        let compared = Preview.evaluate([.fictivol, .placebex], includeComparison: true)
        XCTAssertTrue(compared.rows.allSatisfy { $0.sources.count == 2 })
        let differing = compared.rows.filter(\.hasDifferentReports)
        XCTAssertEqual(differing.count, 1)
        let row = try XCTUnwrap(differing.first)
        XCTAssertEqual(row.pair, .init(.fictivolinum, .placebexium))
        guard case .reported(let evidence) = row.sources[0].coverage else {
            return XCTFail("First source evidence was hidden")
        }
        XCTAssertEqual(evidence.reportedBand, "Fixture band A")
        XCTAssertEqual(row.sources[1].coverage, .coveredNoRecord)
        XCTAssertFalse(compared.coverageComplete)

        let unexamined = try XCTUnwrap(compared.rows.first { $0.pair == .init(.fictivolinum, .synthetinum) })
        XCTAssertEqual(unexamined.sources[1].coverage, .notEvaluated)
        XCTAssertFalse(unexamined.hasDifferentReports)
    }

    func testReportedBandDisagreementRetainsBothSourcesAndDoesNotMeanNoRecord() throws {
        let compared = Preview.evaluate([.fictivol, .placebex], includeComparison: true, comparison: .differingBand)
        let pair = try XCTUnwrap(compared.rows.first { $0.pair == .init(.fictivolinum, .placebexium) })
        XCTAssertEqual(pair.sourceDifference, .differingReportedBands)
        let evidence = pair.sources.compactMap { assessment -> Preview.Evidence? in
            if case .reported(let report) = assessment.coverage { return report }
            return nil
        }
        XCTAssertEqual(evidence.map(\.reportedBand), ["Fixture band A", "source-band-crimson"])
        XCTAssertEqual(evidence.map(\.source), [Preview.source, "source.synthetic-disagreement"])
        XCTAssertEqual(evidence.map(\.version), [Preview.fixtureVersion, "synthetic-disagreement-v1"])
        let unevaluated = try XCTUnwrap(compared.rows.first { $0.pair == .init(.fictivolinum, .synthetinum) })
        XCTAssertEqual(unevaluated.sources[1].coverage, .notEvaluated)
        XCTAssertEqual(unevaluated.sourceDifference, .none)
    }

    func testReplacingASelectedFixtureRecomputesPairsWithoutKeepingOldEvidence() {
        let selection: Set<Preview.Product> = [.fictivol, .placebex]
        let previous = Preview.evaluate(selection)
        XCTAssertTrue(previous.rows.contains { if case .reported = $0.coverage { return true }; return false })
        let replaced = Preview.replacing(.placebex, with: .unresolvedExample, in: selection)
        XCTAssertEqual(replaced, [.fictivol, .unresolvedExample])
        let updated = Preview.evaluate(replaced)
        XCTAssertTrue(updated.rows.isEmpty)
        XCTAssertEqual(updated.unmapped, [.unresolvedExample])
        XCTAssertEqual(Preview.replacing(.placebex, with: .fictivol, in: selection), selection)
        XCTAssertEqual(Preview.replacing(.duplicateExample, with: .unresolvedExample, in: selection), selection)
    }

}
#endif
