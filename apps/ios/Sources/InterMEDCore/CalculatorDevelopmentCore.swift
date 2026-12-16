import Foundation

#if DEBUG

/// Swift parity work for the pinned web calculators. This internal module
/// has no release UI, does not persist inputs, and grants no clinical approval.
public enum CalculatorDevelopmentCore {
    public enum NumberEntry: Equatable, Sendable {
        case missing, invalid, ambiguousComma, mixedSeparators, value(Double)
    }

    public static func parseNumberEntry(_ raw: String) -> NumberEntry {
        let token = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !token.isEmpty else { return .missing }
        if token.contains(",") {
            if token.contains(".") { return .mixedSeparators }
            if token.range(of: #"^[+-]?[0-9]{1,3},[0-9]{3}$"#, options: .regularExpression) != nil {
                return .ambiguousComma
            }
            guard token.range(of: #"^[0-9]+,[0-9]+$"#, options: .regularExpression) != nil else { return .invalid }
        }
        guard let value = Double(token.replacingOccurrences(of: ",", with: ".")), value.isFinite else { return .invalid }
        return .value(value)
    }

    public enum Formula: String, CaseIterable, Sendable {
        case bmi
        case bsa = "bsa-mosteller"
        case egfr = "egfr-ckd-epi-2021-cr"
        case clearance = "crcl-cockcroft-gault"

        public var version: String {
            switch self {
            case .bmi: "formula=1.0.0|population=2.1.0|classification=2.0.0|presentation=2.0.1|confirmation=1.0.1"
            case .bsa: "formula=1.0.0|population=2.1.0|presentation=2.0.1|confirmation=1.0.1"
            case .egfr: "formula=1.0.0|population=1.0.0|presentation=1.1.0"
            case .clearance: "formula=1.1.0|population=1.0.0|presentation=1.1.0"
            }
        }

        fileprivate var inputIDs: Set<String> {
            switch self {
            case .bmi, .bsa: ["age", "weight", "height"]
            case .egfr: ["age", "creatinine", "sex"]
            case .clearance: ["age", "weight", "weightConvention", "creatinine", "sex"]
            }
        }

        fileprivate var presentation: (precision: Int, unit: String) {
            switch self {
            case .bmi: (1, "kg/m²")
            case .bsa: (2, "m²")
            case .egfr: (0, "mL/min/1.73 m²")
            case .clearance: (0, "mL/min")
            }
        }
    }

    public enum Input: Equatable, Sendable {
        case quantity(Double, String)
        case category(String)
    }

    public enum Confirmation: String, CaseIterable, Sendable {
        case weight = "weight-unusual"
        case height = "height-unusual"
        case age = "age-over-110"
        case impliedBMI = "implied-bmi-outside-range"
    }

    public enum Validation: Error, Equatable, Sendable {
        case missing(String), invalid(String), unit(String), unexpected, unavailable
    }

    public enum Result: Equatable, Sendable {
        case outOfPopulation
        case confirmationRequired([Confirmation])
        case value(Output)
    }

    public struct Output: Equatable, Sendable {
        public let version: String
        public let unrounded: Double
        public let display: Double
        public let unit: String
        public let precision: Int
        public let classification: String?
        public let displayWouldCrossClassification: Bool
    }

    public static func calculate(_ formula: Formula, version: String, inputs: [String: Input],
                          confirmations: Set<Confirmation> = []) throws -> Result {
        guard formula.version == version else { throw Validation.unavailable }
        guard Set(inputs.keys).isSubset(of: formula.inputIDs) else { throw Validation.unexpected }
        let adultSizeFormula = formula == .bmi || formula == .bsa
        guard adultSizeFormula || confirmations.isEmpty else { throw Validation.unexpected }
        let age = try number(inputs, "age", rules: ["years": (0...130, 1)], target: 0...130)
        let weight = formula.inputIDs.contains("weight") ? try weightInKg(inputs) : nil
        let height = adultSizeFormula ? try heightInSelectedUnit(inputs, meters: formula == .bmi) : nil
        let creatinine = formula.inputIDs.contains("creatinine")
            ? try number(inputs, "creatinine",
                         rules: ["mg/dL": (0.1...20, 1), "µmol/L": (8.84...1768, 1 / 88.4)], target: 0.1...20)
            : nil
        let female = formula.inputIDs.contains("sex") ? try choice(inputs, "sex", choices: ["female", "male"]) == "female" : nil
        if formula == .clearance {
            _ = try choice(inputs, "weightConvention", choices: ["actual", "ideal", "adjusted"])
        }
        guard age >= 18 else { return .outOfPopulation }

        let raw: Double
        switch formula {
        case .bmi, .bsa:
            guard let weight, let height else { throw Validation.unavailable }
            let heightM = formula == .bmi ? height : height * 0.01
            let bmi = weight / (heightM * heightM)
            let lower = formula == .bmi ? 130 * 0.01 : 130.0
            let upper = formula == .bmi ? 220 * 0.01 : 220.0
            let triggered: [Confirmation] = [
                !(30...250).contains(weight) ? .weight : nil,
                !(lower...upper).contains(height) ? .height : nil,
                age > 110 ? .age : nil,
                !(12...70).contains(bmi) ? .impliedBMI : nil
            ].compactMap { $0 }
            if triggered.contains(where: { !confirmations.contains($0) }) {
                // Preserve web's distinction between required confirmations and a result.
                return .confirmationRequired(triggered)
            }
            raw = formula == .bmi ? bmi : sqrt((height * weight) / 3600)
        case .egfr:
            guard let creatinine, let female else { throw Validation.unavailable }
            let ratio = creatinine / (female ? 0.7 : 0.9)
            raw = 142 * pow(min(ratio, 1), female ? -0.241 : -0.302) *
                pow(max(ratio, 1), -1.2) * pow(0.9938, age) * (female ? 1.012 : 1)
        case .clearance:
            guard let creatinine, let female, let weight else { throw Validation.unavailable }
            let base = ((140 - age) * weight) / (72 * creatinine)
            raw = female ? base * 0.85 : base
        }
        let presentation = formula.presentation
        guard raw.isFinite, let display = round(raw, precision: presentation.precision) else { throw Validation.unavailable }
        let classification = formula == .bmi ? classifyBMI(raw) : nil
        return .value(.init(version: version, unrounded: raw, display: display, unit: presentation.unit,
                           precision: presentation.precision, classification: classification,
                           displayWouldCrossClassification: classification != nil && classification != classifyBMI(display)))
    }

    private typealias Conversion = (bounds: ClosedRange<Double>, scale: Double)

    private static func number(_ inputs: [String: Input], _ id: String,
                               rules: [String: Conversion], target: ClosedRange<Double>) throws -> Double {
        guard let input = inputs[id] else { throw Validation.missing(id) }
        guard case .quantity(let value, let unit) = input, value.isFinite else { throw Validation.invalid(id) }
        guard let rule = rules[unit] else { throw Validation.unit(id) }
        let converted = value * rule.scale
        guard rule.bounds.contains(value), target.contains(converted) else { throw Validation.invalid(id) }
        return converted
    }

    private static func choice(_ inputs: [String: Input], _ id: String, choices: Set<String>) throws -> String {
        guard let input = inputs[id] else { throw Validation.missing(id) }
        guard case .category(let value) = input, choices.contains(value) else { throw Validation.invalid(id) }
        return value
    }

    private static func weightInKg(_ inputs: [String: Input]) throws -> Double {
        let pounds = 2.2046226218487757
        return try number(inputs, "weight", rules: ["kg": (1...500, 1), "lb": (pounds...(500 * pounds), 0.45359237)],
                          target: 1...500)
    }

    private static func heightInSelectedUnit(_ inputs: [String: Input], meters: Bool) throws -> Double {
        try number(inputs, "height", rules: [
            "cm": (50...272, meters ? 0.01 : 1),
            "m": (0.5...2.72, meters ? 1 : 100),
            "in": ((50 / 2.54)...(272 / 2.54), meters ? 2.54 / 100 : 2.54)
        ], target: meters ? 0.5...2.72 : 50...272)
    }

    private static func classifyBMI(_ value: Double) -> String {
        let name: String
        switch value {
        case ..<18.5: name = "underweight"
        case ..<25: name = "normal"
        case ..<30: name = "pre-obese"
        case ..<35: name = "obese-class-i"
        case ..<40: name = "obese-class-ii"
        default: name = "obese-class-iii"
        }
        return "who-international-adult-" + name
    }

    private static func round(_ value: Double, precision: Int) -> Double? {
        guard var decimal = Decimal(string: String(value), locale: Locale(identifier: "en_US_POSIX")) else { return nil }
        var result = Decimal()
        NSDecimalRound(&result, &decimal, precision, .plain)
        // Parse the rounded decimal text as the web implementation does.
        // NSDecimalNumber.doubleValue can land one ULP below that decimal.
        guard let displayed = Double(NSDecimalNumber(decimal: result).stringValue), displayed.isFinite else { return nil }
        return displayed
    }
}
#endif
