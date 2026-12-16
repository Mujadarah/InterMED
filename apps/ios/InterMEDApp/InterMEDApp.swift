import InterMEDCore
import SwiftUI
import UniformTypeIdentifiers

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
    @State private var requestsBackupImport = false
    @State private var requestsBackupExport = false
    @State private var exportDocument: InterMEDBackupDocument?
    @State private var restorePreview: NativeFavoritesRestorePreview?
    @State private var backupError = false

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
                            if favorite.commercialName.isEmpty {
                                Text("Medicament din backup").font(.headline)
                                if let reference = favorite.productID.split(separator: "\u{1f}").last {
                                    Text(verbatim: String(reference)).font(.caption)
                                }
                            } else {
                                Text(verbatim: favorite.commercialName).font(.headline)
                            }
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
                Section("Copie de rezervă") {
                    Button("Exportă preferințele", systemImage: "square.and.arrow.up") {
                        do {
                            exportDocument = InterMEDBackupDocument(
                                data: try PreferencesBackup.export(catalogue.preferences, at: .now)
                            )
                            requestsBackupExport = true
                        } catch { backupError = true }
                    }
                    Button("Importă favoritele", systemImage: "square.and.arrow.down") {
                        requestsBackupImport = true
                    }
                    Text("Fișierul exportat include căutările recente. La import se adaugă doar favoritele, fără a le înlocui pe cele existente. Favoritele demonstrative nu sunt exportate.")
                        .font(.footnote)
                }
                .disabled(!catalogue.canSavePreferences)
                #if DEBUG
                Section("Instrumente de dezvoltare") {
                    NavigationLink("Calculatoare de test") { DevelopmentCalculatorsView() }
                    NavigationLink("Interacțiuni de test") { DevelopmentInteractionsView() }
                        .accessibilityIdentifier("open-interaction-preview")
                }
                #endif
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
            .fileExporter(
                isPresented: $requestsBackupExport, document: exportDocument,
                contentType: .json, defaultFilename: "intermed-preferinte.json"
            ) { outcome in
                exportDocument = nil
                if case .failure(let error) = outcome, !isUserCancellation(error) { backupError = true }
            }
            .fileImporter(isPresented: $requestsBackupImport, allowedContentTypes: [.json]) { outcome in
                do {
                    let url = try outcome.get()
                    let scoped = url.startAccessingSecurityScopedResource()
                    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                    let file = try FileHandle(forReadingFrom: url)
                    defer { try? file.close() }
                    var bytes = Data()
                    while let chunk = try file.read(upToCount: 65_536), !chunk.isEmpty {
                        guard chunk.count <= PreferencesBackup.maxBytes - bytes.count else {
                            throw PreferencesBackup.Failure.tooLarge
                        }
                        bytes.append(chunk)
                    }
                    restorePreview = try PreferencesBackup.preview(bytes, current: catalogue.preferences)
                } catch {
                    if !isUserCancellation(error) { backupError = true }
                }
            }
            .alert("Fișierul de preferințe nu a putut fi procesat", isPresented: $backupError) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Verifică dacă fișierul este un backup InterMED valid și are cel mult 1 MB.")
            }
            .sheet(isPresented: Binding(get: { restorePreview != nil }, set: { if !$0 { restorePreview = nil } })) {
                if let preview = restorePreview {
                    NavigationStack {
                        Form {
                            Section("Rezumat") {
                                LabeledContent("Favorite noi", value: String(preview.newCount))
                                LabeledContent("Deja salvate", value: String(preview.existingCount))
                                LabeledContent("Duplicate în fișier", value: String(preview.duplicateCount))
                                LabeledContent("Căutări neimportate", value: String(preview.ignoredRecentSearchCount))
                            }
                            Button("Adaugă favoritele") {
                                catalogue.restoreFavorites(preview)
                                restorePreview = nil
                            }
                            .disabled(preview.newCount == 0)
                        }
                        .navigationTitle("Verifică importul")
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("Anulează") { restorePreview = nil }
                            }
                        }
                    }
                }
            }
            .confirmationDialog("Ștergi căutările recente?", isPresented: $confirmsRecentClear) {
                Button("Șterge căutările recente", role: .destructive) { catalogue.clearRecents() }
            }
        }
    }
}


private struct InterMEDBackupDocument: FileDocument {
    static let readableContentTypes: [UTType] = [.json]
    let data: Data

    init(data: Data) { self.data = data }

    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents,
              data.count <= PreferencesBackup.maxBytes else { throw PreferencesBackup.Failure.tooLarge }
        self.data = data
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

private func isUserCancellation(_ error: Error) -> Bool {
    (error as? CocoaError)?.code == .userCancelled
}
