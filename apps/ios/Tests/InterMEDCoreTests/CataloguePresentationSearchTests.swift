import Foundation
import XCTest
@testable import InterMEDCore

final class CataloguePresentationSearchTests: XCTestCase {
    func testCompletePresentationQueryMatchesStrengthAndFormOnTheSameRecord() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "target", strength: "500 mg", form: "comprimate filmate"),
            presentation(id: "wrong-strength", strength: "250 mg", form: "comprimate filmate"),
            presentation(id: "concentration", strength: "500 mg/ml", form: "comprimate filmate"),
            presentation(id: "capsule", strength: "500 mg", form: "capsule"),
            presentation(id: "other-dci", ingredient: "Altfelină", strength: "500 mg", form: "comprimate filmate"),
            presentation(id: "missing-strength", strength: nil, form: "comprimate filmate")
        ])

        for query in [
            "Amoxicilină 500 mg comprimate",
            "amoxicilina 500mg comprimate",
            "comprimate amoxicilina 500 mg",
            "AMOXICILINĂ  500   mg   comprimate",
            "amoxicil 500 mg comprimate"
        ] {
            XCTAssertEqual(index.search(query).matches.map(\.productID), ["target"], query)
            XCTAssertEqual(index.search(query).total, 1, query)
        }
    }

    func testExactStrengthNumberUnitAndDenominatorBasisAreNotConflated() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "five", strength: "5 mg", form: "comprimate"),
            presentation(id: "decimal-comma", strength: "2,5 mg", form: "comprimate"),
            presentation(id: "decimal-dot", strength: "2.5 mg", form: "comprimate"),
            presentation(id: "five-hundred", strength: "500 mg", form: "comprimate"),
            presentation(id: "per-ml", strength: "500 mg/ml", form: "soluție"),
            presentation(id: "per-five-ml", strength: "250 mg/5 ml", form: "suspensie")
        ])

        XCTAssertEqual(index.search("amoxicilina 5 mg").matches.map(\.productID), ["five"])
        XCTAssertEqual(index.search("amoxicilina 2,5 mg").matches.map(\.productID), ["decimal-comma"])
        XCTAssertEqual(index.search("amoxicilina 2.5 mg").matches.map(\.productID), ["decimal-dot"])
        XCTAssertEqual(index.search("amoxicilina 500 mg").matches.map(\.productID), ["five-hundred"])
        XCTAssertEqual(index.search("amoxicilina 500mg/ml").matches.map(\.productID), ["per-ml"])
        XCTAssertEqual(index.search("amoxicilina 250mg/5ml").matches.map(\.productID), ["per-five-ml"])
        XCTAssertEqual(index.search("amoxicilina 250 mg / 5 ml").matches.map(\.productID), ["per-five-ml"])
        XCTAssertEqual(index.search("500mg").matches.map(\.productID), ["five-hundred"])

        let exactCode = try CatalogueSearchIndex([
            presentation(id: "coded", name: "Codfix", strength: nil, form: nil, cim: "500mg"),
            presentation(id: "strength-only", strength: "500 mg", form: "comprimate")
        ])
        XCTAssertEqual(exactCode.search("500mg").matches.map(\.productID), ["coded"])
        XCTAssertEqual(exactCode.search("500mg").matches.map(\.rank), [.exact])
    }

    func testStrengthSeparatorsRemainDistinctAndAreNotSilentlyNormalizedAway() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "range", strength: "5 mg - 10 mg", form: "comprimate"),
            presentation(id: "combination", strength: "5 mg + 10 mg", form: "comprimate")
        ])

        XCTAssertEqual(index.search("amoxicilina 5 mg - 10 mg comprimate").matches.map(\.productID), ["range"])
        XCTAssertEqual(index.search("amoxicilina 5 mg + 10 mg comprimate").matches.map(\.productID), ["combination"])
        XCTAssertEqual(index.search("amoxicilina 5 mg 10 mg comprimate").total, 0)
    }

    func testMultiwordStrengthRequiresItsCompleteExactUnitBasis() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "multiword", ingredient: "Șirexină", strength: "20 unități fictive", form: "capsulă demonstrativă"),
            presentation(id: "plain", ingredient: "Șirexină", strength: "20 unități", form: "capsulă demonstrativă")
        ])

        XCTAssertEqual(index.search("sirexina 20 unitati fictive capsula").matches.map(\.productID), ["multiword"])
        XCTAssertEqual(index.search("sirexina 20 unitați fictive capsulă").matches.map(\.productID), ["multiword"])
        XCTAssertEqual(index.search("sirexina 20 unitati capsula").matches.map(\.productID), ["plain"])
        XCTAssertEqual(index.search("sirexina 20 unitati").matches.map(\.productID), ["plain"])
    }

    func testFormTokensDistinguishFilmTabletsPlainTabletsAndCapsulesWithoutAliases() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "a-plain", strength: "500 mg", form: "comprimate"),
            presentation(id: "z-film", strength: "500 mg", form: "comprimate filmate"),
            presentation(id: "capsule", strength: "500 mg", form: "capsule")
        ])

        XCTAssertEqual(index.search("amoxicilina 500 mg comprimate filmate").matches.map(\.productID), ["z-film"])
        XCTAssertEqual(index.search("amoxicilina 500 mg capsule").matches.map(\.productID), ["capsule"])
        XCTAssertEqual(index.search("amoxicilina 500 mg comprimate").matches.map(\.productID), ["a-plain", "z-film"])
        XCTAssertEqual(index.search("amoxicil 500 mg compr").matches.map(\.productID), ["a-plain", "z-film"])
        XCTAssertEqual(index.search("amoxicilina 500 mg drajeuri").total, 0)
    }

    func testCombinationStrengthMustBeFullySpecifiedAndIngredientsStayOnTheSameRecord() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "single", strength: "500 mg", form: "comprimate"),
            presentation(id: "combination", ingredient: "Amoxicilină", extraText: ["Acid clavulanic"],
                         strength: "500 mg + 125 mg", form: "comprimate"),
            presentation(id: "acid-only", ingredient: "Acid clavulanic", strength: "125 mg", form: "comprimate")
        ])

        XCTAssertEqual(index.search("amoxicilina 500 mg comprimate").matches.map(\.productID), ["single"])
        XCTAssertEqual(index.search("amoxicilina acid clavulanic 500 mg + 125 mg comprimate").matches.map(\.productID), ["combination"])
        XCTAssertEqual(index.search("amoxicilina acid clavulanic 500 mg 125 mg comprimate").total, 0)
        XCTAssertEqual(index.search("amoxicilina acid clavulanic 125 mg + 500 mg comprimate").total, 0)
        XCTAssertEqual(index.search("acid clavulanic 125 mg comprimate").matches.map(\.productID), ["acid-only"])
    }

    func testUnsupportedAmbiguousOrMissingConstraintsFailClosedInsteadOfBroadening() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "target", strength: "500 mg", form: "comprimate"),
            presentation(id: "missing-strength", ingredient: "Lipsină", strength: nil, form: "comprimate"),
            presentation(id: "missing-form", ingredient: "Fărăformă", strength: "500 mg", form: nil)
        ])

        XCTAssertEqual(index.search("amoxicilina 500 comprimate").total, 0)
        XCTAssertEqual(index.search("amoxicilina 500 micrograme comprimate").total, 0)

        let misleadingText = try CatalogueSearchIndex([
            CatalogueSearchRecord(productID: "textual-unit", commercialName: "Fictional 500",
                                  searchText: ["Amoxicilină", "micrograme"],
                                  activeSubstance: "Amoxicilină", strength: "500 mg", form: "comprimate")
        ])
        XCTAssertEqual(misleadingText.search("amoxicilina 500 micrograme comprimate").total, 0)
        XCTAssertEqual(index.search("amoxicilina 500 mg comprimate necunoscut").total, 0)
        XCTAssertEqual(index.search("amoxicilina 500 mg comprimate").matches.map(\.productID), ["target"])
        XCTAssertEqual(index.search("lipsina 500 mg comprimate").total, 0)
        XCTAssertEqual(index.search("faraforma 500 mg comprimate").total, 0)
    }

    func testStructuredQueryRemainsConjunctiveWithExactOptionalFilters() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "target", strength: "500 mg", form: "comprimate"),
            presentation(id: "other-strength", strength: "250 mg", form: "comprimate"),
            presentation(id: "other-form", strength: "500 mg", form: "capsule")
        ])
        let query = "amoxicilina 500 mg comprimate"

        XCTAssertEqual(index.search(query, filters: CatalogueSearchFilters(strength: "500 mg")).matches.map(\.productID), ["target"])
        XCTAssertEqual(index.search(query, filters: CatalogueSearchFilters(form: "comprimate")).matches.map(\.productID), ["target"])
        XCTAssertEqual(index.search(query, filters: CatalogueSearchFilters(strength: "250 mg")).total, 0)
        XCTAssertEqual(index.search(query, filters: CatalogueSearchFilters(activeSubstance: "Amoxicilină", strength: "500 mg", form: "comprimate")).matches.map(\.productID), ["target"])
    }

    func testAlreadyCancelledStructuredQueryDoesNotScanCatalogue() async throws {
        let index = try CatalogueSearchIndex((0..<2_000).map {
            presentation(id: "fict-\($0)", strength: "500 mg", form: "comprimate")
        })
        let task = Task.detached {
            try? await Task.sleep(for: .seconds(30))
            return index.search("amoxicilina 500 mg comprimate")
        }
        task.cancel()
        let result = await task.value
        XCTAssertTrue(result.matches.isEmpty)
        XCTAssertEqual(result.total, 0)
    }

    func testStructuredQueryKeepsStableOrderingTotalAndVisibleCapAtCatalogueScale() throws {
        let count = 32_873
        let records = (0..<count).map { index in
            presentation(id: String(format: "fict-%05d", index),
                         name: String(format: "Fictiv %05d", index),
                         strength: "500 mg", form: "comprimate")
        }
        let index = try CatalogueSearchIndex(records.reversed())

        let result = index.search("amoxicilina 500 mg comprimate")

        XCTAssertEqual(result.total, count)
        XCTAssertEqual(result.matches.count, 50)
        XCTAssertEqual(result.matches.first?.productID, "fict-00000")
        XCTAssertEqual(result.matches.last?.productID, "fict-00049")
        XCTAssertTrue(result.truncated)
    }

    func testSingleTermTextAndExactCodeBehaviorRemainUnchanged() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "code-a", name: "Șirex 20", strength: "20 mg", form: "capsule", cim: "FICT-CIM-A"),
            presentation(id: "code-b", name: "Șirex 40", strength: "40 mg", form: "capsule", cim: "FICT-CIM-B")
        ])

        XCTAssertEqual(index.search("FICT-CIM-A").matches.map(\.productID), ["code-a"])
        XCTAssertEqual(index.search("FICT-CIM-A").matches.map(\.rank), [.exact])
        XCTAssertEqual(index.search("șirex").total, 2)
        XCTAssertEqual(index.search("Șirex 20").matches.map(\.productID), ["code-a"])
    }

    private func presentation(id: String, name: String = "Fictional brand", ingredient: String = "Amoxicilină",
                              extraText: [String] = [], strength: String?, form: String?,
                              cim: String? = nil) -> CatalogueSearchRecord {
        CatalogueSearchRecord(productID: id, commercialName: name,
                              searchText: [ingredient] + extraText,
                              searchCodes: cim.map { [$0] } ?? [],
                              activeSubstance: ingredient, strength: strength, form: form)
    }
}
