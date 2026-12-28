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

    func testFilterEqualityPreservesByteDistinctSelectedValues() {
        let composed = "Șirexină"
        let decomposed = "S\u{0326}irexina\u{0306}"
        XCTAssertEqual(composed, decomposed, "The fixture pair must be canonically equivalent Swift strings.")
        XCTAssertFalse(composed.utf8.elementsEqual(decomposed.utf8), "The fixture pair must remain byte-distinct.")

        XCTAssertNotEqual(CatalogueSearchFilters(activeSubstance: composed),
                          CatalogueSearchFilters(activeSubstance: decomposed))
        XCTAssertEqual(CatalogueSearchFilters(activeSubstance: composed),
                       CatalogueSearchFilters(activeSubstance: composed))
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

    func testAvailableFacetValuesUseFullMatchesBeyondVisibleCap() throws {
        let records = (0..<60).map { index in
            record(id: String(format: "fict-%03d", index),
                   name: String(format: "Fictiv %03d", index),
                   activeSubstance: "Fictivolină",
                   strength: index < 50 ? "20 mg" : "10 mg",
                   form: "Comprimat")
        }
        let index = try CatalogueSearchIndex(records)

        let visible = index.search("fictiv")
        let available = index.availableFilterValues(for: .strength, query: "fictiv", filters: CatalogueSearchFilters())

        XCTAssertEqual(visible.matches.count, 50)
        XCTAssertTrue(visible.truncated)
        XCTAssertEqual(available, ["10 mg", "20 mg"])
        XCTAssertEqual(index.search("fictiv", filters: CatalogueSearchFilters(strength: "10 mg")).total, 10)
    }

    func testAvailableFacetValuesAreSiblingAwareInAnySelectionOrder() throws {
        let index = try CatalogueSearchIndex([
            record(id: "alpha-10-tablet", name: "Alphavol 10", activeSubstance: "Alphina", strength: "10 mg", form: "Comprimat"),
            record(id: "alpha-20-capsule", name: "Alphavol 20", activeSubstance: "Alphina", strength: "20 mg", form: "Capsulă"),
            record(id: "beta-10-tablet", name: "Betavol 10", activeSubstance: "Betina", strength: "10 mg", form: "Comprimat"),
            record(id: "beta-40-capsule", name: "Betavol 40", activeSubstance: "Betina", strength: "40 mg", form: "Capsulă")
        ])

        XCTAssertEqual(index.availableFilterValues(for: .activeSubstance, query: "",
                                                   filters: CatalogueSearchFilters(strength: "10 mg")), ["Alphina", "Betina"])
        XCTAssertEqual(index.availableFilterValues(for: .strength, query: "",
                                                   filters: CatalogueSearchFilters(activeSubstance: "Alphina")), ["10 mg", "20 mg"])
        XCTAssertEqual(index.availableFilterValues(for: .form, query: "",
                                                   filters: CatalogueSearchFilters(activeSubstance: "Alphina", strength: "20 mg")), ["Capsulă"])
        XCTAssertEqual(index.availableFilterValues(for: .strength, query: "",
                                                   filters: CatalogueSearchFilters(form: "Comprimat")), ["10 mg"])
    }

    func testAvailableFacetValuesUseTheCompleteStructuredQuery() throws {
        var records = (0..<55).map { index in
            record(id: String(format: "target-%03d", index), name: "Fictionalmos 500 mg",
                   activeSubstance: "AMOXICILLINUM", strength: "500mg", form: "COMPR. FILM.")
        }
        records.append(record(id: "wrong-strength", name: "Fictionalmos 250 mg",
                              activeSubstance: "AMOXICILLINUM", strength: "250mg", form: "COMPR. FILM."))
        records.append(record(id: "wrong-form", name: "Fictionalcilin ATB 500 mg",
                              activeSubstance: "AMOXICILLINUM", strength: "500mg", form: "CAPS."))
        records.append(record(id: "other-substance", name: "Betamos 500 mg",
                              activeSubstance: "BETAMOXINUM", strength: "500mg", form: "COMPR. FILM."))
        let index = try CatalogueSearchIndex(records)
        let query = "amoxicilina 500mg comprimate"

        XCTAssertEqual(index.availableFilterValues(for: .activeSubstance, query: query, filters: CatalogueSearchFilters()), ["AMOXICILLINUM"])
        XCTAssertEqual(index.availableFilterValues(for: .strength, query: query, filters: CatalogueSearchFilters()), ["500mg"])
        XCTAssertEqual(index.availableFilterValues(for: .form, query: query, filters: CatalogueSearchFilters()), ["COMPR. FILM."])
    }

    func testUnavailableSelectionDoesNotBroadenAndOwnDimensionStaysCorrectable() throws {
        let index = try CatalogueSearchIndex([
            record(id: "alpha-10-tablet", name: "Alphavol 10", activeSubstance: "Alphina", strength: "10 mg", form: "Comprimat"),
            record(id: "alpha-20-capsule", name: "Alphavol 20", activeSubstance: "Alphina", strength: "20 mg", form: "Capsulă")
        ])
        let filters = CatalogueSearchFilters(activeSubstance: "Alphina", strength: "999 mg")

        XCTAssertEqual(index.search("", filters: filters).total, 0)
        XCTAssertEqual(index.availableFilterValues(for: .strength, query: "", filters: filters), ["10 mg", "20 mg"])
        XCTAssertEqual(index.availableFilterValues(for: .form, query: "", filters: filters), [])
    }

    func testAvailableFacetValuesPreserveByteDistinctUnicodeValues() throws {
        let composed = "Șirexină"
        let decomposed = "S\u{0326}irexina\u{0306}"
        let index = try CatalogueSearchIndex([
            record(id: "composed", activeSubstance: composed, strength: "10 mg", form: "Comprimat"),
            record(id: "decomposed", activeSubstance: decomposed, strength: "10 mg", form: "Comprimat")
        ])

        let values = index.availableFilterValues(for: .activeSubstance, query: "", filters: CatalogueSearchFilters())

        XCTAssertEqual(values.count, 2)
        XCTAssertEqual(values.filter { $0.utf8.elementsEqual(composed.utf8) }, [composed])
        XCTAssertEqual(values.filter { $0.utf8.elementsEqual(decomposed.utf8) }, [decomposed])
    }

    private func record(id: String, name: String = "Dublivol", activeSubstance: String?,
                        strength: String?, form: String?) -> CatalogueSearchRecord {
        CatalogueSearchRecord(productID: id, commercialName: name,
                              activeSubstance: activeSubstance, strength: strength, form: form)
    }
}
