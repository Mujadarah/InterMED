import Foundation
import XCTest
@testable import InterMEDCore

@MainActor
final class CatalogueFilterTests: XCTestCase {
    func testFacetValuesAreVerbatimAndMissingFieldsAreUnavailable() throws {
        let composed = "Șirexină"
        let decomposed = "S\u{0326}irexina\u{0306}"
        XCTAssertEqual(composed, decomposed, "The fixture pair must be canonically equivalent Swift strings.")
        XCTAssertFalse(composed.utf8.elementsEqual(decomposed.utf8), "The fixture pair must remain byte-distinct.")

        let index = try CatalogueSearchIndex([
            record(id: "composed", activeSubstance: composed, strength: "10 mg", form: "Comprimat"),
            record(id: "decomposed", activeSubstance: decomposed, strength: "10 mg/ml", form: "Comprimat demonstrativ"),
            record(id: "ascii", activeSubstance: "Sirexina", strength: "100 mg", form: "Capsulă"),
            record(id: "missing", activeSubstance: nil, strength: nil, form: nil)
        ])

        XCTAssertEqual(index.filterFacets.activeSubstances.count, 3)
        XCTAssertEqual(index.filterFacets.activeSubstances.filter { $0.utf8.elementsEqual(composed.utf8) }, [composed])
        XCTAssertEqual(index.filterFacets.activeSubstances.filter { $0.utf8.elementsEqual(decomposed.utf8) }, [decomposed])
        XCTAssertTrue(index.filterFacets.activeSubstances.contains("Sirexina"))
        XCTAssertEqual(index.filterFacets.strengths, ["10 mg", "10 mg/ml", "100 mg"])
        XCTAssertEqual(index.filterFacets.forms, ["Capsulă", "Comprimat", "Comprimat demonstrativ"])
        XCTAssertEqual(index.filterFacets.values(for: .form, matching: "caps"), ["Capsulă"])
        XCTAssertEqual(index.filterFacets.values(for: .strength, matching: "/ml"), ["10 mg/ml"])
        let composedOnly = index.search("", filters: CatalogueSearchFilters(activeSubstance: composed))
        XCTAssertEqual(composedOnly.matches.map(\.productID), ["composed"])
        XCTAssertEqual(composedOnly.total, 1)
        let decomposedOnly = index.search("", filters: CatalogueSearchFilters(activeSubstance: decomposed))
        XCTAssertEqual(decomposedOnly.matches.map(\.productID), ["decomposed"])
        XCTAssertEqual(decomposedOnly.total, 1)
    }

    func testFiltersIntersectExactSourceValuesWithoutCollapsingDuplicateRows() throws {
        let index = try CatalogueSearchIndex([
            record(id: "twin-a", activeSubstance: "Șirexină", strength: "10 mg", form: "Comprimat"),
            record(id: "twin-b", activeSubstance: "Șirexină", strength: "10 mg", form: "Comprimat"),
            record(id: "other-strength", activeSubstance: "Șirexină", strength: "10 mg/ml", form: "Comprimat"),
            record(id: "other-substance", activeSubstance: "Sirexina", strength: "10 mg", form: "Comprimat"),
            record(id: "other-form", activeSubstance: "Șirexină", strength: "10 mg", form: "Capsulă"),
            record(id: "missing-fields", activeSubstance: nil, strength: nil, form: nil)
        ])
        let filters = CatalogueSearchFilters(activeSubstance: "Șirexină", strength: "10 mg", form: "Comprimat")

        let result = index.search("dublivol", filters: filters)

        XCTAssertEqual(result.total, 2)
        XCTAssertEqual(result.matches.map(\.productID), ["twin-a", "twin-b"])
    }

    func testBlankQueryWithFiltersUsesStableCatalogueOrderAndBlankUnfilteredStaysEmpty() throws {
        let index = try CatalogueSearchIndex([
            record(id: "z-last", name: "Zetavol", activeSubstance: "Zetavină", strength: "10 mg", form: "Comprimat"),
            record(id: "a-first", name: "Alfavol", activeSubstance: "Alfină", strength: "10 mg", form: "Comprimat"),
            record(id: "m-other", name: "Medivol", activeSubstance: "Medină", strength: "20 mg", form: "Capsulă")
        ])
        let filters = CatalogueSearchFilters(strength: "10 mg")

        let filtered = index.search("", filters: filters)

        XCTAssertEqual(filtered.total, 2)
        XCTAssertEqual(filtered.matches.map(\.productID), ["a-first", "z-last"])
        XCTAssertEqual(filtered.matches.map(\.rank), [.unranked, .unranked])
        XCTAssertEqual(index.search("", filters: CatalogueSearchFilters()).total, 0)
    }

    func testFiltersApplyBeforeVisibleCapAndKeepCorrectTotal() throws {
        let records = (0..<80).map { index in
            record(id: String(format: "fict-%03d", index),
                   name: String(format: "Fictiv %03d", index),
                   activeSubstance: "Fictivolină",
                   strength: index < 20 ? "20 mg" : "10 mg",
                   form: "Comprimat")
        }
        let index = try CatalogueSearchIndex(records)

        let result = index.search("fictiv", filters: CatalogueSearchFilters(strength: "10 mg"))

        XCTAssertEqual(result.total, 60)
        XCTAssertEqual(result.matches.count, 50)
        XCTAssertEqual(result.matches.first?.productID, "fict-020")
        XCTAssertEqual(result.matches.last?.productID, "fict-069")
        XCTAssertTrue(result.truncated)
    }

    func testChangedGenerationKeepsMissingFacetExplicitAndDoesNotBroadenResults() throws {
        let oldIndex = try CatalogueSearchIndex([
            record(id: "old", name: "Fictivol", activeSubstance: "Vecheină", strength: "10 mg", form: "Comprimat")
        ])
        let newIndex = try CatalogueSearchIndex([
            record(id: "new", name: "Fictivol", activeSubstance: "Noulină", strength: "10 mg", form: "Comprimat")
        ])
        let filters = CatalogueSearchFilters(activeSubstance: "Vecheină")
        XCTAssertEqual(filters.missingSelections(in: oldIndex.filterFacets), [])

        let missing = filters.missingSelections(in: newIndex.filterFacets)
        let result = newIndex.search("fictivol", filters: filters)

        XCTAssertEqual(missing, [.activeSubstance])
        XCTAssertEqual(result.total, 0)
        XCTAssertTrue(result.matches.isEmpty)
    }

    func testEmptyFiltersExactlyMatchUnfilteredSearchBehavior() throws {
        let records = [
            record(id: "first", name: "Șirex 20", activeSubstance: "Șirexină", strength: "20 mg", form: "Capsulă"),
            record(id: "second", name: "Sirexan", activeSubstance: "Sirexană", strength: "10 mg", form: "Comprimat")
        ]
        let index = try CatalogueSearchIndex(records)

        let unfiltered = index.search("sirex")
        let explicitEmpty = index.search("sirex", filters: CatalogueSearchFilters())

        XCTAssertEqual(explicitEmpty.total, unfiltered.total)
        XCTAssertEqual(explicitEmpty.matches.map(\.productID), unfiltered.matches.map(\.productID))
        XCTAssertEqual(explicitEmpty.matches.map(\.rank), unfiltered.matches.map(\.rank))
    }

    private func record(id: String, name: String = "Dublivol", activeSubstance: String?,
                        strength: String?, form: String?) -> CatalogueSearchRecord {
        CatalogueSearchRecord(productID: id, commercialName: name,
                              activeSubstance: activeSubstance, strength: strength, form: form)
    }
}
