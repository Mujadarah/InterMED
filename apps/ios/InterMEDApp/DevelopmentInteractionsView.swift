#if DEBUG
import InterMEDCore
import SwiftUI

@MainActor
struct DevelopmentInteractionsView: View {
    private typealias Preview = SyntheticInteractionPreview
    @State private var products: Set<Preview.Product> = []
    @State private var result: Preview.Result?
    @State private var optedIn = false

    var body: some View {
        Form {
            Section {
                Label("Exemple fictive. Nu pentru uz clinic.", systemImage: "exclamationmark.triangle")
                Text("Previzualizarea nu verifică medicamente reale și nu recomandă tratamente.")
                    .foregroundStyle(.secondary)
                Button {
                    if optedIn {
                        products.removeAll()
                        result = nil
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
                    ForEach(Preview.Product.allCases, id: \.self) { product in
                        Button {
                            if !products.insert(product).inserted { products.remove(product) }
                            result = nil
                        } label: {
                            Label(product.rawValue, systemImage: products.contains(product) ? "checkmark.circle.fill" : "circle")
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                        .accessibilityAddTraits(products.contains(product) ? .isSelected : [])
                        .accessibilityIdentifier("interaction-product-" + product.rawValue)
                    }
                    Button("Verifică exemplele") { result = Preview.evaluate(products) }
                        .disabled(products.isEmpty)
                        .accessibilityIdentifier("check-fictional-interactions")
                }
                if let result { report(result) }
            }
        }
        .navigationTitle("Interacțiuni de test")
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
                switch row.coverage {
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
    }
}
#endif
