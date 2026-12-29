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

    func testExactStrengthPresentationRequiresByteExactTerminalCompleteMatch() {
        let misleading: [(source: String, strength: String)] = [
            ("Fictional 150 mg", "50 mg"),
            ("Fictional 1.5 mg", "15 mg"),
            ("Fictional 1.5 mg", "1.5 mg"),
            ("Fictional 1,5 mg", "1,5 mg"),
            ("Fictional 10 mg + 50 mg", "10 mg + 50 mg"),
            ("Fictional 50 mg/5 ml", "50 mg/5 ml"),
            ("Fictional 50 mg/ml", "50 mg/ml"),
            ("Fictional 50 mg.", "50 mg."),
            ("Fictional (50 mg)", "(50 mg)"),
            ("Fictional mg", "mg"),
            ("Fictional 50 mg/5 ml", "50 mg"),
            ("Fictional 50 mg + 5 ml", "50 mg"),
            ("Fictional 10 mg + 50 mg", "50 mg"),
            ("Fictional 10 mg / 50 mg", "50 mg"),
            ("Fictional 10 mg / 50 mg/ml", "50 mg/ml"),
            ("Fictional 1.5 mg + 15 mg", "15 mg"),
            ("Fictional 50mg", "50 mg"),
            ("Fictional 50 mg comprimate", "50 mg")
        ]
        for fixture in misleading {
            XCTAssertTrue(
                CatalogueStrengthPresentation.shouldDisplayStrengthSeparately(
                    sourceName: fixture.source,
                    exactStrength: fixture.strength
                ),
                "\(fixture.source) must not suppress \(fixture.strength)"
            )
        }

        let exact: [(source: String, strength: String)] = [
            ("Fictional 50 mg", "50 mg"),
            ("Fictionalmos 500 mg", "500 mg"),
            ("Fictional (50 mg)", "50 mg"),
            ("Fictional 50 mg.", "50 mg"),
            ("50 mg", "50 mg")
        ]
        for fixture in exact {
            XCTAssertFalse(
                CatalogueStrengthPresentation.shouldDisplayStrengthSeparately(
                    sourceName: fixture.source,
                    exactStrength: fixture.strength
                ),
                "\(fixture.source) already ends with the complete exact strength \(fixture.strength)"
            )
        }
    }

    func testExactStrengthPresentationDoesNotInferCanonicalOrPunctuationEquality() {
        let composedStrength = "20 unități fictive"
        let decomposedStrength = "20 unita\u{306}t\u{326}i fictive"
        XCTAssertEqual(composedStrength, decomposedStrength)
        XCTAssertFalse(composedStrength.utf8.elementsEqual(decomposedStrength.utf8))
        XCTAssertTrue(CatalogueStrengthPresentation.shouldDisplayStrengthSeparately(
            sourceName: "Fictional " + composedStrength,
            exactStrength: decomposedStrength
        ))
        XCTAssertTrue(CatalogueStrengthPresentation.shouldDisplayStrengthSeparately(
            sourceName: "Fictional 50-mg",
            exactStrength: "50 mg"
        ))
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
        XCTAssertEqual(index.search("amoxicilina 500 miligrame comprimate").total, 0)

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

    func testAuthorityShapedAliasAndAbbreviatedFormsMatchCompletePresentation() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "film", name: "Fictionalmos 500 mg", ingredient: "AMOXICILLINUM",
                         strength: "500mg", form: "COMPR. FILM.", cim: "FICT-W41578001"),
            presentation(id: "capsule", name: "Fictionalcilin 500 mg", ingredient: "AMOXICILLINUM",
                         strength: "500mg", form: "CAPS.", cim: "FICT-W00351001"),
            presentation(id: "other-dci", ingredient: "FICTICILLINUM",
                         strength: "500mg", form: "COMPR. FILM.")
        ])

        XCTAssertEqual(index.search("amoxicilina 500mg comprimate filmate").matches.map(\.productID), ["film"])
        XCTAssertEqual(index.search("fictionalmos 500mg comprimate filmate").matches.map(\.rank), [.exact])
        XCTAssertEqual(index.search("amoxicillinum 500 mg compr. film.").matches.map(\.productID), ["film"])
        XCTAssertEqual(index.search("AMOXICILINĂ 500mg capsule").matches.map(\.productID), ["capsule"])
        XCTAssertEqual(index.search("amoxicil 500mg comprimate filmate").matches.map(\.productID), ["film"])
        XCTAssertEqual(index.search("amoxicili 500mg comprimate filmate").total, 0)
        XCTAssertEqual(index.search("amoxicilina 500mg comp").total, 0)
        XCTAssertEqual(index.search("amoxicilina 500 comprimate filmate").total, 0)
        XCTAssertEqual(index.search("500 amoxicilina comprimate filmate").total, 0)
        XCTAssertEqual(index.search("amoxicilina comprimate filmate 500").total, 0)
        XCTAssertEqual(index.search("amoxicilina 500mg comprimat filmat").total, 0)
        XCTAssertEqual(index.search("amoxicilina 500mg capsulă").total, 0)
    }

    func testVerifiedAliasDoesNotUseManufacturerOrUnrelatedText() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "correct", name: "Fictionalmos", ingredient: "AMOXICILLINUM",
                         strength: "500mg", form: "COMPR. FILM."),
            presentation(id: "deceptive-manufacturer", name: "Fictionalmos", ingredient: "FICTICILLINUM",
                         extraText: ["Producător AMOXICILLINUM fictiv"],
                         strength: "500mg", form: "COMPR. FILM."),
            presentation(id: "unverified-salt", name: "Fictionalmos trihidrat", ingredient: "AMOXICILLINUM TRIHYDRATUM",
                         strength: "500mg", form: "COMPR. FILM.")
        ])

        XCTAssertEqual(index.search("amoxicilina 500mg comprimate").matches.map(\.productID), ["correct"])
        XCTAssertEqual(index.search("amoxicillinum 500mg comprimate").matches.map(\.productID), ["correct"])
        XCTAssertEqual(index.search("amoxicilina").matches.map(\.productID), ["correct"])
        XCTAssertEqual(index.search("amoxicilina").matches.map(\.rank), [.partial])
    }

    func testExplicitFormWordsUseOnlyTheActualFormField() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "correct", name: "Fictionalmos", ingredient: "AMOXICILLINUM",
                         strength: "500mg", form: "COMPR. FILM."),
            presentation(id: "wrong-form-deceptive-name", name: "Fictionalmos comprimate",
                         ingredient: "AMOXICILLINUM", strength: "500mg", form: "CAPS."),
            presentation(id: "wrong-form-deceptive-manufacturer", name: "Fictionalmos",
                         ingredient: "AMOXICILLINUM", extraText: ["Producător Comprimate Filmate Fictiv"],
                         strength: "500mg", form: "CAPS."),
            presentation(id: "missing-form-deceptive-name", name: "Fictionalmos comprimate",
                         ingredient: "AMOXICILLINUM", strength: "500mg", form: nil),
            presentation(id: "correct-solution", name: "Fictionalmos injectabil",
                         ingredient: "AMOXICILLINUM", strength: "500mg", form: "soluție injectabilă"),
            presentation(id: "deceptive-solution-name", name: "Fictionalmos soluție",
                         ingredient: "AMOXICILLINUM", strength: "500mg", form: "CAPS."),
            presentation(id: "deceptive-injectable-name", name: "Fictionalmos injectabilă",
                         ingredient: "AMOXICILLINUM", strength: "500mg", form: "CAPS.")
        ])

        XCTAssertEqual(index.search("amoxicilina 500mg comprimate").matches.map(\.productID), ["correct"])
        XCTAssertEqual(index.search("amoxicilina 500mg comprimate filmate").matches.map(\.productID), ["correct"])
        XCTAssertEqual(index.search("amoxicilina 500mg capsule").matches.map(\.productID).sorted(),
                       ["deceptive-injectable-name", "deceptive-solution-name",
                        "wrong-form-deceptive-manufacturer", "wrong-form-deceptive-name"])
        XCTAssertEqual(index.search("amoxicilina 500mg soluție").matches.map(\.productID), ["correct-solution"])
        XCTAssertEqual(index.search("amoxicilina 500mg injectabilă").matches.map(\.productID), ["correct-solution"])
    }

    func testExactMultiwordNameWinsOnlyAfterStrengthAndFormConstraintsPass() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "a-beta", name: "A Beta Plus", ingredient: "Betaină",
                         strength: "500 mg", form: "COMPR. FILM."),
            presentation(id: "exact-beta", name: "Beta Plus", ingredient: "Betaină",
                         strength: "500 mg", form: "COMPR. FILM.")
        ])

        let constrained = index.search("beta plus 500mg comprimate", limit: 1)
        XCTAssertEqual(constrained.matches.map(\.productID), ["exact-beta"])
        XCTAssertEqual(constrained.matches.map(\.rank), [.exact])
        XCTAssertEqual(index.search("beta plus", limit: 1).matches.map(\.productID), ["exact-beta"])
        XCTAssertEqual(index.search("beta plus 250mg comprimate").total, 0)
        XCTAssertEqual(index.search("beta plus 500mg capsule").total, 0)

        let prefixOnly = try CatalogueSearchIndex([
            presentation(id: "a-beta", name: "A Beta Plus", ingredient: "Betaină",
                         strength: "500 mg", form: "COMPR. FILM."),
            presentation(id: "prefix-beta", name: "Beta Plus Forte", ingredient: "Betaină",
                         strength: "500 mg", form: "COMPR. FILM.")
        ])
        let prefixed = prefixOnly.search("beta plus 500mg comprimate", limit: 1)
        XCTAssertEqual(prefixed.matches.map(\.productID), ["prefix-beta"])
        XCTAssertEqual(prefixed.matches.map(\.rank), [.prefix])
    }

    func testNumberContainingBrandAndExtraBareNumbersAreNotStrengthFragments() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "brand", name: "Fictiv B12 Forte", ingredient: "Cianofictină",
                         strength: "12 mg", form: "COMPR."),
            presentation(id: "numeric-name", name: "Fictional 500", ingredient: "Amoxicilină",
                         strength: "500 mg", form: "comprimate filmate")
        ])

        XCTAssertEqual(index.search("fictiv b12 forte").matches.map(\.productID), ["brand"])
        XCTAssertEqual(index.search("fictiv b12 forte").matches.map(\.rank), [.exact])
        XCTAssertEqual(index.search("fictiv b12 forte 12mg compr").matches.map(\.productID), ["brand"])
        XCTAssertEqual(index.search("fictiv b12 forte comprimate").matches.map(\.productID), ["brand"])
        XCTAssertEqual(index.search("fictional 500 comprimate").matches.map(\.productID), ["numeric-name"])
        XCTAssertEqual(index.search("fictional 500 500mg comprimate").matches.map(\.productID), ["numeric-name"])
        XCTAssertEqual(index.search("fictiv b12 forte comprimate 12").total, 0)
        XCTAssertEqual(index.search("amoxicilina 500 mg comprimate 5").total, 0)
        XCTAssertEqual(index.search("amoxicilina 5 500 mg comprimate").total, 0)
    }

    func testRecognizedUnitTextDoesNotBypassMissingStrength() throws {
        let missing = try CatalogueSearchIndex([
            presentation(id: "missing-strength", name: "Fictiv 1000 IU", ingredient: "Testină",
                         strength: nil, form: "CAPS.")
        ])
        XCTAssertEqual(missing.search("testina 1000 iu capsule").total, 0)

        let exact = try CatalogueSearchIndex([
            presentation(id: "exact-strength", name: "Fictiv 1000 IU", ingredient: "Testină",
                         strength: "1000 IU", form: "CAPS.")
        ])
        XCTAssertEqual(exact.search("testina 1000 iu capsule").matches.map(\.productID), ["exact-strength"])
    }

    func testConnectorWordsInsideUnrelatedFormsDoNotBecomeFormConstraints() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "target", name: "Produs de test", ingredient: "Testină",
                         strength: nil, form: "CAPS."),
            presentation(id: "unrelated", name: "Altprodus", ingredient: "Altfictină",
                         strength: nil, form: "Sirop fictiv de recuperare")
        ])

        XCTAssertEqual(index.search("produs de test").matches.map(\.productID), ["target"])
        XCTAssertEqual(index.search("produs de test").matches.map(\.rank), [.exact])
    }


    func testBoundedFormRecognitionDoesNotDependOnUnrelatedCatalogueRows() throws {
        func makeIndex(includeUnrelated: Bool) throws -> CatalogueSearchIndex {
            var records = [
                presentation(id: "a-produs", name: "A Produs Fictiv", ingredient: "Testină",
                             strength: nil, form: "CAPS."),
                presentation(id: "exact-produs", name: "Produs Fictiv", ingredient: "Testină",
                             strength: nil, form: "CAPS.")
            ]
            if includeUnrelated {
                records.append(presentation(id: "unrelated", name: "Altprodus", ingredient: "Altfictină",
                                            strength: nil, form: "Sirop fictiv de recuperare"))
            }
            return try CatalogueSearchIndex(records)
        }

        for includeUnrelated in [false, true] {
            let index = try makeIndex(includeUnrelated: includeUnrelated)
            let result = index.search("produs fictiv", limit: 1)
            XCTAssertEqual(result.matches.map(\.productID), ["exact-produs"],
                           "includeUnrelated: \(includeUnrelated)")
            XCTAssertEqual(result.matches.map(\.rank), [.exact],
                           "includeUnrelated: \(includeUnrelated)")
            XCTAssertEqual(result.total, 2, "includeUnrelated: \(includeUnrelated)")
        }
    }

    func testAmbiguousBareNumberDoesNotResolveAcrossIngredientAndProductName() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "brand", name: "Fictiv 42", ingredient: "Testină",
                         strength: "500 mg", form: "COMPR.")
        ])

        XCTAssertEqual(index.search("fictiv 42 comprimate").matches.map(\.productID), ["brand"])
        XCTAssertEqual(index.search("fictiv 42 500mg comprimate").matches.map(\.productID), ["brand"])
        XCTAssertEqual(index.search("testina 500mg comprimate").matches.map(\.productID), ["brand"])
        XCTAssertEqual(index.search("testina 42 comprimate").total, 0)
        XCTAssertEqual(index.search("testina 42 500mg comprimate").total, 0)
        XCTAssertEqual(index.search("fictiv 42 250mg comprimate").total, 0)
    }

    func testUIAndIUStrengthUnitsRemainDistinct() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "ui", name: "Fictiv UI", ingredient: "Testină",
                         strength: "1000 UI", form: "CAPS."),
            presentation(id: "iu", name: "Fictiv IU", ingredient: "Testină",
                         strength: "1000 IU", form: "CAPS.")
        ])

        XCTAssertEqual(index.search("testina 1000 ui capsule").matches.map(\.productID), ["ui"])
        XCTAssertEqual(index.search("testina 1000 iu capsule").matches.map(\.productID), ["iu"])
    }

    func testUnsupportedUnitTextCannotUseADeceptiveProductOrManufacturerName() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "missing-strength", name: "Fictiv 1000 XYZ", ingredient: "Testină",
                         strength: nil, form: "CAPS."),
            presentation(id: "wrong-strength", name: "Fictiv", ingredient: "Testină",
                         extraText: ["Producător 1000 XYZ fictiv"], strength: "500 mg", form: "CAPS."),
            presentation(id: "partial-name", name: "Fictiv 1000", ingredient: "Testină",
                         extraText: ["Producător XYZ fictiv"], strength: nil, form: "CAPS."),
            presentation(id: "exact-strength", name: "Fictiv", ingredient: "Testină",
                         strength: "1000 xyz", form: "CAPS.")
        ])

        XCTAssertEqual(index.search("testina 1000 xyz capsule").matches.map(\.productID), ["exact-strength"])
        XCTAssertEqual(index.search("fictiv 1000 xyz capsule").matches.map(\.productID),
                       ["exact-strength", "missing-strength"])
    }


    func testExplicitProductNameCanResolveANumberButIngredientPlusNumberCannot() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "numeric-name", name: "Fictiv 1000 XYZ", ingredient: "Testină",
                         strength: nil, form: "CAPS.")
        ])

        XCTAssertEqual(index.search("fictiv 1000 xyz capsule").matches.map(\.productID), ["numeric-name"])
        XCTAssertEqual(index.search("testina 1000 xyz capsule").total, 0)
    }

    func testOfficialPhraseAndReleaseQualifiersRemainExactFormConstraints() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "mouthwash", name: "Fictiv", ingredient: "Testină",
                         strength: nil, form: "APA DE GURA"),
            presentation(id: "prolonged", name: "Fictiv", ingredient: "Testină",
                         strength: nil, form: "COMPR. CU ELIB. PREL."),
            presentation(id: "modified", name: "Fictiv", ingredient: "Testină",
                         strength: nil, form: "COMPR. CU ELIB. MODIF.")
        ])

        XCTAssertEqual(index.search("testina apa de gura").matches.map(\.productID), ["mouthwash"])
        XCTAssertEqual(index.search("testina apa").total, 0)
        XCTAssertEqual(index.search("testina comprimate elib prel").matches.map(\.productID), ["prolonged"])
        XCTAssertEqual(index.search("testina comprimate elib modif").matches.map(\.productID), ["modified"])
        XCTAssertEqual(index.search("testina comprimate eliberare prelungita").total, 0)
    }

    func testConnectorInsideAContiguousFormPhraseMustMatchTheActualFormPhrase() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "prolonged", name: "Fictiv", ingredient: "Testină",
                         strength: nil, form: "COMPR. CU ELIB. PREL."),
            presentation(id: "modified", name: "Fictiv", ingredient: "Testină",
                         strength: nil, form: "COMPR. CU ELIB. MODIF."),
            presentation(id: "plain", name: "Fictiv", ingredient: "Testină",
                         strength: nil, form: "COMPR."),
            presentation(id: "injectable-prep", name: "Fictiv", ingredient: "Testină",
                         strength: nil, form: "CONC. PT. SOL. INJ."),
            presentation(id: "inhalation", name: "Fictiv", ingredient: "Testină",
                         strength: nil, form: "SOL. DE INHALAT PRIN NEBULIZ.")
        ])

        XCTAssertEqual(index.search("testina comprimate cu elib prel").matches.map(\.productID), ["prolonged"])
        XCTAssertEqual(index.search("testina compr. cu elib. prel.").matches.map(\.productID), ["prolonged"])
        XCTAssertEqual(index.search("testina comprimate cu elib modif").matches.map(\.productID), ["modified"])
        XCTAssertEqual(index.search("testina comprimate de elib prel").total, 0)
        XCTAssertEqual(index.search("testina comprimate cu prel").total, 0)
        XCTAssertEqual(index.search("testina comprimate cu elib prel eliberare").total, 0)
        XCTAssertEqual(index.search("testina comprimate elib prel").matches.map(\.productID), ["prolonged"])
        XCTAssertEqual(index.search("testina conc pt sol inj").matches.map(\.productID), ["injectable-prep"])
        XCTAssertEqual(index.search("testina conc in sol inj").total, 0)
        XCTAssertEqual(index.search("testina conc pt inj").total, 0)
        XCTAssertEqual(index.search("testina conc sol inj").matches.map(\.productID), ["injectable-prep"])
        XCTAssertEqual(index.search("testina sol de inhalat").matches.map(\.productID), ["inhalation"])
        XCTAssertEqual(index.search("testina sol de inhalat prin nebuliz").matches.map(\.productID), ["inhalation"])
        XCTAssertEqual(index.search("testina sol cu inhalat prin nebuliz").total, 0)
        XCTAssertEqual(index.search("testina sol de nebuliz").total, 0)

        let unsupportedConnector = try CatalogueSearchIndex([
            presentation(id: "unsupported-connector", name: "Fictiv", ingredient: "Testină",
                         strength: nil, form: "COMPR. SUB ELIB. PREL.")
        ])
        XCTAssertEqual(unsupportedConnector.search("testina comprimate sub elib prel").total, 0)
    }

    func testStandaloneConnectorsInExactNamesDoNotBecomeFormConstraints() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "cu-name", name: "Produs cu test", ingredient: "Testină",
                         strength: nil, form: "CAPS."),
            presentation(id: "de-name", name: "Produs de test", ingredient: "Testină",
                         strength: nil, form: "CAPS.")
        ])

        XCTAssertEqual(index.search("produs cu test").matches.map(\.productID), ["cu-name"])
        XCTAssertEqual(index.search("produs cu test").matches.map(\.rank), [.exact])
        XCTAssertEqual(index.search("produs de test").matches.map(\.productID), ["de-name"])
        XCTAssertEqual(index.search("produs de test").matches.map(\.rank), [.exact])
    }

    func testIdenticalOfficialShapedPresentationsKeepDistinctExactCIMs() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "pack-100", name: "Fictionalcilin ATB 500 mg", ingredient: "AMOXICILLINUM",
                         strength: "500mg", form: "CAPS.", cim: "FICT-W00351002"),
            presentation(id: "pack-10", name: "Fictionalcilin ATB 500 mg", ingredient: "AMOXICILLINUM",
                         strength: "500mg", form: "CAPS.", cim: "FICT-W00351001")
        ])

        XCTAssertEqual(index.search("amoxicilina 500mg capsule").matches.map(\.productID), ["pack-10", "pack-100"])
        XCTAssertEqual(index.search("FICT-W00351001").matches.map(\.productID), ["pack-10"])
        XCTAssertEqual(index.search("FICT-W00351002").matches.map(\.productID), ["pack-100"])
    }

    func testCombinationAuthoritativeDCIAndVerifiedAliasPreserveExactPackAndAlternateFields() throws {
        let comboPack10 = CatalogueSearchRecord(
            productID: "combo-10",
            commercialName: "Ficticomb 500 mg + 125 mg",
            searchText: ["AMOXICILLINUM + ACIDUM CLAVULANICUM", "Fictfabrica"],
            searchCodes: ["FICT-CIM-COMB-10"],
            substanceText: ["AMOXICILLINUM + ACIDUM CLAVULANICUM"],
            activeSubstance: "AMOXICILLINUM + ACIDUM CLAVULANICUM",
            strength: "500 mg + 125 mg",
            form: "COMPR. FILM."
        )
        let comboPack20 = CatalogueSearchRecord(
            productID: "combo-20",
            commercialName: "Ficticomb 500 mg + 125 mg",
            searchText: ["AMOXICILLINUM + ACIDUM CLAVULANICUM", "Fictfabrica"],
            searchCodes: ["FICT-CIM-COMB-20"],
            substanceText: ["AMOXICILLINUM + ACIDUM CLAVULANICUM"],
            activeSubstance: "AMOXICILLINUM + ACIDUM CLAVULANICUM",
            strength: "500 mg + 125 mg",
            form: "COMPR. FILM."
        )
        let comboSecondPos = presentation(
            id: "combo-second",
            name: "Ficticomb Revers 125 mg + 500 mg",
            ingredient: "ACIDUM CLAVULANICUM+AMOXICILLINUM",
            strength: "125 mg + 500 mg",
            form: "COMPR. FILM.",
            cim: "FICT-CIM-COMB-REV"
        )
        let single = presentation(
            id: "single",
            name: "Fictionalmos 500 mg",
            ingredient: "AMOXICILLINUM",
            strength: "500 mg",
            form: "COMPR. FILM.",
            cim: "FICT-CIM-SING-1"
        )
        let index = try CatalogueSearchIndex([comboPack20, comboPack10, comboSecondPos, single])

        // Single-term exact authoritative DCI keeps exact single-ingredient rank before combination prefix.
        let singleTermAuthoritative = index.search("AMOXICILLINUM")
        XCTAssertEqual(singleTermAuthoritative.matches.first?.productID, "single")
        XCTAssertEqual(singleTermAuthoritative.matches.first?.rank, .exact)
        XCTAssertEqual(singleTermAuthoritative.total, 4)

        // Single-term verified EMA SMS alias (with and without diacritics) finds both single and combinations.
        XCTAssertEqual(Set(index.search("amoxicilina").matches.map(\.productID)),
                       ["combo-10", "combo-20", "combo-second", "single"])
        XCTAssertEqual(Set(index.search("AMOXICILINĂ").matches.map(\.productID)),
                       ["combo-10", "combo-20", "combo-second", "single"])

        // Multi-term exact authoritative DCI and verified Romanian alias match exact combination presentations.
        for query in [
            "AMOXICILLINUM 500 mg + 125 mg comprimate",
            "AMOXICILLINUM + ACIDUM CLAVULANICUM 500 mg + 125 mg comprimate filmate",
            "amoxicilina 500 mg + 125 mg comprimate",
            "AMOXICILINĂ 500 mg + 125 mg compr. film.",
            "amoxicilina + acidum clavulanicum 500 mg + 125 mg comprimate",
            "Amoxicilină acidum clavulanicum 500 mg + 125 mg comprimate filmate"
        ] {
            XCTAssertEqual(index.search(query).matches.map(\.productID), ["combo-10", "combo-20"], query)
        }
        XCTAssertEqual(
            index.search("amoxicilina 125 mg + 500 mg comprimate").matches.map(\.productID),
            ["combo-second"]
        )
        XCTAssertEqual(
            index.search("amoxicilina acidum clavulanicum").matches.map(\.productID),
            ["combo-10", "combo-20", "combo-second"]
        )

        // No made-up alias for unreviewed second component ("clavulanat").
        XCTAssertEqual(index.search("amoxicilina clavulanat 500 mg + 125 mg comprimate").total, 0)

        // Valid alternate fields (brand, second DCI words, manufacturer) keep matching without regression.
        XCTAssertEqual(index.search("ficticomb 500 mg + 125 mg comprimate").matches.map(\.productID),
                       ["combo-10", "combo-20"])
        XCTAssertEqual(index.search("acidum clavulanicum 500 mg + 125 mg comprimate").matches.map(\.productID),
                       ["combo-10", "combo-20"])
        XCTAssertEqual(index.search("fictfabrica 500 mg + 125 mg comprimate").matches.map(\.productID),
                       ["combo-10", "combo-20"])

        // Exact CIM, verbatim activeSubstance facet, and byte-exact filter remain intact.
        XCTAssertEqual(index.search("FICT-CIM-COMB-10").matches.map(\.productID), ["combo-10"])
        XCTAssertEqual(index.search("FICT-CIM-COMB-10").matches.map(\.rank), [.exact])
        XCTAssertEqual(index.search("FICT-CIM-COMB-20").matches.map(\.productID), ["combo-20"])
        XCTAssertTrue(index.filterFacets.activeSubstances.contains("AMOXICILLINUM + ACIDUM CLAVULANICUM"))
        XCTAssertEqual(
            index.search(
                "amoxicilina 500 mg + 125 mg comprimate",
                filters: CatalogueSearchFilters(activeSubstance: "AMOXICILLINUM + ACIDUM CLAVULANICUM")
            ).matches.map(\.productID),
            ["combo-10", "combo-20"]
        )
    }

    func testCombinationVerifiedAliasRejectsSaltManufacturerLookalikeAndMalformedPlus() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "valid-combo", name: "Ficticomb Valid",
                         ingredient: "AMOXICILLINUM + ACIDUM CLAVULANICUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "salt-trihydrate", name: "Ficticomb Trihidrat",
                         ingredient: "AMOXICILLINUM TRIHYDRATUM + ACIDUM CLAVULANICUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "salt-sodium", name: "Ficticomb Natricum",
                         ingredient: "AMOXICILLINUM NATRICUM + ACIDUM CLAVULANICUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "manufacturer-only", name: "Ficticomb Prod",
                         ingredient: "FICTICILLINUM + ACIDUM CLAVULANICUM",
                         extraText: ["Producător AMOXICILLINUM + ACIDUM CLAVULANICUM"],
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "brand-only", name: "Amoxicillinum + Acidum Clavulanicum Fictiv",
                         ingredient: "FICTICILLINUM + ACIDUM FICTICUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "lookalike-spelling", name: "Ficticomb Lookalike",
                         ingredient: "AMOXICILENAT FICTIV + ACIDUM CLAVULANICUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "prefixed-component", name: "Ficticomb Prefix",
                         ingredient: "FICTIV AMOXICILLINUM + ACIDUM CLAVULANICUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "parenthetical-ambiguous", name: "Ficticomb Paranteza",
                         ingredient: "AMOXICILLINUM (SARE FICTIVĂ) + ACIDUM CLAVULANICUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "slash-not-plus", name: "Ficticomb Slash",
                         ingredient: "AMOXICILLINUM / ACIDUM CLAVULANICUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "trailing-plus", name: "Ficticomb Trailing",
                         ingredient: "AMOXICILLINUM +",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "leading-plus", name: "Ficticomb Leading",
                         ingredient: "+ AMOXICILLINUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "empty-middle-plus", name: "Ficticomb EmptyMid",
                         ingredient: "AMOXICILLINUM + + ACIDUM CLAVULANICUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "numeric-plus", name: "Ficticomb Numeric",
                         ingredient: "AMOXICILLINUM + 500",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "strength-unit-plus", name: "Ficticomb UnitOnly",
                         ingredient: "AMOXICILLINUM + 500 mg",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM."),
            presentation(id: "symbol-plus", name: "Ficticomb Symbol",
                         ingredient: "AMOXICILLINUM + ?",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM.")
        ])

        XCTAssertEqual(index.search("amoxicilina 500 mg + 125 mg comprimate").matches.map(\.productID),
                       ["valid-combo"])
        XCTAssertEqual(index.search("AMOXICILINĂ 500 mg + 125 mg comprimate").matches.map(\.productID),
                       ["valid-combo"])
        XCTAssertEqual(index.search("amoxicillinum 500 mg + 125 mg comprimate").matches.map(\.productID),
                       ["valid-combo"])
        XCTAssertEqual(index.search("amoxicilina").matches.map(\.productID), ["valid-combo"])
    }

    func testCombinationAliasRequiresAnExactCompanionButKeepsSourceTextSearchable() throws {
        let companions = [
            "/ ACIDUM CLAVULANICUM", "500 mg comprimate", "ACIDUM CLAVULANICUM /",
            "? ACIDUM CLAVULANICUM", "ACIDUM CLAVULANICUM ?", "mg", "comprimate", "500",
            "mg comprimate", "500 comprimate", "", "+ ACIDUM CLAVULANICUM"
        ]
        for companion in companions {
            let index = try CatalogueSearchIndex([
                presentation(id: "source", ingredient: "AMOXICILLINUM + \(companion)",
                             strength: "500 mg + 125 mg", form: "COMPR. FILM.")
            ])
            XCTAssertEqual(index.search("amoxicilina").total, 0, companion)
            XCTAssertEqual(index.search("amoxicilina 500 mg + 125 mg comprimate").total, 0, companion)
            XCTAssertEqual(index.search("amoxicillinum").total, 1, companion)
        }
    }

    func testUnverifiedCompanionKeepsRawSourceSearchWithoutAliasExpansion() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "fictional", ingredient: "AMOXICILLINUM + FICTIVUM",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM.")
        ])
        XCTAssertEqual(index.search("AMOXICILLINUM + FICTIVUM").matches.map(\.productID), ["fictional"])
        XCTAssertEqual(index.search("amoxicilina").total, 0)
        XCTAssertEqual(index.search("amoxicilina 500 mg + 125 mg comprimate").total, 0)
    }

    func testExactCompanionSupportsReverseAliasAndNormalizedSpacing() throws {
        let index = try CatalogueSearchIndex([
            presentation(id: "reverse", ingredient: "ACIDUM  CLAVULANICUM + Amoxicilină",
                         strength: "500 mg + 125 mg", form: "COMPR. FILM.")
        ])
        XCTAssertEqual(index.search("amoxicillinum").total, 1)
        XCTAssertEqual(index.search("amoxicillinum 500 mg + 125 mg comprimate").total, 1)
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
