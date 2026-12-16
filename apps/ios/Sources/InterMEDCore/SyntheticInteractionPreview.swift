import Foundation

#if DEBUG
/// Closed set of fictional sample inputs. No network, mapping by display
/// name, real drug inputs or clinical interaction provider is possible.
public enum SyntheticInteractionPreview {
    public enum Ingredient: String, CaseIterable, Sendable {
        case fictivolinum = "Fictivolinum"
        case fictovolol = "Fictovolol"
        case placebexium = "Placebexium"
        case synthetinum = "Synthetinum"
    }

    public enum Product: String, CaseIterable, Sendable {
        case fictivol = "Fictivol"
        case placebex = "Placebex"
        case duplicateExample = "Fictivol alternativ (exemplu fictiv)"
        case unresolvedExample = "Mapare neconfirmată (exemplu fictiv)"

        var ingredients: Set<Ingredient> {
            switch self {
            case .fictivol, .duplicateExample: [.fictivolinum]
            case .placebex: [.placebexium, .synthetinum, .fictovolol]
            case .unresolvedExample: []
            }
        }
    }

    public struct Pair: Identifiable, Hashable, Sendable {
        public let first: Ingredient
        public let second: Ingredient
        public var id: String { first.rawValue + "+" + second.rawValue }

        init(_ a: Ingredient, _ b: Ingredient) {
            (first, second) = a.rawValue < b.rawValue ? (a, b) : (b, a)
        }
    }

    public struct Evidence: Equatable, Sendable {
        public let source: String
        public let version: String
        public let title: String
        public let reportedBand: String
        public let summary: String
    }

    public enum Coverage: Equatable, Sendable {
        case reported(Evidence)
        case coveredNoRecord
        case notEvaluated
    }

    public struct SourceAssessment: Identifiable, Equatable, Sendable {
        public let source: String
        public let version: String
        public let coverage: Coverage
        public var id: String { source + "/" + version }
    }

    public enum ComparisonScenario: Hashable, Sendable { case coveredNoRecord, differingBand }

    public enum SourceDifference: Equatable, Sendable {
        case none, reportedVersusNoRecord, differingReportedBands
    }

    public struct PairResult: Identifiable, Equatable, Sendable {
        public let pair: Pair
        public let sources: [SourceAssessment]
        public var id: String { pair.id }
        // Kept accessible for the default parity fixture (browser uses one source).
        public var coverage: Coverage { sources.first?.coverage ?? .notEvaluated }
        public var sourceDifference: SourceDifference {
            let bands = Set(sources.compactMap { assessment -> String? in
                if case .reported(let report) = assessment.coverage { return report.reportedBand }
                return nil
            })
            if bands.count > 1 { return .differingReportedBands }
            if !bands.isEmpty && sources.contains(where: { $0.coverage == .coveredNoRecord }) {
                return .reportedVersusNoRecord
            }
            return .none
        }
        public var hasDifferentReports: Bool { sourceDifference != .none }
    }

    public struct Result: Equatable, Sendable {
        public let rows: [PairResult]
        public let unmapped: [Product]
        public let duplicateIngredients: [Ingredient]
        public var coverageComplete: Bool {
            !rows.isEmpty && unmapped.isEmpty &&
                rows.allSatisfy { !$0.sources.isEmpty && $0.sources.allSatisfy { $0.coverage != .notEvaluated } }
        }
    }

    public static let source = "source.synthetic.ddi"
    public static let fixtureVersion = "Synthetic DDI Fixture v1.0"
    public static let comparisonSource = "source.synthetic.ddi.comparison"
    public static let comparisonVersion = "Synthetic comparison fixture v1.0"
    private static let comparisonCovered: Set<Ingredient> = [.fictivolinum, .placebexium]
    private static let covered: Set<Ingredient> = [.fictivolinum, .placebexium, .synthetinum]

    public static func replacing(_ previous: Product, with next: Product, in products: Set<Product>) -> Set<Product> {
        guard products.contains(previous), !products.contains(next) else { return products }
        var result = products
        result.remove(previous)
        result.insert(next)
        return result
    }

    public static func evaluate(_ products: Set<Product>, includeComparison: Bool = false, comparison: ComparisonScenario = .coveredNoRecord) -> Result {
        var perIngredient: [Ingredient: Set<Product>] = [:]
        let unmapped = products.filter { $0.ingredients.isEmpty }.sorted { $0.rawValue < $1.rawValue }
        for product in products {
            for ingredient in product.ingredients { perIngredient[ingredient, default: []].insert(product) }
        }
        let ingredients = perIngredient.keys.sorted { $0.rawValue < $1.rawValue }
        let duplicate = ingredients.filter { (perIngredient[$0]?.count ?? 0) > 1 }
        var rows: [PairResult] = []
        for (index, first) in ingredients.enumerated() {
            for second in ingredients.dropFirst(index + 1) {
                let pair = Pair(first, second)
                let coverage: Coverage
                if !covered.contains(pair.first) || !covered.contains(pair.second) {
                    coverage = .notEvaluated
                } else if pair == Pair(.fictivolinum, .placebexium) {
                    coverage = .reported(.init(source: source, version: fixtureVersion,
                                               title: "Synthetic fixture 001", reportedBand: "Fixture band A",
                                               summary: "Fictional record for interface verification only."))
                } else {
                    coverage = .coveredNoRecord
                }
                var assessments = [SourceAssessment(source: source, version: fixtureVersion, coverage: coverage)]
                if includeComparison {
                    let isCovered = comparisonCovered.contains(pair.first) && comparisonCovered.contains(pair.second)
                    let dissent = comparison == .differingBand
                    let otherSource = dissent ? "source.synthetic-disagreement" : comparisonSource
                    let otherVersion = dissent ? "synthetic-disagreement-v1" : comparisonVersion
                    let otherCoverage: Coverage
                    if !isCovered {
                        otherCoverage = .notEvaluated
                    } else if dissent && pair == Pair(.fictivolinum, .placebexium) {
                        otherCoverage = .reported(.init(source: otherSource, version: otherVersion,
                                                        title: "Synthetic disagreement fixture",
                                                        reportedBand: "source-band-crimson",
                                                        summary: "Fictional comparison for interface verification only."))
                    } else {
                        otherCoverage = .coveredNoRecord
                    }
                    assessments.append(.init(source: otherSource, version: otherVersion, coverage: otherCoverage))
                }
                rows.append(.init(pair: pair, sources: assessments))
            }
        }
        return .init(rows: rows, unmapped: unmapped, duplicateIngredients: duplicate)
    }
}
#endif
