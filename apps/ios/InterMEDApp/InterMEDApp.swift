import InterMEDCore
import SwiftUI

@main
struct InterMEDApp: App {
    var body: some Scene {
        WindowGroup {
            InterMEDHome()
        }
    }
}

@MainActor
private struct InterMEDHome: View {
    @State private var catalogue = NativeReferenceState()
    @State private var query = ""
    @State private var route: [String] = []
    @State private var confirmsRecentClear = false
    @State private var confirmsDemoChange = false

    var body: some View {
        TabView {
            catalogueTab
                .tabItem { Label("Catalog", systemImage: "magnifyingglass") }
            favoritesTab
                .tabItem { Label("Favorite", systemImage: "star") }
            settingsTab
                .tabItem { Label("Stare și setări", systemImage: "gearshape") }
        }
        .task { catalogue.openPreferences() }
        .alert("Preferințele locale nu sunt disponibile", isPresented: $catalogue.showsPreferencesError) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Modificarea nu a fost salvată. Încearcă din nou după ce deblochezi dispozitivul sau verifici spațiul disponibil.")
        }
    }

    private var catalogueTab: some View {
        NavigationStack(path: $route) {
            List {
                statusSection
                if let snapshot = catalogue.snapshot {
                    resultsSection(snapshot)
                } else {
                    ContentUnavailableView(
                        "Niciun catalog disponibil",
                        systemImage: "books.vertical",
                        description: Text("Deschide Stare și setări pentru a încerca datele demonstrative din această versiune.")
                    )
                }
            }
            .navigationTitle("Medicamente")
            .searchable(text: $query, prompt: "Denumire, substanță, CIM sau ATC")
            .navigationDestination(for: String.self) { id in
                if let medicine = catalogue.snapshot?.medicine(id) {
                    detail(medicine)
                } else {
                    ContentUnavailableView("Produs indisponibil", systemImage: "doc.questionmark")
                }
            }
            .onChange(of: query) { _, value in catalogue.search(value) }
        }
    }

    private var statusSection: some View {
        Section {
            Label("Versiune de dezvoltare. Nu pentru uz clinic.", systemImage: "info.circle")
                .font(.footnote)
                .foregroundStyle(.secondary)
            if let snapshot = catalogue.snapshot {
                LabeledContent("Catalog", value: snapshot.version)
                Label("Date demonstrative, disponibile offline", systemImage: "internaldrive")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder
    private func resultsSection(_ snapshot: NativeCatalogueSnapshot) -> some View {
        if CatalogueSearchIndex.normalize(query).isEmpty {
            let recent = catalogue.preferences.visibleRecents(at: .now)
            if recent.isEmpty {
                Section {
                    Text("Caută după denumire sau substanță activă. Niciun produs nu este selectat automat.")
                        .foregroundStyle(.secondary)
                }
            } else {
                Section("Căutări recente") {
                    ForEach(recent) { item in
                        Button {
                            query = item.query
                        } label: {
                            Label {
                                Text(verbatim: item.query)
                            } icon: {
                                Image(systemName: "clock")
                            }
                        }
                    }
                }
            }
        } else if let results = catalogue.results {
            if results.matches.isEmpty {
                ContentUnavailableView.search(text: query)
            } else {
                Section {
                    ForEach(results.matches, id: \.productID) { match in
                        if let medicine = snapshot.medicine(match.productID) {
                            Button {
                                catalogue.recordOpenedSearch(query)
                                route.append(medicine.id)
                            } label: {
                                HStack(alignment: .firstTextBaseline, spacing: 12) {
                                    medicineRow(medicine)
                                    Spacer(minLength: 0)
                                    Image(systemName: "chevron.forward")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                        .accessibilityHidden(true)
                                }
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("catalogue-product-" + medicine.id)
                        }
                    }
                } header: {
                    if results.truncated {
                        Text("Se afișează \(results.matches.count) din \(results.total). Restrânge căutarea.")
                    } else {
                        Text("Rezultate (\(results.total))")
                    }
                }
            }
        }
    }

    private func medicineRow(_ medicine: NativeMedicine) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: medicine.name)
                .font(.headline)
                .foregroundStyle(.primary)
            if let details = medicine.rowDescription {
                Text(verbatim: details)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    private func detail(_ medicine: NativeMedicine) -> some View {
        List {
            Section("Identitate") {
                Text(verbatim: medicine.name)
                    .font(.title2.bold())
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("medication-detail-name")
                detailValue("Substanță activă", medicine.ingredient)
                detailValue("Concentrație", medicine.strength)
                detailValue("Formă farmaceutică", medicine.form)
                detailValue("CIM", medicine.cim)
                detailValue("ATC", medicine.atc)
                detailValue("Producător", medicine.manufacturer)
            }
            Section("Sursă") {
                detailValue("Catalog", catalogue.snapshot?.version)
                LabeledContent("Sursă", value: "Date fictive InterMED")
                Label("Nu pentru uz clinic", systemImage: "info.circle")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Fișa medicamentului")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                let saved = catalogue.preferences.isFavorite(medicine.id)
                Button {
                    catalogue.setFavorite(medicine, saved: !saved)
                } label: {
                    Label(saved ? "Elimină din Favorite" : "Adaugă la Favorite", systemImage: saved ? "star.fill" : "star")
                }
                .disabled(!catalogue.canSavePreferences)
                .accessibilityIdentifier("toggle-medication-favorite")
            }
        }
    }

    private func detailValue(_ title: LocalizedStringKey, _ value: String?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
            if let value { Text(verbatim: value) }
            else { Text("Nu este furnizat de sursă").foregroundStyle(.secondary) }
        }
        .accessibilityElement(children: .combine)
    }

    private var favoritesTab: some View {
        NavigationStack {
            List {
                if catalogue.preferences.favorites.isEmpty {
                    ContentUnavailableView(
                        "Niciun favorit",
                        systemImage: "star",
                        description: Text("Poți salva un medicament din fișa lui.")
                    )
                }
                ForEach(catalogue.preferences.favorites) { favorite in
                    if let medicine = catalogue.snapshot?.medicine(favorite.productID) {
                        NavigationLink {
                            detail(medicine)
                        } label: {
                            medicineRow(medicine)
                        }
                        .accessibilityIdentifier("favorite-" + favorite.productID)
                    } else {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(verbatim: favorite.commercialName).font(.headline)
                            Text("Disponibilitatea nu poate fi verificată în catalogul local.")
                                .foregroundStyle(.secondary)
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("favorite-" + favorite.productID)
                    }
                }
            }
            .navigationTitle("Favorite")
        }
    }

    private var settingsTab: some View {
        NavigationStack {
            Form {
                Section("Catalog local") {
                    if let snapshot = catalogue.snapshot {
                        LabeledContent("Versiune", value: snapshot.version)
                        Button("Ascunde catalogul demonstrativ") { catalogue.hideDemo() }
                    } else {
                        Button("Deschide catalogul demonstrativ") { confirmsDemoChange = true }
                            .accessibilityIdentifier("open-demo-catalogue")
                    }
                    Text("Catalogul demonstrativ este fictiv. Nu include date de pacienți și nu este potrivit pentru decizii clinice.")
                }
                Section("Confidențialitate") {
                    Text("Favoritele și căutările recente se păstrează pe acest dispozitiv, fără cont.")
                    Button("Șterge căutările recente", role: .destructive) { confirmsRecentClear = true }
                        .disabled(!catalogue.canSavePreferences || catalogue.preferences.visibleRecents(at: .now).isEmpty)
                }
            }
            .navigationTitle("Stare și setări")
            .confirmationDialog("Deschizi datele demonstrative?", isPresented: $confirmsDemoChange) {
                Button("Deschide datele fictive") {
                    catalogue.showDemo()
                    catalogue.search(query)
                }
            }
            .confirmationDialog("Ștergi căutările recente?", isPresented: $confirmsRecentClear) {
                Button("Șterge căutările recente", role: .destructive) { catalogue.clearRecents() }
            }
        }
    }
}
