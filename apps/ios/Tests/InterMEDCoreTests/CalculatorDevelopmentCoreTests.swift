#if DEBUG
import Foundation
import XCTest
@testable import InterMEDCore

final class CalculatorDevelopmentCoreTests: XCTestCase {
    private struct Vector: Decodable {
        let formulaId: String
        let formulaVersion: String
        let inputs: [String: Value]
        let confirmedChecks: [String]?
        let status: String
        let displayValue: Double?
        let unroundedValue: Double?
        let classification: String?
        let classificationCross: Bool
        let unit: String?
        let precision: Int?
        let checks: [String]?
    }

    private struct Value: Decodable {
        let category: String?
        let value: Double?
        let unit: String?
    }

    func testMatchesPinnedDevelopmentVectors() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "calculator-development-vectors",
                                                 withExtension: "fixture", subdirectory: "Fixtures"))
        let vectors = try JSONDecoder().decode([Vector].self, from: Data(contentsOf: url))
        XCTAssertEqual(vectors.count, 21)
        for (index, vector) in vectors.enumerated() {
            let formula = try XCTUnwrap(CalculatorDevelopmentCore.Formula(rawValue: vector.formulaId))
            let inputs: [String: CalculatorDevelopmentCore.Input] = try vector.inputs.mapValues { input in
                if let category = input.category { return .category(category) }
                return .quantity(try XCTUnwrap(input.value), try XCTUnwrap(input.unit))
            }
            let confirmations = Set(try (vector.confirmedChecks ?? []).map {
                try XCTUnwrap(CalculatorDevelopmentCore.Confirmation(rawValue: $0))
            })

            let result: CalculatorDevelopmentCore.Result
            do {
                result = try CalculatorDevelopmentCore.calculate(formula, version: vector.formulaVersion,
                                                                 inputs: inputs, confirmations: confirmations)
            } catch let error as CalculatorDevelopmentCore.Validation {
                let status: String
                switch error {
                case .unit: status = "unit-error"
                case .unavailable: status = "unavailable"
                default: status = "invalid-input"
                }
                XCTAssertEqual(status, vector.status, "Vector \(index)")
                continue
            }
            switch result {
            case .outOfPopulation:
                XCTAssertEqual(vector.status, "out-of-population", "Vector \(index)")
            case .confirmationRequired(let checks):
                XCTAssertEqual(vector.status, "confirmation-required", "Vector \(index)")
                XCTAssertEqual(checks.map(\.rawValue), vector.checks, "Vector \(index)")
            case .value(let output):
                XCTAssertEqual(vector.status, "ok", "Vector \(index)")
                XCTAssertEqual(output.version, vector.formulaVersion, "Vector \(index)")
                XCTAssertEqual(output.display, vector.displayValue, "Vector \(index)")
                XCTAssertEqual(output.unrounded, try XCTUnwrap(vector.unroundedValue), accuracy: 1e-10, "Vector \(index)")
                XCTAssertEqual(output.classification, vector.classification, "Vector \(index)")
                XCTAssertEqual(output.displayWouldCrossClassification, vector.classificationCross, "Vector \(index)")
                XCTAssertEqual(output.unit, vector.unit, "Vector \(index)")
                XCTAssertEqual(output.precision, vector.precision, "Vector \(index)")
            }
        }
    }

    func testUnpinnedVersionNeverProducesAResult() throws {
        XCTAssertThrowsError(try CalculatorDevelopmentCore.calculate(.bmi, version: "older-build", inputs: [:])) {
            XCTAssertEqual($0 as? CalculatorDevelopmentCore.Validation, .unavailable)
        }
    }
    func testDecimalEntrySeparatesMissingAmbiguousMixedAndValidValues() {
        let parse = CalculatorDevelopmentCore.parseNumberEntry
        XCTAssertEqual(parse("  "), .missing)
        XCTAssertEqual(parse(" +1,234 "), .ambiguousComma)
        XCTAssertEqual(parse("1,234.5"), .mixedSeparators)
        XCTAssertEqual(parse(" 1,25 "), .value(1.25))
        XCTAssertEqual(parse("1.234"), .value(1.234))
        XCTAssertEqual(parse("-1,25"), .invalid)
        XCTAssertEqual(parse("1,2,3"), .invalid)
        XCTAssertEqual(parse("1e999"), .invalid)
        XCTAssertEqual(parse("NaN"), .invalid)
    }

}
#endif
