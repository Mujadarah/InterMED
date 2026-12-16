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

    public struct PairResult: Identifiable, Equatable, Sendable {
        public let pair: Pair
        public let coverage: Coverage
        public var id: String { pair.id }
    }

    public struct Result: Equatable, Sendable {
        public let rows: [PairResult]
        public let unmapped: [Product]
        public let duplicateIngredients: [Ingredient]
        public var coverageComplete: Bool {
            !rows.isEmpty && unmapped.isEmpty && rows.allSatisfy { $0.coverage != .notEvaluated }
        }
    }

    public static let source = "source.synthetic.ddi"
    public static let fixtureVersion = "Synthetic DDI Fixture v1.0"
    private static let covered: Set<Ingredient> = [.fictivolinum, .placebexium, .synthetinum]

    public static func evaluate(_ products: Set<Product>) -> Result {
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
                rows.append(.init(pair: pair, coverage: coverage))
            }
        }
        return .init(rows: rows, unmapped: unmapped, duplicateIngredients: duplicate)
    }
}
#endif
