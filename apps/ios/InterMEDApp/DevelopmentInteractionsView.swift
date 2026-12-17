#if DEBUG
import InterMEDCore
import SwiftUI

@MainActor
struct DevelopmentInteractionsView: View {
    private typealias Preview = SyntheticInteractionPreview
    @State private var products: Set<Preview.Product> = []
    @State private var result: Preview.Result?
    @State private var optedIn = false
    @State private var search = ""
    @FocusState private var searchFocused: Bool

    private var matchingProducts: [Preview.Product] {
        let term = CatalogueSearchIndex.normalize(search)
        return Preview.Product.allCases.filter { term.isEmpty || CatalogueSearchIndex.normalize($0.rawValue).contains(term) }
    }

    @State private var includeComparison = false
    @State private var comparison: Preview.ComparisonScenario = .coveredNoRecord

    var body: some View {
        Form {
            Section {
                Label("Exemple fictive. Nu pentru uz clinic.", systemImage: "exclamationmark.triangle")
                Text("Previzualizarea nu verifică medicamente reale și nu recomandă tratamente.")
                    .foregroundStyle(.secondary)
                Button {
                    if optedIn {
                        clearSelection()
                        search = ""
                        searchFocused = false
                        includeComparison = false
                        comparison = .coveredNoRecord
                    }
                    optedIn.toggle()
                } label: {
                    Text(optedIn ? "Închide previzualizarea" : "Deschide previzualizarea fictivă")
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .accessibilityIdentifier("interaction-preview-opt-in")
            }
            if optedIn {
                Section("Produse fictive") {
                    TextField("Caută în exemplele fictive", text: $search)
                        .focused($searchFocused)
                        .autocorrectionDisabled()
                        .submitLabel(.search)
                        .onSubmit { searchFocused = false }
                        .accessibilityIdentifier("interaction-product-search")
                    if matchingProducts.isEmpty {
                        Text("Niciun exemplu fictiv nu corespunde căutării.")
                            .foregroundStyle(.secondary)
                    }
                    ForEach(matchingProducts, id: \.self) { product in
                        Button {
                            if !products.insert(product).inserted { products.remove(product) }
                            result = nil
                            searchFocused = false
                        } label: {
                            Label(product.rawValue, systemImage: products.contains(product) ? "checkmark.circle.fill" : "circle")
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                        .accessibilityAddTraits(products.contains(product) ? .isSelected : [])
                        .accessibilityValue(products.contains(product) ? Text("Selectat") : Text("Neselectat"))
                        .accessibilityIdentifier("interaction-product-" + product.rawValue)
                    }
                    Button {
                        includeComparison.toggle()
                        result = nil
                    } label: {
                        Label("Compară cu o a doua sursă fictivă",
                              systemImage: includeComparison ? "checkmark.circle.fill" : "circle")
                    }
                    .accessibilityAddTraits(includeComparison ? .isSelected : [])
                    .accessibilityValue(includeComparison ? Text("Selectat") : Text("Neselectat"))
                    .accessibilityIdentifier("interaction-preview-comparison")
                    if includeComparison {
                        comparisonOption(
                            "A doua sursă nu are o înregistrare",
                            scenario: .coveredNoRecord,
                            id: "interaction-scenario-no-record"
                        )
                        comparisonOption(
                            "Sursele raportează categorii diferite",
                            scenario: .differingBand,
                            id: "interaction-scenario-differing-bands"
                        )
                    }
                    Button("Verifică exemplele") {
                        result = Preview.evaluate(products, includeComparison: includeComparison, comparison: comparison)
                    }
                        .disabled(products.isEmpty)
                        .accessibilityIdentifier("check-fictional-interactions")
                }
                if !products.isEmpty && products.count < Preview.Product.allCases.count {
                    Section("Înlocuiește un produs") {
                        ForEach(Preview.Product.allCases.filter { products.contains($0) }, id: \.self) { product in
                            ForEach(Preview.Product.allCases.filter { !products.contains($0) }, id: \.self) { candidate in
                                replacementButton(from: product, to: candidate)
                            }
                        }
                    }
                }
                if let result { report(result) }
                if !products.isEmpty {
                    Section("Selecție curentă") {
                        ForEach(Preview.Product.allCases.filter { products.contains($0) }, id: \.self) { product in
                            Button(role: .destructive) {
                                products.remove(product)
                                result = nil
                            } label: {
                                Label(product.rawValue, systemImage: "minus.circle")
                            }
                            .accessibilityLabel("Elimină (product.rawValue) din selecție")
                            .accessibilityIdentifier("interaction-remove-" + product.rawValue)
                        }
                        Button("Șterge selecția", role: .destructive, action: clearSelection)
                            .accessibilityIdentifier("interaction-clear-selection")
                    }
                }
            }
        }
        // Give the final destructive action room to scroll clear of the floating tab bar.
        .contentMargins(.bottom, 96, for: .scrollContent)
        .navigationTitle("Interacțiuni de test")
    }

    private func clearSelection() {
        products.removeAll()
        result = nil
    }

    private func replacementButton(from product: Preview.Product, to candidate: Preview.Product) -> some View {
        Button {
            let updated = Preview.replacing(product, with: candidate, in: products)
            if updated != products {
                result = nil
                products = updated
            }
        } label: {
            Label {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Înlocuiește: \(product.rawValue)")
                    Text("Cu: \(candidate.rawValue)").font(.subheadline)
                }
            } icon: {
                Image(systemName: "arrow.left.arrow.right")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("Înlocuiește \(product.rawValue) cu \(candidate.rawValue)")
        .accessibilityIdentifier("replace-fictional-\(product.rawValue)-with-\(candidate.rawValue)")
    }

    private func comparisonOption(
        _ title: LocalizedStringKey,
        scenario: Preview.ComparisonScenario,
        id: String
    ) -> some View {
        Button {
            if comparison != scenario {
                result = nil
                comparison = scenario
            }
        } label: {
            Label(title, systemImage: comparison == scenario ? "checkmark.circle.fill" : "circle")
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .accessibilityAddTraits(comparison == scenario ? .isSelected : [])
        .accessibilityValue(comparison == scenario ? Text("Selectat") : Text("Neselectat"))
        .accessibilityIdentifier(id)
    }

    @ViewBuilder private func report(_ result: Preview.Result) -> some View {
        Section("Acoperire") {
            if !result.coverageComplete {
                Text("Evaluare incompletă. Lipsa unui rezultat nu înseamnă că o combinație este sigură.")
            }
            if result.rows.isEmpty {
                Text("Nu există nicio pereche distinctă de substanțe care să poată fi evaluată.")
            }
            ForEach(result.unmapped, id: \.self) { product in
                LabeledContent("Mapare neconfirmată", value: product.rawValue)
            }
            ForEach(result.duplicateIngredients, id: \.self) { ingredient in
                LabeledContent("Substanță repetată", value: ingredient.rawValue)
            }
            LabeledContent("Sursă fictivă", value: Preview.source)
            LabeledContent("Versiune", value: Preview.fixtureVersion)
        }
        ForEach(result.rows) { row in
            Section {
                Text(verbatim: row.pair.first.rawValue + " + " + row.pair.second.rawValue)
                    .font(.headline)
                switch row.sourceDifference {
                case .reportedVersusNoRecord:
                    Label("Sursele fictive raportează diferit", systemImage: "exclamationmark.triangle")
                        .accessibilityIdentifier("synthetic-interaction-comparison")
                    Text("O sursă raportează un exemplu, iar cealaltă nu are o înregistrare pentru perechea evaluată.")
                        .font(.footnote)
                case .differingReportedBands:
                    Label("Categoriile raportate diferă", systemImage: "exclamationmark.triangle")
                        .accessibilityIdentifier("synthetic-interaction-differing-bands")
                    Text("Ambele surse fictive au o înregistrare pentru pereche. Categoriile sunt afișate separat.")
                        .font(.footnote)
                case .none:
                    EmptyView()
                }
                ForEach(row.sources) { assessment in
                    VStack(alignment: .leading, spacing: 8) {
                        if row.sources.count > 1 {
                            Text(verbatim: assessment.source).font(.subheadline)
                            Text(verbatim: assessment.version).font(.caption).foregroundStyle(.secondary)
                        }
                        assessmentRow(assessment)
                    }
                }
            }
        }
    }

    @ViewBuilder private func assessmentRow(_ assessment: Preview.SourceAssessment) -> some View {
        switch assessment.coverage {
        case .reported(let evidence):
            Label("Înregistrare fictivă raportată", systemImage: "doc.text")
                .accessibilityIdentifier("synthetic-interaction-reported")
            LabeledContent("Categorie fictivă", value: evidence.reportedBand)
            DisclosureGroup("Dovezi demonstrative") {
                Text(verbatim: evidence.title)
                Text(verbatim: evidence.summary)
                LabeledContent("Sursă", value: evidence.source)
                LabeledContent("Versiune", value: evidence.version)
            }
        case .coveredNoRecord:
            Label("Nicio înregistrare în sursa fictivă evaluată", systemImage: "doc")
        case .notEvaluated:
            Label("Pereche neevaluată de sursa fictivă", systemImage: "questionmark.circle")
        }
    }

}
#endif
