import Foundation
import InterMEDCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers

@main
struct InterMEDApp: App {
    var body: some Scene {
        WindowGroup {
            InterMEDHome()
        }
    }
}

private struct WrapFlowLayout: Layout {
    var horizontalSpacing: CGFloat = 8
    var verticalSpacing: CGFloat = 6

    private func measuredSize(of subview: Subviews.Element, width: CGFloat) -> CGSize {
        let ideal = subview.sizeThatFits(.unspecified)
        guard width.isFinite else { return ideal }
        return subview.sizeThatFits(ProposedViewSize(width: min(ideal.width, width), height: nil))
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var maxX: CGFloat = 0
        for subview in subviews {
            let size = measuredSize(of: subview, width: width)
            if x > 0, x + size.width > width {
                x = 0
                y += rowHeight + verticalSpacing
                rowHeight = 0
            }
            maxX = max(maxX, x + size.width)
            x += size.width + horizontalSpacing
            rowHeight = max(rowHeight, size.height)
        }
        return CGSize(width: proposal.width ?? maxX, height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0
        for subview in subviews {
            let size = measuredSize(of: subview, width: bounds.width)
            if x > bounds.minX, x + size.width > bounds.maxX {
                x = bounds.minX
                y += rowHeight + verticalSpacing
                rowHeight = 0
            }
            subview.place(at: CGPoint(x: x, y: y), anchor: .topLeading, proposal: ProposedViewSize(size))
            x += size.width + horizontalSpacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}

@MainActor
private struct InterMEDHome: View {
    private enum AppTab: Hashable { case catalogue, favorites, settings }
    private enum SignInField: Hashable { case email(AppTab), code(AppTab) }
    private static let anmdmrNomenclatorURL = OfficialCatalogueSearch.anmdmrNomenclatorURL

    private enum OfficialDocumentKind {
        case professional, patient, other

        var title: LocalizedStringKey {
            switch self {
            case .professional: return "RCP / SmPC"
            case .patient: return "Prospect (PIL)"
            case .other: return "Alte documente de reglementare"
            }
        }

        var systemImage: String {
            switch self {
            case .professional: return "doc.text"
            case .patient: return "person"
            case .other: return "doc"
            }
        }

        var missing: LocalizedStringKey {
            switch self {
            case .professional: return "Catalogul nu oferă un RCP verificat pentru produsul selectat."
            case .patient: return "Catalogul nu oferă un prospect verificat pentru produsul selectat."
            case .other: return "Catalogul nu oferă alte documente verificate pentru produsul selectat."
            }
        }

        var identifier: String {
            switch self {
            case .professional: return "official-document-rcp"
            case .patient: return "official-document-pil"
            case .other: return "official-document-other"
            }
        }
    }

    private struct PendingBackupRestore {
        let filename: String
        let preview: NativeFavoritesRestorePreview
    }

    private struct DocumentLinkRefreshKey: Hashable {
        let deadline: Date?
        let revision: Int
    }

    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var selectedTab: AppTab = .catalogue
    @State private var catalogue = NativeReferenceState()
    @State private var query = ""
    @FocusState private var catalogueSearchFocused: Bool
    @State private var route: [CatalogueProductIdentity] = []
    @State private var removingFavorite: NativeFavorite?
    @State private var confirmsRecentClear = false
    @State private var confirmsLocalClear = false
    @State private var confirmsDemoChange = false
    @State private var requestsBackupImport = false
    @State private var requestsBackupExport = false
    @State private var exportDocument: InterMEDBackupDocument?
    @State private var pendingRestore: PendingBackupRestore?
    @State private var emptyBackup = false
    @State private var backupError = false
    @State private var restoreResult: NativeFavoritesRestorePreview.RestoreResult?
    @State private var copiedCIMProductID: String?
    @State private var capturedDocumentOpen: String?
    @State private var documentLinkClockRevision = 0
    @FocusState private var signInFocus: SignInField?
    @State private var restoreSignInFocus = false
    @State private var activeCatalogueFilterDimension: CatalogueFilterDimension?
    @State private var accessibilityFiltersExpanded = false

    var body: some View {
        TabView(selection: $selectedTab) {
            catalogueTab
                .tag(AppTab.catalogue)
                .tabItem { Label("Catalog", systemImage: "magnifyingglass") }
            favoritesTab
                .tag(AppTab.favorites)
                .tabItem { Label("Favorite", systemImage: "star") }
            settingsTab
                .tag(AppTab.settings)
                .tabItem { Label("Stare și setări", systemImage: "gearshape") }
        }
        .disabled(catalogue.localDataIsClearing)
        .onChange(of: selectedTab) { _, tab in
            if tab != .catalogue { catalogueSearchFocused = false }
            signInFocus = nil
            restoreSignInFocus = false
        }
        .onChange(of: settledSignIn) { _, completion in
            guard completion != nil, restoreSignInFocus else { return }
            restoreSignInFocus = false
            guard scenePhase == .active, !catalogue.hasPrivateSession, !catalogueSearchFocused,
                  selectedTab == .settings || (selectedTab == .catalogue && route.isEmpty && catalogue.snapshot == nil)
            else { return }
            signInFocus = catalogue.signIn.sentAddress == nil ? .email(selectedTab) : .code(selectedTab)
        }
        .task {
            catalogue.openPreferences()
            await catalogue.openOfficial { query }
            catalogue.search(query)
        }
        .task(id: catalogue.catalogueDeadline) {
            guard let deadline = catalogue.catalogueDeadline else { return }
            do { try await Task.sleep(for: .seconds(max(0, deadline.timeIntervalSinceNow))) }
            catch { return }
            await catalogue.clearExpiredCatalogue(query: query)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { restoreSignInFocus = false }
            if phase == .active { Task { await catalogue.clearExpiredCatalogue(query: query) } }
        }
        .onChange(of: catalogue.snapshot?.accessRevision) { _, _ in
            activeCatalogueFilterDimension = nil
        }
        .sheet(isPresented: $confirmsLocalClear) {
            NavigationStack {
                Form {
                    Section {
                        Text("Se șterg catalogul descărcat, favoritele și căutările recente de pe acest dispozitiv. Fișierele exportate nu sunt afectate.")
                    }
                    Section {
                        Button("Șterge datele de pe dispozitiv", role: .destructive) {
                            confirmsLocalClear = false
                            Task {
                                if await catalogue.clearLocalData() {
                                    query = ""
                                    route.removeAll()
                                    restoreResult = nil
                                    emptyBackup = false
                                }
                            }
                        }
                        .accessibilityIdentifier("confirm-local-data-reset")
                    }
                }
                .navigationTitle("Ștergi datele locale?")
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Anulează") { confirmsLocalClear = false }
                            .accessibilityIdentifier("cancel-local-data-reset")
                    }
                }
            }
        }
        .sheet(item: $activeCatalogueFilterDimension) { dimension in
            if let snapshot = catalogue.snapshot {
                CatalogueFilterDimensionSheet(
                    snapshot: snapshot,
                    dimension: dimension,
                    query: query,
                    accessIsCurrent: {
                        catalogue.snapshot?.accessRevision == snapshot.accessRevision
                            && catalogue.snapshot?.isCurrentlyAccessible == true
                    },
                    filters: Binding(
                        get: { catalogue.searchFilters },
                        set: {
                            catalogue.updateSearchFilters($0, query: query,
                                                          sourceAccessRevision: snapshot.accessRevision)
                        }
                    )
                )
            }
        }
        .sheet(item: $removingFavorite) { favorite in
            NavigationStack {
                Form {
                    Section {
                        Text("Se elimină doar din lista de pe acest dispozitiv.")
                        if !favorite.commercialName.isEmpty { Text(verbatim: favorite.commercialName) }
                    }
                    Section {
                        Button("Elimină din Favorite", role: .destructive) {
                            removingFavorite = nil
                            catalogue.removeFavorite(favorite)
                        }
                        .accessibilityIdentifier("confirm-favorite-removal")
                    }
                }
                .navigationTitle("Elimini favoritul?")
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Anulează") { removingFavorite = nil }
                            .accessibilityIdentifier("cancel-favorite-removal")
                    }
                }
            }
        }
        .alert("Accesul privat la catalog nu a putut fi confirmat", isPresented: $catalogue.showsCatalogueAuthError) {
            Button("OK", role: .cancel) {}
        } message: {
            if catalogue.signIn.needsFreshCode {
                Text("Verificarea nu s-a încheiat. Solicită un cod nou.")
            } else {
                Text("Verifică adresa, codul și conexiunea, apoi încearcă din nou.")
            }
        }
        .alert("Codul nu a putut fi trimis", isPresented: $catalogue.showsCatalogueCodeRequestError) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Verifică adresa și conexiunea, apoi solicită un cod nou.")
        }
        .alert("Preferințele locale nu sunt disponibile", isPresented: $catalogue.showsPreferencesError) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Modificarea nu a fost salvată. Încearcă din nou după ce deblochezi dispozitivul sau verifici spațiul disponibil.")
        }
    }

    private var catalogueTab: some View {
        NavigationStack(path: $route) {
            searchableCatalogueList
                .navigationTitle("Medicamente")
                .navigationBarTitleDisplayMode(
                    prioritizeSignInInput(in: .catalogue) || catalogueSearchFocused || !query.isEmpty ? .inline : .automatic
                )
                .navigationDestination(for: CatalogueProductIdentity.self) { routeID in
                    let id = routeID.rawValue
                    if let medicine = catalogue.snapshot?.medicine(id) {
                        detail(medicine, clockRevision: documentLinkClockRevision)
                    } else {
                        unavailableCatalogueDetail(hasSnapshot: catalogue.snapshot != nil)
                    }
                }
                .onChange(of: query) { _, value in catalogue.search(value) }
        }
    }

    private var filterChipsScrollWithCatalogue: Bool {
        dynamicTypeSize.isAccessibilitySize
    }

    private func prioritizeSignInInput(in tab: AppTab) -> Bool {
        dynamicTypeSize.isAccessibilitySize && showsSignInPrimaryAction(in: tab)
    }

    private var searchableCatalogueList: some View {
        // Search stays in the catalogue layout instead of entering a system
        // search presentation that can cover tab navigation on iPhone.
        VStack(spacing: 0) {
            if !dynamicTypeSize.isAccessibilitySize {
                compactDevelopmentWarning
            } else {
                persistentAccessibilityWarning
            }
            if catalogue.snapshot != nil {
                VStack(spacing: 6) {
                    HStack(spacing: 10) {
                        Image(systemName: "magnifyingglass")
                            .foregroundStyle(.secondary)
                            .accessibilityHidden(true)
                        TextField("Denumire, DCI, concentrație, formă, CIM", text: $query)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.search)
                            .focused($catalogueSearchFocused)
                            .onSubmit { catalogueSearchFocused = false }
                            .accessibilityLabel("Caută în catalog")
                            .accessibilityIdentifier("catalogue-search")
                        if !query.isEmpty {
                            Button {
                                query = ""
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .foregroundStyle(.secondary)
                                    .frame(minWidth: 44, minHeight: 44)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Șterge căutarea")
                        }
                    }
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))

                    if !filterChipsScrollWithCatalogue {
                        catalogueFilterChips
                            .padding(.horizontal, 4)
                    }
                }
                .padding(.horizontal)
                .padding(.top, 2)
                .padding(.bottom, 6)
            }
            catalogueList.scrollDismissesKeyboard(.interactively)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            signInPrimaryAction(in: .catalogue)
        }
    }

    private var developmentWarningText: String {
        catalogue.snapshot?.isDemo == true
            ? "Date demonstrative. Nu pentru uz clinic."
            : "Versiune de dezvoltare. Nu pentru uz clinic."
    }

    private var persistentAccessibilityWarning: some View {
        // One text carries the icon and the exact warning so the visible
        // wording and the accessibility label cannot diverge.
        (Text(Image(systemName: "exclamationmark.triangle.fill")).foregroundStyle(.orange)
            + Text(verbatim: " " + developmentWarningText))
            .font(.caption.weight(.semibold))
            .foregroundStyle(.primary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal)
            .padding(.vertical, 2)
            .accessibilityLabel(Text(developmentWarningText))
        .accessibilityIdentifier("catalogue-persistent-accessibility-warning")
    }

    private var compactDevelopmentWarning: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.caption.weight(.medium))
                .foregroundStyle(.orange)
                .accessibilityHidden(true)
            Text(developmentWarningText)
                .font(.caption.weight(.medium))
                .foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal)
        .padding(.top, 2)
        .padding(.bottom, 4)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("catalogue-development-warning")
    }

    private var catalogueFilterChips: some View {
        WrapFlowLayout(horizontalSpacing: 6, verticalSpacing: 6) {
            ForEach(CatalogueFilterDimension.allCases) { dimension in
                catalogueFilterChip(dimension)
            }
            if !filterChipsScrollWithCatalogue && !catalogue.searchFilters.isEmpty {
                clearAllFiltersButton
            }
        }
    }

    private var clearAllFiltersButton: some View {
        Button {
            catalogue.clearSearchFilters(query: query)
        } label: {
            Text("Șterge tot")
                .font(.footnote.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 10)
                .frame(minHeight: 44)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("clear-catalogue-filters")
        .accessibilityLabel("Șterge toate filtrele")
    }

    private func catalogueFilterChip(_ dimension: CatalogueFilterDimension) -> some View {
        let selected = catalogue.searchFilters.value(for: dimension)
        let missing = catalogue.snapshot.map {
            catalogue.searchFilters.missingSelections(in: $0.filterFacets).contains(dimension)
        } == true
        let zeroMatchSelection = selected != nil && !catalogue.isSearching && catalogue.results?.total == 0
        let warned = missing || zeroMatchSelection
        return HStack(spacing: 0) {
            Button {
                catalogueSearchFocused = false
                activeCatalogueFilterDimension = dimension
            } label: {
                HStack(spacing: 4) {
                    let titleText = Text(filterDimensionTitle(dimension))
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(selected == nil ? .secondary : .primary)
                    let selectedText = Text(verbatim: selected.map { " " + $0 } ?? "")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.primary)
                    (titleText + selectedText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    if warned {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.caption)
                            .foregroundStyle(.orange)
                            .accessibilityHidden(true)
                    }
                }
                .padding(.leading, 10)
                .padding(.trailing, selected == nil ? 10 : 2)
                .padding(.vertical, 8)
                .frame(minWidth: 44, minHeight: 44)
                .frame(maxWidth: 280, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("catalogue-filter-open-\(dimension.rawValue)")
            .accessibilityLabel("Filtru \(filterDimensionTitle(dimension))")
            .accessibilityValue(selected ?? "Nicio valoare selectată")
            .accessibilityHint(catalogueFilterChipHint(missing: missing, zeroMatchSelection: zeroMatchSelection))
            if selected != nil {
                Button {
                    var next = catalogue.searchFilters
                    next.set(nil, for: dimension)
                    catalogue.updateSearchFilters(next, query: query)
                } label: {
                    // Accessibility sizes get a 48 pt minimum target; the frame can still grow.
                    Image(systemName: "xmark.circle.fill")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .frame(minWidth: clearFilterTargetSize, minHeight: clearFilterTargetSize)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Șterge filtrul \(filterDimensionTitle(dimension))")
                .accessibilityIdentifier("catalogue-filter-clear-\(dimension.rawValue)")
            }
        }
        .background(
            selected == nil
                ? Color(uiColor: .secondarySystemBackground)
                : warned ? Color.orange.opacity(0.18) : Color.accentColor.opacity(0.16),
            in: Capsule()
        )
    }

    private var clearFilterTargetSize: CGFloat {
        dynamicTypeSize.isAccessibilitySize ? 48 : 44
    }

    private func catalogueFilterChipHint(missing: Bool, zeroMatchSelection: Bool) -> String {
        if missing {
            return "Valoarea nu există în catalogul curent. Rămâne activă până o elimini explicit."
        }
        if zeroMatchSelection {
            return "Combinația de căutare și filtre nu are rezultate. Valoarea rămâne activă până o elimini explicit."
        }
        return "Deschide valorile exacte disponibile"
    }

    private var catalogueList: some View {
        List {
            if filterChipsScrollWithCatalogue, catalogue.snapshot != nil {
                Section {
                    accessibilityFiltersToggle
                    if accessibilityFiltersExpanded {
                        // Reset sits next to the control that owns the filters, ahead of
                        // the reflowed chips, so it stays reachable above the tab bar.
                        if !catalogue.searchFilters.isEmpty {
                            clearAllFiltersButton
                                .listRowSeparator(.hidden)
                        }
                        catalogueFilterChips
                            .padding(.horizontal, 4)
                            .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 4, trailing: 16))
                            .listRowSeparator(.hidden)
                            .listRowBackground(Color.clear)
                    }
                }
            }
            statusSection(lookup: !healthyLookupStatusFollowsResults && !degradedLookupStatusFollowsFirstResult)
            if let snapshot = catalogue.snapshot {
                resultsSection(snapshot)
                if healthyLookupStatusFollowsResults {
                    statusSection(lookup: true, missingFilters: false)
                }
            } else if catalogue.catalogueIsUpdating {
                ProgressView(catalogue.catalogueLoadingTitle)
                    .accessibilityIdentifier("official-catalogue-loading")
            } else if catalogue.canSignInForCatalogue && !catalogue.hasPrivateSession {
                Section {
                    if prioritizeSignInInput(in: .catalogue) {
                        privateCatalogueSignInFields(in: .catalogue)
                        Text("Niciun catalog disponibil")
                            .foregroundStyle(.secondary)
                        Text("Folosește adresa autorizată pentru InterMED. Nu ai nevoie de un cont la ANMDMR, sursa catalogului.")
                    } else {
                        Text("Niciun catalog disponibil")
                            .foregroundStyle(.secondary)
                        Text("Folosește adresa autorizată pentru InterMED. Nu ai nevoie de un cont la ANMDMR, sursa catalogului.")
                        privateCatalogueSignInFields(in: .catalogue)
                    }
                } header: {
                    Text("Conectează-te la InterMED")
                        .accessibilityIdentifier("catalogue-sign-in-heading")
                }
            } else if catalogue.hasCatalogueGrant {
                Section {
                    Text("Nu s-a putut deschide un catalog verificat.")
                    Button("Reîncearcă descărcarea") { refreshCatalogue() }
                        .accessibilityIdentifier("retry-official-catalogue")
                }
            } else {
                ContentUnavailableView(
                    "Niciun catalog disponibil",
                    systemImage: "books.vertical",
                    description: Text("Catalogul oficial nu este disponibil pentru această sesiune.")
                )
            }
        }
        .accessibilityIdentifier("catalogue-list")
    }

    private func refreshCatalogue() {
        Task {
            await catalogue.refreshOfficial(query: query)
            catalogue.search(query)
        }
    }

    private func missingFilterSummary(in snapshot: NativeCatalogueSnapshot) -> String? {
        let missing = catalogue.searchFilters.missingSelections(in: snapshot.filterFacets)
        guard !missing.isEmpty else { return nil }
        return missing.compactMap { dimension in
            catalogue.searchFilters.value(for: dimension).map {
                filterDimensionTitle(dimension) + ": " + $0
            }
        }.joined(separator: " · ")
    }

    private func filterDimensionTitle(_ dimension: CatalogueFilterDimension) -> String {
        switch dimension {
        case .activeSubstance: return "DCI"
        case .strength: return "Concentrație"
        case .form: return "Formă farmaceutică"
        }
    }

    private func publicationText(_ field: CatalogueDisplayField) -> String {
        switch field {
        case .present(let text): return text
        case .missing: return "indisponibilă"
        case .unknown: return "necunoscută conform sursei"
        }
    }

    private func publicationDetails(_ approved: NativeApprovedCatalogue) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: "Publicat de InterMED: " + publicationText(approved.publication.publishedAt))
            Text(verbatim: "Versiune: " + approved.manifest.version)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func lookupStatus(_ approved: NativeApprovedCatalogue) -> some View {
        let sourceDate = publicationText(approved.publication.upstreamPublishedAt)
        // Status only: the nonclinical warning has its own dedicated element.
        var lines = ["Catalog local verificat", "Data publicării la sursă: " + sourceDate]
        if approved.recoveredPrevious {
            lines.append("A fost recuperată copia locală anterioară.")
        }
        if catalogue.isRefreshingCatalogue {
            lines.append("Se verifică actualizările")
        } else if catalogue.showingRetainedCatalogue {
            lines.append("Actualizarea nu a putut fi verificată. Se afișează copia locală verificată.")
        }
        return DisclosureGroup {
            publicationDetails(approved)
        } label: {
            Text(verbatim: lines.joined(separator: "\n"))
                .font(.footnote.weight(.medium))
                .foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityLabel(Text(verbatim: lines.joined(separator: " ")))
        }
        .font(.footnote)
        .accessibilityIdentifier("catalogue-status-disclosure")
    }

    private var activeCatalogueFilterSummary: String {
        let count = CatalogueFilterDimension.allCases.filter { catalogue.searchFilters.value(for: $0) != nil }.count
        switch count {
        case 0: return "Niciun filtru activ"
        case 1: return "1 filtru activ"
        default: return "\(count) filtre active"
        }
    }

    // At accessibility sizes one control discloses the existing filter chips
    // so results are not pushed out of the first viewport.
    private var accessibilityFiltersToggle: some View {
        Button {
            catalogueSearchFocused = false
            accessibilityFiltersExpanded.toggle()
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                // The count is shown only when filters are active so the idle
                // control stays on one line and results keep the space.
                (Text("Filtre").fontWeight(.semibold)
                    + Text(verbatim: catalogue.searchFilters.isEmpty ? "" : " · " + activeCatalogueFilterSummary)
                        .foregroundStyle(.secondary))
                    .font(.footnote)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Image(systemName: accessibilityFiltersExpanded ? "chevron.up" : "chevron.down")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Filtre")
        .accessibilityValue(activeCatalogueFilterSummary)
        .accessibilityHint(accessibilityFiltersExpanded
            ? "Filtrele sunt afișate. Apasă pentru a le ascunde."
            : "Filtrele sunt ascunse. Apasă pentru a afișa filtrele și valorile selectate.")
        .accessibilityIdentifier("catalogue-filters-toggle")
    }

    // Only a healthy loaded status may follow the results; recovery, refresh
    // and retained-copy states stay ahead of them.
    private var healthyLookupStatusFollowsResults: Bool {
        guard dynamicTypeSize.isAccessibilitySize, let approved = catalogue.snapshot?.approved else { return false }
        return !approved.recoveredPrevious && !catalogue.isRefreshingCatalogue && !catalogue.showingRetainedCatalogue
    }

    // A recovered or retained copy is still searchable: with matches its full
    // status follows the first result instead of pushing every row off screen.
    // Without matches, and while refreshing, it stays ahead of the results.
    private var degradedLookupStatusFollowsFirstResult: Bool {
        guard dynamicTypeSize.isAccessibilitySize, let approved = catalogue.snapshot?.approved,
              !catalogue.isRefreshingCatalogue,
              approved.recoveredPrevious || catalogue.showingRetainedCatalogue,
              !CatalogueSearchIndex.normalize(query).isEmpty || !catalogue.searchFilters.isEmpty
        else { return false }
        return catalogue.results?.matches.isEmpty == false
    }

    private func statusSection(lookup: Bool, missingFilters: Bool = true) -> some View {
        Section {
            if let snapshot = catalogue.snapshot, snapshot.isCurrentlyAccessible {
                // The persistent development warning already identifies demo data.
                if lookup, let approved = snapshot.approved {
                    lookupStatus(approved)
                }
                if missingFilters, let missing = missingFilterSummary(in: snapshot) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Filtru indisponibil în catalogul curent: \(missing)")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .accessibilityIdentifier("catalogue-filter-unavailable")
                        Text("Rezultatele nu sunt extinse automat. Alege o valoare din catalog sau șterge filtrele.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    @ViewBuilder
    private func resultsSection(_ snapshot: NativeCatalogueSnapshot) -> some View {
        let queryIsEmpty = CatalogueSearchIndex.normalize(query).isEmpty
        let filtersActive = !catalogue.searchFilters.isEmpty
        if queryIsEmpty && !filtersActive {
            let recent = catalogue.preferences.visibleRecents(at: .now)
            if recent.isEmpty {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Caută după denumire, substanță activă sau prezentare completă. Niciun produs nu este selectat automat.")
                            .foregroundStyle(.secondary)
                        Text("Exemplu: Amoxicilină 500 mg comprimate")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.primary)
                        Text("Poți include concentrația și forma; rezultatele depind de catalogul local.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("catalogue-search-help")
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
        } else if catalogue.isSearching {
            ProgressView("Se caută în catalog")
        } else if let results = catalogue.results {
            if results.matches.isEmpty {
                if filtersActive {
                    ContentUnavailableView {
                        Label("Niciun rezultat", systemImage: "magnifyingglass")
                    } description: {
                        Text(queryIsEmpty
                             ? "Niciun produs nu corespunde filtrelor selectate."
                             : "Niciun produs nu corespunde căutării și filtrelor selectate.")
                            .accessibilityIdentifier("catalogue-filtered-empty")
                    } actions: {
                        if !queryIsEmpty {
                            Button("Modifică căutarea") {
                                catalogueSearchFocused = true
                            }
                            .accessibilityIdentifier("edit-catalogue-query-empty")
                        }
                        Button("Șterge filtrele") {
                            catalogue.clearSearchFilters(query: query)
                        }
                        .accessibilityIdentifier("clear-catalogue-filters-empty")
                    }
                } else {
                    ContentUnavailableView.search(text: query)
                }
            } else {
                let medicines = results.matches.compactMap { snapshot.medicine($0.productID) }
                let references = rowReferences(for: medicines)
                Section {
                    ForEach(medicines, id: \.rowIdentity) { medicine in
                        Button {
                            catalogueSearchFocused = false
                            catalogue.recordOpenedSearch(query)
                            route.append(.init(medicine.id))
                        } label: {
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                medicineRow(medicine, reference: references[medicine.rowIdentity])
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
                        if degradedLookupStatusFollowsFirstResult,
                           medicine.rowIdentity == medicines.first?.rowIdentity,
                           let approved = snapshot.approved {
                            lookupStatus(approved)
                        }
                    }
                } header: {
                    if results.truncated {
                        if filtersActive {
                            Text("Se afișează \(results.matches.count) din \(results.total). Restrânge căutarea sau filtrele.")
                        } else {
                            Text("Se afișează \(results.matches.count) din \(results.total). Restrânge căutarea.")
                        }
                    } else {
                        Text("Rezultate (\(results.total))")
                    }
                }
            }
        }
    }

    private func rowReferences(for medicines: [NativeMedicine]) -> [CatalogueProductIdentity: CatalogueRowReferences.Label] {
        let labels = CatalogueRowReferences.labels(medicines.map { medicine in
            let substanceAndForm = [nonEmpty(medicine.ingredient), nonEmpty(medicine.form)].compactMap { $0 }
                .joined(separator: " · ")
            return .init(productID: medicine.id,
                         visibleText: [medicineRowTitle(medicine), substanceAndForm,
                                       rowRequiredFieldText("Ambalaj", state: medicine.fieldState["pack"]),
                                       rowCIMFieldText(state: medicine.fieldState["cim"], fallbackValue: medicine.cim)],
                         sourceReference: medicine.sourceRecord)
        })
        return Dictionary(uniqueKeysWithValues: zip(medicines.map(\.rowIdentity), labels))
    }

    private func medicineRow(_ medicine: NativeMedicine, reference: CatalogueRowReferences.Label?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: medicineRowTitle(medicine))
                .font(.headline)
                .foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
            let substanceAndForm = [nonEmpty(medicine.ingredient), nonEmpty(medicine.form)].compactMap { $0 }
            if !substanceAndForm.isEmpty {
                Text(verbatim: substanceAndForm.joined(separator: " · "))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(verbatim: rowRequiredFieldText("Ambalaj", state: medicine.fieldState["pack"]))
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
            Text(verbatim: rowCIMFieldText(state: medicine.fieldState["cim"], fallbackValue: medicine.cim))
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
            if let source = reference?.source {
                Text("Referință sursă: \(source)")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let exact = reference?.exact {
                Text("ID produs: \(exact)")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(medicineRowAccessibilityLabel(medicine, reference: reference))
    }

    private func medicineRowTitle(_ medicine: NativeMedicine) -> String {
        guard let strength = nonEmpty(medicine.strength),
              CatalogueStrengthPresentation.shouldDisplayStrengthSeparately(sourceName: medicine.name,
                                                                            exactStrength: strength) else {
            return medicine.name
        }
        return medicine.name + " · " + strength
    }

    private func rowRequiredFieldText(_ label: String, state: CatalogueDisplayField?, fallbackValue: String? = nil) -> String {
        if let value = state?.value ?? fallbackValue, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return value
        }
        if case .unknown? = state { return "\(label) necunoscut conform sursei" }
        return "\(label) indisponibil în catalogul local"
    }

    private func rowCIMFieldText(state: CatalogueDisplayField?, fallbackValue: String?) -> String {
        if let value = state?.value ?? fallbackValue, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return "CIM: " + value
        }
        if case .unknown? = state { return "CIM necunoscut conform sursei" }
        return "CIM indisponibil în catalogul local"
    }

    private func medicineRowAccessibilityLabel(_ medicine: NativeMedicine,
                                               reference: CatalogueRowReferences.Label?) -> String {
        var parts = [medicine.name]
        if let strength = nonEmpty(medicine.strength),
           CatalogueStrengthPresentation.shouldDisplayStrengthSeparately(sourceName: medicine.name,
                                                                         exactStrength: strength) {
            parts.append("Concentrație: \(strength)")
        }
        if let ingredient = nonEmpty(medicine.ingredient) { parts.append("DCI: \(ingredient)") }
        if let form = nonEmpty(medicine.form) { parts.append("Formă farmaceutică: \(form)") }
        parts.append(rowRequiredFieldText("Ambalaj", state: medicine.fieldState["pack"]))
        parts.append(rowCIMFieldText(state: medicine.fieldState["cim"], fallbackValue: medicine.cim))
        if let source = reference?.source { parts.append("Referință sursă: \(source)") }
        if let exact = reference?.exact { parts.append("ID produs: \(exact)") }
        return parts.joined(separator: ", ")
    }

    private func unavailableCatalogueDetail(hasSnapshot: Bool) -> some View {
        ContentUnavailableView {
            Label("Produs indisponibil", systemImage: "doc.questionmark")
        } description: {
            if hasSnapshot {
                Text("Produsul nu apare în catalogul local curent. Revino la căutare.")
                    .accessibilityIdentifier("detail-product-not-in-catalogue")
            } else {
                Text("Nu există un catalog local disponibil pentru a deschide această fișă.")
                    .accessibilityIdentifier("detail-no-local-catalogue")
            }
        } actions: {
            if !hasSnapshot {
                Button("Stare și setări") { selectedTab = .settings }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("open-settings-from-unavailable-detail")
            }
        }
        .navigationTitle("Fișa medicamentului")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func detail(_ medicine: NativeMedicine, clockRevision: Int) -> some View {
        let documentDeadline = nextDirectLinkDeadline(for: medicine)
        let documentRefreshKey = DocumentLinkRefreshKey(deadline: documentDeadline, revision: clockRevision)
        return List {
            Section("Identitate") {
                Text(verbatim: medicine.name)
                    .font(.title2.bold())
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("medication-detail-name")
                if let snapshot = catalogue.snapshot, snapshot.isCurrentlyAccessible {
                    if let approved = snapshot.approved {
                        lookupStatus(approved)
                    }
                    Text(developmentWarningText)
                        .font(.footnote)
                        .fixedSize(horizontal: false, vertical: true)
                }
                detailValue("Substanță activă", medicine.ingredient, state: medicine.fieldState["ingredient"])
                detailPresentationValue("Concentrație", medicine.strength, state: medicine.fieldState["strength"],
                                        identifier: "medication-detail-strength")
                detailPresentationValue("Formă farmaceutică", medicine.form, state: medicine.fieldState["form"],
                                        identifier: "medication-detail-form")
                detailValue("CIM", medicine.cim, state: medicine.fieldState["cim"])
                if let status = medicine.status, status != "active" {
                    Text("Statutul produsului nu este activ în catalogul local.")
                        .font(.footnote)
                }
            }
            officialDocumentsSection(medicine)
            // Secondary catalogue metadata follows the documents so the official
            // actions stay in the first default viewport under status and warning.
            Section("Detalii produs") {
                detailValue("ATC", medicine.atc)
                detailValue("Producător", medicine.manufacturer)
                detailValue("Cale de administrare", field: medicine.fieldState["route"])
                detailValue("Ambalaj", field: medicine.fieldState["pack"])
            }
            Section("Compoziție") {
                if medicine.linkedIngredients.isEmpty {
                    Text("Catalogul nu oferă înregistrări de compoziție asociate acestui produs.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(medicine.linkedIngredients, id: \.identity) { ingredient in
                        compositionRow(ingredient)
                    }
                }
            }
            Section("Autorizație de punere pe piață") {
                detailValue("Deținător", field: medicine.fieldState["authorizationHolder"])
                detailValue("Număr", field: medicine.fieldState["authorizationNumber"])
                detailValue("Dată", field: medicine.fieldState["authorizationDate"])
                detailValue("Statut conform sursei", field: medicine.fieldState["authorizationStatus"])
                Text("Date de referință din catalog, nu o verificare a autorizației curente.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Section("Sursă") {
                detailValue("Catalog", catalogue.snapshot?.version)
                LabeledContent("Sursă", value: medicine.sourceLabel ?? "Sursa nu este furnizată")
                if let version = medicine.sourceVersion { detailValue("Versiunea sursei", version) }
                if let record = medicine.sourceRecord { detailValue("Referința din sursă", record) }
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
        .onDisappear {
            copiedCIMProductID = nil
        }
        .task(id: documentRefreshKey) {
            guard let documentDeadline else { return }
            let delay = max(0, documentDeadline.timeIntervalSinceNow) + 0.1
            do { try await Task.sleep(for: .seconds(delay)) } catch { return }
            documentLinkClockRevision += 1
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { documentLinkClockRevision += 1 }
        }
    }

    private func nextDirectLinkDeadline(for medicine: NativeMedicine) -> Date? {
        let now = Date()
        var deadlines = medicine.regulatoryDocuments.flatMap { document -> [Date] in
            guard case .verifiedAuthorized(_, _, _, let approvalExpiresAt, let freshnessExpiresAt) =
                    document.directLinkResolution else { return [] }
            return [approvalExpiresAt, freshnessExpiresAt]
        }
        #if DEBUG && targetEnvironment(simulator)
        _ = catalogue.controlledFixtureClockRevision
        deadlines = deadlines.map { RecoveryFixtureTestControl.wallClockDeadline(for: $0) }
        #endif
        return deadlines.filter { $0 > now }.min()
    }

    private func officialDocumentsSection(_ medicine: NativeMedicine) -> some View {
        let professionalDocuments = medicine.regulatoryDocuments.filter { ["RCP", "SmPC"].contains($0.type) }
        let patientDocuments = medicine.regulatoryDocuments.filter { $0.type == "PIL" }
        let otherDocuments = medicine.regulatoryDocuments.filter { !["RCP", "SmPC", "PIL"].contains($0.type) }
        return Section {
            officialDocumentTypeRows(kind: .professional, medicine: medicine, documents: professionalDocuments)
            officialDocumentTypeRows(kind: .patient, medicine: medicine, documents: patientDocuments)
            if !otherDocuments.isEmpty {
                officialDocumentTypeRows(kind: .other, medicine: medicine, documents: otherDocuments)
            }
            genericNomenclatorReference(for: medicine)
            copyCIMReferenceAction(for: medicine)
        } header: {
            Text("Documente oficiale")
        } footer: {
            Text("Documentele oficiale externe nu sunt descărcate pentru utilizare offline.")
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("official-documents-offline-disclaimer")
        }
    }

    @ViewBuilder
    private func officialDocumentTypeRows(
        kind: OfficialDocumentKind,
        medicine: NativeMedicine,
        documents: [CatalogueRegulatoryDocumentDetail]
    ) -> some View {
        if documents.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                officialDocumentHeading(title: kind.title, systemImage: kind.systemImage)
                Text("Indisponibil în catalogul local")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                Text(kind.missing)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier(kind.identifier)
        } else {
            officialDocumentHeading(title: kind.title, systemImage: kind.systemImage)
                .accessibilityIdentifier(kind.identifier)
            if documents.count > 1 {
                Text("Sursa listează mai multe documente de acest tip. Niciunul nu este selectat automat.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            ForEach(documents, id: \.identity) { document in
                regulatoryDocumentRow(document, productID: medicine.id)
            }
        }
    }

    private func officialDocumentHeading(title: LocalizedStringKey, systemImage: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: systemImage)
                .accessibilityHidden(true)
            Text(title)
        }
        .font(.headline)
        .accessibilityElement(children: .combine)
    }

    private func exactProductReferenceSummary(for medicine: NativeMedicine) -> String {
        var values = [medicine.name]
        if let strength = nonEmpty(medicine.strength) { values.append(strength) }
        if let form = nonEmpty(medicine.form) { values.append(form) }
        if let pack = medicine.fieldState["pack"]?.value, let value = nonEmpty(pack) { values.append(value) }
        if let cim = nonEmpty(medicine.cim) { values.append("CIM " + cim) }
        return values.joined(separator: " · ")
    }

    private func nonEmpty(_ value: String?) -> String? {
        guard let value, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return value
    }

    private func genericNomenclatorReference(for medicine: NativeMedicine) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Căutare oficială ANMDMR după CIM", systemImage: "magnifyingglass")
                .font(.headline)
                .accessibilityIdentifier("generic-anmdmr-reference")
            Text("Referință oficială de catalog; nu este un document specific produsului selectat.")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Text(verbatim: "Produs selectat: " + exactProductReferenceSummary(for: medicine))
                .font(.footnote)
                .accessibilityIdentifier("anmdmr-reference-product-identity")
            if let cim = medicine.cim, let searchURL = OfficialCatalogueSearch.anmdmrCIMSearchURL(cim: cim) {
                Text("Rezultatul este o listă oficială de catalog filtrată după CIM; nu este un RCP sau un prospect direct pentru produsul selectat.")
                    .font(.footnote)
                    .accessibilityIdentifier("anmdmr-reference-not-product-document")
                Text(verbatim: "Pot apărea mai multe rezultate; deschide documente numai pentru rândul cu CIM exact \(cim) și aceeași denumire, concentrație și formă.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Text("Poți copia identificatorul CIM exact pentru formularul oficial sau poți deschide căutarea filtrată în browser.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("anmdmr-reference-copy-instruction")
                Link(destination: searchURL) {
                    Text(verbatim: "Caută CIM \(cim) în Nomenclatorul ANMDMR")
                }
                .accessibilityRemoveTraits(.isButton)
                .accessibilityAddTraits(.isLink)
                .accessibilityIdentifier("anmdmr-cim-search-link")
                Text(verbatim: searchURL.absoluteString)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                    .accessibilityIdentifier("anmdmr-cim-search-url")
            } else {
                if medicine.cim == nil {
                    Text("CIM indisponibil; nu poate fi construită o căutare oficială filtrată exact pentru acest produs.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("anmdmr-reference-cim-missing")
                } else {
                    Text("CIM-ul furnizat nu are o formă sigură pentru navigare directă; folosește formularul oficial.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("anmdmr-reference-cim-invalid")
                }
                Text("Formularul oficial afișează rezultate de catalog; nu este un RCP sau un prospect direct pentru produsul selectat.")
                    .font(.footnote)
                    .accessibilityIdentifier("anmdmr-reference-not-product-document")
                if let url = URL(string: Self.anmdmrNomenclatorURL) {
                    Link("Deschide Nomenclatorul ANMDMR", destination: url)
                        .accessibilityRemoveTraits(.isButton)
                        .accessibilityAddTraits(.isLink)
                        .accessibilityIdentifier("anmdmr-nomenclator-reference")
                } else {
                    Text("Referința externă nu poate fi construită în această versiune.")
                        .foregroundStyle(.secondary)
                }
                Text(verbatim: Self.anmdmrNomenclatorURL)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                    .accessibilityIdentifier("anmdmr-nomenclator-url")
            }
            Text("Link extern; necesită conectivitate.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .accessibilityIdentifier("anmdmr-reference-connectivity")
        }
        .padding(.vertical, 4)
    }

    private func copyCIMReferenceAction(for medicine: NativeMedicine) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if let cim = medicine.cim, !cim.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Button {
                    UIPasteboard.general.string = cim
                    copiedCIMProductID = medicine.id
                } label: {
                    Label {
                        Text(verbatim: "Copiază CIM \(cim)")
                    } icon: {
                        Image(systemName: "doc.on.doc")
                    }
                }
                .buttonStyle(.borderless)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .accessibilityIdentifier("copy-medication-cim")
                .accessibilityHint("Copiază identificatorul exact pentru căutare în Nomenclator.")
                if copiedCIMProductID == medicine.id {
                    Text("CIM copiat pentru produsul selectat.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("copy-medication-cim-confirmation")
                }
            } else {
                Text("CIM indisponibil; copierea nu este oferită pentru acest produs.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("copy-medication-cim-unavailable")
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func regulatoryDocumentRow(
        _ document: CatalogueRegulatoryDocumentDetail,
        productID: String
    ) -> some View {
        let directLinkResolution = catalogue.snapshot?.regulatoryDocumentResolution(
            productID: productID, documentID: document.id
        ) ?? document.directLinkResolution
        return VStack(alignment: .leading, spacing: 8) {
            if case .verifiedAuthorized(let url, _, _, _, _) = directLinkResolution {
                Button {
                    openVerifiedDocument(productID: productID, documentID: document.id)
                } label: {
                    Label(directDocumentActionTitle(document.type), systemImage: "safari")
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(.interaction, Rectangle())
                }
                .buttonStyle(.bordered)
                .accessibilityIdentifier("open-regulatory-document-" + document.id)
                .accessibilityHint("Deschide linkul extern exact în browser.")
                Text(verbatim: url.absoluteString)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("regulatory-document-url-" + document.id)
                if capturedDocumentOpen == url.absoluteString {
                    Text(verbatim: "Deschidere externă pregătită: \(url.absoluteString)")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("regulatory-document-open-confirmation")
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                Text(verbatim: regulatoryDocumentStatus(document, resolution: directLinkResolution))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                    .fixedSize(horizontal: false, vertical: true)
                detailValue("Titlu", field: document.title)
                detailValue("Tip", document.type)
                detailValue("Limbă", field: document.language)
                detailValue("Versiunea documentului", field: document.version)
                detailValue("Publicat la sursă", field: document.publishedAt)
                detailValue("Preluat la", field: document.retrievedAt)
                detailValue("Verificat la", document.lastCheckedAt)
                detailValue("Sursa documentului", document.sourceName)
                detailValue("Versiunea sursei", document.sourceVersion)
                switch document.cacheRightsStatus {
                case "permitted": Text("Sursa indică permisiunea de stocare. Aplicația nu salvează documentul.")
                case "prohibited": Text("Sursa indică faptul că stocarea locală nu este permisă.")
                default: Text("Permisiunea de stocare locală nu a fost verificată.")
                }
                if document.hasCachedReference {
                    Text("Sursa indică o copie. Conținutul ei nu este disponibil în aplicație.")
                }
                switch directLinkResolution {
                case .verifiedAuthorized(_, let approvalReference, let approvalScope, _, _):
                    Text("Link direct verificat pentru produsul selectat. Deschiderea este externă și deliberată; documentul nu este descărcat.")
                        .font(.footnote)
                    Text(verbatim: "Aprobare link: \(approvalReference) · \(approvalScope)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                case .unavailable(let reason):
                    switch document.linkState {
                    case .missing: Text("Sursa nu oferă un link.")
                    case .invalid: Text("Linkul furnizat de sursă nu este valid.")
                    case .notEnabled: Text("Linkul extern are o structură validă. Deschiderea linkului nu este activată fără o aprobare exactă.")
                    }
                    Text(verbatim: directLinkUnavailableText(reason))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("regulatory-document-" + document.id)
        }
    }

    private func openVerifiedDocument(productID: String, documentID: String) {
        guard let url = catalogue.snapshot?.verifiedRegulatoryDocumentURL(productID: productID, documentID: documentID) else {
            return
        }
        #if DEBUG && targetEnvironment(simulator)
        if ProcessInfo.processInfo.environment["INTERMED_TEST_CAPTURE_DOCUMENT_OPEN"] == "1" {
            capturedDocumentOpen = url.absoluteString
            return
        }
        #endif
        openURL(url)
    }

    private func directDocumentActionTitle(_ type: String) -> String {
        switch type {
        case "RCP": return "Deschide RCP-ul oficial"
        case "SmPC": return "Deschide SmPC-ul oficial"
        case "PIL": return "Deschide prospectul oficial"
        default: return "Deschide documentul oficial"
        }
    }

    private func directLinkUnavailableText(_ reason: DocumentLinkUnavailableReason) -> String {
        switch reason {
        case .missingEvidence:
            return "Nu există o dovadă exactă, separat aprobată, că linkul este documentul acestui produs."
        case .unsupportedVersion:
            return "Dovada linkului are o versiune necunoscută; deschiderea directă rămâne dezactivată."
        case .unsupportedTarget:
            return "Destinația este o căutare sau o altă pagină, nu documentul exact al produsului."
        case .malformedURL:
            return "Adresa documentului este malformată; deschiderea directă rămâne dezactivată."
        case .unsafeURL:
            return "Adresa nu este un HTTPS oficial exact, fără credențiale, parametri sau fragment; deschiderea rămâne dezactivată."
        case .documentMismatch:
            return "Tipul, limba sau adresa documentului nu corespund exact dovezii verificate."
        case .missingProductIdentity:
            return "Catalogul nu are identitatea completă a produsului necesară pentru o potrivire exactă."
        case .productIdentityMismatch:
            return "Denumirea, concentrația, forma, calea, CIM-ul sau autorizația completă nu corespund exact."
        case .duplicateProductIdentity:
            return "Același CIM și aceeași autorizație completă apar la mai multe produse; nu se alege un document."
        case .approvalMissing:
            return "Linkul are o structură sigură, dar aprobarea documentată pentru deschidere lipsește."
        case .approvalMalformed:
            return "Datele de aprobare a linkului sunt invalide; deschiderea rămâne dezactivată."
        case .approvalScopeMismatch:
            return "Scopul aprobării nu corespunde exact tipului de potrivire documentat."
        case .approvalNotActive:
            return "Aprobarea linkului nu este încă activă; deschiderea rămâne dezactivată."
        case .approvalExpired:
            return "Aprobarea linkului a expirat; deschiderea rămâne dezactivată."
        case .verificationMissing:
            return "Data verificării linkului lipsește; deschiderea rămâne dezactivată."
        case .verificationMalformed:
            return "Datele verificării linkului sunt invalide; deschiderea rămâne dezactivată."
        case .verificationStale:
            return "Verificarea linkului este expirată; deschiderea rămâne dezactivată."
        case .invalidClock:
            return "Data curentă nu a putut valida prospețimea linkului; deschiderea rămâne dezactivată."
        case .ambiguousDocument:
            return "Mai multe documente verificate de același tip se potrivesc; nu se alege automat unul."
        }
    }

    private func regulatoryDocumentStatus(
        _ document: CatalogueRegulatoryDocumentDetail,
        resolution: CatalogueDocumentDirectLinkResolution
    ) -> String {
        if case .verifiedAuthorized = resolution {
            return "Referință directă verificată în catalog · autorizată pentru deschidere"
        }
        let linkStatus: String
        switch document.linkState {
        case .missing: linkStatus = "link lipsă"
        case .invalid: linkStatus = "link invalid"
        case .notEnabled: linkStatus = "link valid, neactivat"
        }
        return "Referință verificată în catalog · " + linkStatus
    }

    private func compositionRow(_ ingredient: CatalogueIngredientDetail) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(verbatim: ingredient.sourceText).font(.headline)
            detailValue("Concentrație conform sursei", field: ingredient.strength)
            if ingredient.mapping == .confirmed {
                if let name = ingredient.preferredName { detailValue("Denumire asociată", name) }
                detailValue("DCI asociată", field: ingredient.dci)
            } else {
                Text("Asociere neconfirmată")
                if let name = ingredient.preferredName { detailValue("Denumire candidată", name) }
            }
            if ingredient.qualityNotes.contains(.invalidUnit) {
                Text("Unitatea din sursă nu a putut fi interpretată.").font(.footnote)
            }
            if ingredient.qualityNotes.contains(.ambiguousDecimal) {
                Text("Separatorul zecimal este ambiguu. Valoarea nu a fost normalizată.").font(.footnote)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("composition-" + ingredient.id)
    }

    private func detailPresentationValue(
        _ title: LocalizedStringKey,
        _ value: String?,
        state: CatalogueDisplayField?,
        identifier: String
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
            if let value {
                Text(verbatim: value)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.primary)
                    .fixedSize(horizontal: false, vertical: true)
            } else if case .unknown? = state {
                Text("Necunoscut conform sursei").foregroundStyle(.secondary)
            } else {
                Text("Nu este furnizat de sursă").foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }

    private func detailValue(_ title: LocalizedStringKey, field: CatalogueDisplayField?) -> some View {
        detailValue(title, field?.value, state: field)
    }

    private func detailValue(_ title: LocalizedStringKey, _ value: String?, state: CatalogueDisplayField? = nil) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
            if let value { Text(verbatim: value) }
            else if case .unknown? = state { Text("Necunoscut conform sursei").foregroundStyle(.secondary) }
            else { Text("Nu este furnizat de sursă").foregroundStyle(.secondary) }
        }
        .accessibilityElement(children: .combine)
    }

    private var favoritesTab: some View {
        let snapshot = catalogue.snapshot
        let visibleFavorites = catalogue.preferences.favorites.filter { favorite in
            NativeReferenceState.fixtureCatalogueEnabled
                || (!favorite.productID.hasPrefix("demo-") && !favorite.productID.hasPrefix("test-twin-"))
        }
        let references = rowReferences(for: visibleFavorites.compactMap { favorite in
            guard snapshot?.favoriteAvailability(favorite.productID) == .available else { return nil }
            return snapshot?.medicine(favorite.productID)
        })
        return NavigationStack {
            List {
                if visibleFavorites.isEmpty {
                    ContentUnavailableView(
                        "Niciun favorit",
                        systemImage: "star",
                        description: Text("Poți salva un medicament din fișa lui.")
                    )
                }
                ForEach(visibleFavorites) { favorite in
                    favoriteRow(favorite, reference: references[favorite.id])
                }
            }
            .navigationTitle("Favorite")
            .navigationDestination(for: CatalogueProductIdentity.self) { routeID in
                let id = routeID.rawValue
                if let snapshot = catalogue.snapshot, snapshot.favoriteAvailability(id) == .available,
                   let medicine = snapshot.medicine(id) {
                    detail(medicine, clockRevision: documentLinkClockRevision)
                } else {
                    ContentUnavailableView("Produs indisponibil", systemImage: "doc.questionmark")
                }
            }
        }
    }

    private func favoriteRow(_ favorite: NativeFavorite, reference: CatalogueRowReferences.Label?) -> some View {
        let availability = catalogue.snapshot?.favoriteAvailability(favorite.productID) ?? .notCheckable
        return VStack(alignment: .leading, spacing: 8) {
            if availability == .available, let medicine = catalogue.snapshot?.medicine(favorite.productID) {
                NavigationLink(value: favorite.id) { medicineRow(medicine, reference: reference) }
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
                    favoriteAvailabilityLabel(availability).foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("favorite-" + favorite.productID)
                if availability == .removed || availability == .notListed,
                   !CatalogueSearchIndex.normalize(favorite.commercialName).isEmpty {
                    Button("Caută în catalog", systemImage: "magnifyingglass") {
                        route.removeAll()
                        query = favorite.commercialName
                        catalogue.search(query)
                        selectedTab = .catalogue
                    }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("search-favorite-" + favorite.productID)
                }
            }
            Button(role: .destructive) {
                removingFavorite = favorite
            } label: {
                Label("Elimină din Favorite", systemImage: "star.slash")
            }
            .buttonStyle(.borderless)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .accessibilityLabel(favoriteRemovalAccessibilityLabel(
                favorite,
                medicine: availability == .available ? catalogue.snapshot?.medicine(favorite.productID) : nil,
                reference: reference,
                availability: availability
            ))
            .accessibilityIdentifier("remove-favorite-" + favorite.productID)
            .disabled(!catalogue.canSavePreferences)
        }
    }

    private func favoriteRemovalAccessibilityLabel(
        _ favorite: NativeFavorite,
        medicine: NativeMedicine?,
        reference: CatalogueRowReferences.Label?,
        availability: NativeFavoriteAvailability
    ) -> String {
        guard availability == .available, let medicine else {
            if favorite.commercialName.isEmpty {
                let fallback = favorite.productID.split(separator: "\u{1f}").last.map(String.init)
                return "Elimină medicamentul din backup, identitate de backup "
                    + (fallback ?? "indisponibilă")
            }
            let state: String
            switch availability {
            case .removed: state = "marcat ca eliminat în catalogul local"
            case .notListed: state = "absent din catalogul local verificat"
            case .unresolved: state = "identitate neconfirmată în catalogul local"
            case .notCheckable, .available: state = "disponibilitate neverificabilă în catalogul local"
            }
            return "Elimină din Favorite: \(favorite.commercialName), \(state)"
        }

        var parts = [medicine.name]
        if let ingredient = nonEmpty(medicine.ingredient) { parts.append(ingredient) }
        if let strength = nonEmpty(medicine.strength) { parts.append(strength) }
        if let form = nonEmpty(medicine.form) { parts.append(form) }
        if let pack = medicine.fieldState["pack"]?.value, let value = nonEmpty(pack) { parts.append(value) }
        if let cim = nonEmpty(medicine.cim) { parts.append("CIM " + cim) }
        if let source = reference?.source {
            parts.append("Referință sursă " + source)
        }
        if let exact = reference?.exact {
            parts.append("ID produs " + exact)
        }
        if reference?.source == nil, reference?.exact == nil,
           medicine.fieldState["pack"]?.value == nil, medicine.cim == nil,
           let record = nonEmpty(medicine.sourceRecord) {
            parts.append("Referință sursă " + record)
        }
        return "Elimină din Favorite: " + parts.joined(separator: ", ")
    }

    private func favoriteAvailabilityLabel(_ availability: NativeFavoriteAvailability) -> Text {
        switch availability {
        case .removed: Text("Marcat ca eliminat în catalogul local.")
        case .notListed: Text("Nu apare în catalogul local verificat.")
        case .unresolved: Text("Identitatea nu poate fi confirmată în catalogul local.")
        case .notCheckable, .available: Text("Disponibilitatea nu poate fi verificată în catalogul local.")
        }
    }

    private func startFavoritesImport() {
        restoreResult = nil
        emptyBackup = false
        #if DEBUG
        // The simulator supplies its own fictional backup at the file picker boundary.
        if let fixture = ProcessInfo.processInfo.environment["INTERMED_TEST_PREFERENCES_BACKUP"] {
            do {
                guard let bytes = Data(base64Encoded: fixture) else { throw PreferencesBackup.Failure.invalidJSON }
                try prepareFavoritesRestore(bytes, filename: "intermed-test-backup.json")
            } catch { backupError = true }
            return
        }
        #endif
        requestsBackupImport = true
    }

    private func prepareFavoritesRestore(_ bytes: Data, filename: String) throws {
        let preview = try PreferencesBackup.preview(bytes, current: catalogue.preferences)
        if preview.newCount == 0 && preview.existingCount == 0 {
            emptyBackup = true
            return
        }
        pendingRestore = .init(filename: filename, preview: preview)
    }

    private var privateCatalogueAccess: some View {
        Section("Acces privat InterMED") {
            if catalogue.hasPrivateSession {
                Label("Cont verificat pe acest dispozitiv", systemImage: "lock")
                Button("Deconectează și șterge catalogul local", role: .destructive) {
                    Task {
                        await catalogue.signOutOfCatalogue(query: query)
                        route.removeAll()
                    }
                }
                .disabled(catalogue.catalogueAuthBusy || catalogue.catalogueIsUpdating || catalogue.localDataIsClearing)
            } else {
                privateCatalogueSignInFields(in: .settings)
            }
        }
        .disabled(catalogue.localDataIsClearing)
    }

    // Wait for any failure alert to close before moving focus to the active tab.
    private var settledSignIn: UUID? {
        if catalogue.showsCatalogueAuthError || catalogue.showsCatalogueCodeRequestError { return nil }
        return catalogue.signIn.lastCompletion
    }

    private func submitSignIn(_ action: CatalogueSignIn.Action) {
        signInFocus = nil
        restoreSignInFocus = true
        catalogue.submitSignIn(action) { query }
    }

    private func showsSignInPrimaryAction(in tab: AppTab) -> Bool {
        guard catalogue.canSignInForCatalogue, !catalogue.hasPrivateSession else { return false }
        switch tab {
        case .catalogue:
            return route.isEmpty && catalogue.snapshot == nil && !catalogue.catalogueIsUpdating
        case .settings:
            return true
        case .favorites:
            return false
        }
    }

    @ViewBuilder
    private func signInPrimaryAction(in tab: AppTab) -> some View {
        if showsSignInPrimaryAction(in: tab) {
            let form = catalogue.signIn
            let locked = selectedTab != tab || catalogue.signInLocked
            let sending = form.sentAddress == nil
            let action: CatalogueSignIn.Action = sending ? .send : .verify
            VStack(spacing: 0) {
                Divider()
                Button(sending ? "Trimite cod prin e-mail" : "Verifică codul") {
                    submitSignIn(action)
                }
                .disabled(locked || !form.canBegin(action))
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .frame(maxWidth: .infinity)
                .multilineTextAlignment(.center)
                .padding(.horizontal)
                .padding(.vertical, 8)
            }
            .background(.bar)
        }
    }

    @ViewBuilder
    private func privateCatalogueSignInFields(in tab: AppTab) -> some View {
        let form = catalogue.signIn
        let locked = selectedTab != tab || catalogue.signInLocked
        if let sentAddress = form.sentAddress {
            if prioritizeSignInInput(in: tab) {
                signInCodeField(in: tab, locked: locked)
                Button("Schimbă adresa de e-mail") { submitSignIn(.changeEmail) }
                    .disabled(locked)
                Text("Codul a fost trimis la \(sentAddress).")
                    .fixedSize(horizontal: false, vertical: true)
                signInCodeLabel
            } else {
                Text("Codul a fost trimis la \(sentAddress).")
                    .fixedSize(horizontal: false, vertical: true)
                Button("Schimbă adresa de e-mail") { submitSignIn(.changeEmail) }
                    .disabled(locked)
                signInCodeLabel
                signInCodeField(in: tab, locked: locked)
            }
        } else {
            VStack(alignment: .leading, spacing: 6) {
                if prioritizeSignInInput(in: tab) {
                    signInEmailField(in: tab, locked: locked)
                    Text("E-mailul contului privat")
                        .font(.subheadline)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityHidden(true)
                } else {
                    Text("E-mailul contului privat")
                        .font(.subheadline)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityHidden(true)
                    signInEmailField(in: tab, locked: locked)
                }
                Text(verbatim: "Adresa trebuie să fie completă, de forma nume@domeniu.ro.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        if form.sentAddress != nil {
            Button("Trimite alt cod") { submitSignIn(.resend) }
                .disabled(locked || !form.canBegin(.resend))
        }
        if let action = form.action {
            switch action {
            case .send: ProgressView("Se trimite codul…")
            case .resend: ProgressView("Se retrimite codul…")
            case .verify: ProgressView("Se verifică codul…")
            case .changeEmail: ProgressView("Se schimbă adresa de e-mail…")
            }
        }
        Text("Catalogul salvat rămâne disponibil offline cât timp sesiunea acestui dispozitiv este valabilă.")
            .font(.footnote)
            .foregroundStyle(.secondary)
    }

    private func signInEmailField(in tab: AppTab, locked: Bool) -> some View {
        TextField("E-mailul contului privat", text: $catalogue.signIn.email, prompt: Text("Introdu adresa"))
            .textContentType(.emailAddress)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.done)
            .onSubmit { signInFocus = nil }
            .focused($signInFocus, equals: .email(tab))
            .accessibilityLabel("E-mailul contului privat")
            .disabled(locked)
    }

    private var signInCodeLabel: some View {
        Text("Cod din e-mail · 6 cifre")
            .font(.subheadline)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityHidden(true)
    }

    private func signInCodeField(in tab: AppTab, locked: Bool) -> some View {
        SecureField("Cod din e-mail", text: $catalogue.signIn.code, prompt: Text("Introdu codul"))
            .keyboardType(.numberPad)
            .textContentType(.oneTimeCode)
            .focused($signInFocus, equals: .code(tab))
            .accessibilityLabel("Cod din e-mail")
            .accessibilityHint("Introdu cele 6 cifre din e-mail.")
            .disabled(locked)
    }

    private var settingsTab: some View {
        NavigationStack {
            Form {
                if catalogue.canSignInForCatalogue, prioritizeSignInInput(in: .settings) {
                    privateCatalogueAccess
                }
                #if DEBUG
                Section("Instrumente de dezvoltare") {
                    NavigationLink("Calculatoare de test") { DevelopmentCalculatorsView() }
                        .accessibilityIdentifier("open-development-calculators")
                    if NativeReferenceState.fixtureCatalogueEnabled {
                        NavigationLink("Interacțiuni de test") { DevelopmentInteractionsView() }
                            .accessibilityIdentifier("open-interaction-preview")
                    }
                }
                #endif
                if catalogue.canSignInForCatalogue, !prioritizeSignInInput(in: .settings) {
                    privateCatalogueAccess
                }
                Section("Catalog local") {
                    if let snapshot = catalogue.snapshot, snapshot.isCurrentlyAccessible {
                        LabeledContent("Versiune", value: snapshot.version)
                        if let approved = snapshot.approved {
                            Text(verbatim: "Publicat de InterMED: " + publicationText(approved.publication.publishedAt))
                                .fixedSize(horizontal: false, vertical: true)
                            Text(verbatim: "Data publicării la sursă: " + publicationText(approved.publication.upstreamPublishedAt))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    if NativeReferenceState.fixtureCatalogueEnabled {
                        if catalogue.snapshot?.isDemo == true {
                            Button("Ascunde catalogul demonstrativ") { catalogue.hideDemo(query: query) }
                                .accessibilityIdentifier("hide-demo-catalogue")
                        } else {
                            Button("Deschide catalogul demonstrativ") { confirmsDemoChange = true }
                                .accessibilityIdentifier("open-demo-catalogue")
                        }
                    }
                    if catalogue.hasCatalogueGrant {
                        Button("Verifică actualizările") { refreshCatalogue() }
                            .disabled(catalogue.catalogueIsUpdating)
                        if catalogue.catalogueIsUpdating {
                            ProgressView(catalogue.isRefreshingCatalogue && catalogue.snapshot != nil
                                ? "Se verifică actualizările"
                                : catalogue.catalogueLoadingTitle)
                        }
                    } else if !catalogue.canSignInForCatalogue {
                        Text("Descărcarea catalogului oficial nu este autorizată în această versiune.")
                            .accessibilityIdentifier("official-catalogue-not-authorized")
                            .foregroundStyle(.secondary)
                    }
                    if let active = catalogue.activeOfficialCatalogue {
                        Label("Catalog salvat și disponibil offline", systemImage: "internaldrive")
                            .accessibilityIdentifier("official-catalogue-offline-ready")
                        if active.recoveredPrevious {
                            Label("Versiunea anterioară verificată a fost recuperată.", systemImage: "arrow.counterclockwise")
                                .accessibilityIdentifier("official-catalogue-recovered")
                        }
                        if catalogue.retainedOfficialCatalogue {
                            Text("Actualizarea nu a putut fi verificată. Catalogul salvat rămâne disponibil offline.")
                                .accessibilityIdentifier("official-catalogue-update-failed")
                        }
                    } else if catalogue.catalogueProblem {
                        Text("Nu s-a putut deschide un catalog oficial verificat. Căutarea în catalogul oficial nu este disponibilă.")
                            .accessibilityIdentifier("official-catalogue-unavailable")
                    }
                    if NativeReferenceState.fixtureCatalogueEnabled {
                        Text("Catalogul demonstrativ este fictiv. Nu include date de pacienți și nu este potrivit pentru decizii clinice.")
                    }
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
                        startFavoritesImport()
                    }
                    .accessibilityIdentifier("import-favorites-backup")
                    if emptyBackup {
                        Text("Copia nu conține favorite. Nu s-a modificat nimic.")
                            .accessibilityIdentifier("favorites-restore-empty-backup")
                    }
                    if let restoreResult {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Favorite adăugate: \(restoreResult.addedCount)")
                            Text("Favorite deja salvate, păstrate: \(restoreResult.existingCount)")
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("favorites-restore-result")
                    }
                    Text("Fișierul exportat include căutările recente. La import se adaugă doar favoritele, fără a le înlocui pe cele existente.")
                        .font(.footnote)
                }
                .disabled(!catalogue.canSavePreferences)
                Section("Confidențialitate") {
                    Text("Favoritele și căutările recente se păstrează pe acest dispozitiv, fără cont.")
                    Button("Șterge căutările recente", role: .destructive) { confirmsRecentClear = true }
                        .disabled(!catalogue.canSavePreferences || catalogue.preferences.visibleRecents(at: .now).isEmpty)
                    Button("Șterge toate datele locale", role: .destructive) { confirmsLocalClear = true }
                        .disabled(!catalogue.canSavePreferences || catalogue.catalogueIsUpdating || catalogue.catalogueAuthBusy)
                        .accessibilityIdentifier("open-local-data-reset")
                    if catalogue.localDataIsClearing { ProgressView("Se șterg datele locale") }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                signInPrimaryAction(in: .settings)
            }
            .navigationTitle("Stare și setări")
            .navigationBarTitleDisplayMode(prioritizeSignInInput(in: .settings) ? .inline : .automatic)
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
                    try prepareFavoritesRestore(bytes, filename: url.lastPathComponent)
                } catch {
                    if !isUserCancellation(error) { backupError = true }
                }
            }
            .alert("Fișierul de preferințe nu a putut fi procesat", isPresented: $backupError) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Verifică dacă fișierul este un backup InterMED valid și are cel mult 1 MB.")
            }
            .sheet(isPresented: Binding(get: { pendingRestore != nil }, set: { if !$0 { pendingRestore = nil } })) {
                if let pendingRestore {
                    let preview = pendingRestore.preview
                    NavigationStack {
                        Form {
                            Section("Fișier de rezervă") {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("Fișier").font(.caption).foregroundStyle(.secondary)
                                    Text(verbatim: pendingRestore.filename)
                                        .accessibilityIdentifier("favorites-restore-filename")
                                }
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("Exportat la").font(.caption).foregroundStyle(.secondary)
                                    Text(preview.exportedAt, format: .dateTime.year().month().day().hour().minute())
                                        .accessibilityIdentifier("favorites-restore-exported-date")
                                }
                            }
                            Section("Rezumat") {
                                LabeledContent("Favorite noi", value: String(preview.newCount))
                                    .accessibilityIdentifier("favorites-restore-new-count")
                                LabeledContent("Deja salvate", value: String(preview.existingCount))
                                LabeledContent("Duplicate în fișier", value: String(preview.duplicateCount))
                                LabeledContent("Căutări neimportate", value: String(preview.ignoredRecentSearchCount))
                            }
                            Button("Adaugă favoritele") {
                                restoreResult = catalogue.restoreFavorites(preview)
                                self.pendingRestore = nil
                            }
                            .accessibilityIdentifier("confirm-favorites-restore")
                            .disabled(preview.newCount == 0)
                        }
                        .navigationTitle("Verifică importul")
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("Anulează") { self.pendingRestore = nil }
                                    .accessibilityIdentifier("cancel-favorites-restore")
                            }
                        }
                    }
                }
            }
            .confirmationDialog("Ștergi căutările recente?", isPresented: $confirmsRecentClear) {
                Button("Șterge căutările recente", role: .destructive) { catalogue.clearRecents() }
            }
            .alert("Datele locale nu au putut fi șterse complet", isPresented: $catalogue.showsClearError) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Încearcă din nou după ce deblochezi dispozitivul.")
            }
        }
    }
}


private struct CatalogueFilterDimensionSheet: View {
    private struct Choice: Identifiable {
        let value: String
        var id: [UInt8] { Array(value.utf8) }
    }

    private struct FacetRequest: Hashable {
        let generation: [UInt8]
        let accessRevision: UUID
        let dimension: String
        let query: [UInt8]
        let activeSubstance: [UInt8]?
        let strength: [UInt8]?
        let form: [UInt8]?
    }

    let snapshot: NativeCatalogueSnapshot
    let dimension: CatalogueFilterDimension
    @Environment(\.dismiss) private var dismiss
    let query: String
    let accessIsCurrent: @MainActor () -> Bool
    @Binding var filters: CatalogueSearchFilters
    @State private var choiceQuery = ""
    @State private var availableValues: [String]?
    @State private var availableValuesRequest: FacetRequest?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var facetRequest: FacetRequest {
        FacetRequest(generation: Array(snapshot.version.utf8),
                     accessRevision: snapshot.accessRevision,
                     dimension: dimension.rawValue,
                     query: Array(CatalogueSearchIndex.normalize(query).utf8),
                     activeSubstance: filters.activeSubstance.map { Array($0.utf8) },
                     strength: filters.strength.map { Array($0.utf8) },
                     form: filters.form.map { Array($0.utf8) })
    }

    private var currentAvailableValues: [String]? {
        guard accessIsCurrent(), snapshot.isCurrentlyAccessible, availableValuesRequest == facetRequest else { return nil }
        return availableValues
    }

    var body: some View {
        NavigationStack {
            List {
                if !dynamicTypeSize.isAccessibilitySize {
                    choiceExplanation
                }
                if let warning = selectedValueWarning {
                    Section {
                        Label(warning, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(.orange)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("catalogue-filter-selected-warning")
                    }
                }
                Section {
                    if currentAvailableValues == nil {
                        ProgressView("Se calculează valorile exacte")
                    } else if visibleChoices.isEmpty {
                        Text(emptyChoicesText)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    } else {
                        ForEach(visibleChoices) { choice in
                            filterChoiceRow(choice.value)
                        }
                    }
                }
                // At accessibility sizes the choices come first; the explanation follows them.
                if dynamicTypeSize.isAccessibilitySize {
                    choiceExplanation
                }
            }
            .navigationTitle(catalogueFilterDimensionTitle(dimension))
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $choiceQuery, prompt: "Caută valori de filtru")
            .task(id: facetRequest) {
                let request = facetRequest
                let snapshot = snapshot
                let dimension = dimension
                let query = query
                let filters = filters
                let computation = Task.detached(priority: .userInitiated) {
                    snapshot.availableFilterValues(for: dimension, query: query, filters: filters) ?? []
                }
                let values = await withTaskCancellationHandler {
                    await computation.value
                } onCancel: {
                    computation.cancel()
                }
                guard !Task.isCancelled, accessIsCurrent(), snapshot.isCurrentlyAccessible else { return }
                availableValues = values
                availableValuesRequest = request
            }
        }
        .presentationDetents(dynamicTypeSize.isAccessibilitySize ? [.large] : [.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private var choiceExplanation: some View {
        Section {
            Text("Valorile provin exact din catalogul activ pentru căutarea și celelalte filtre curente. Câmpurile lipsă nu sunt înlocuite.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var selectedValueWarning: String? {
        guard let selected = filters.value(for: dimension), let availableValues = currentAvailableValues else { return nil }
        let catalogueValues = snapshot.filterFacets.values(for: dimension)
        if !catalogueValues.contains(where: { catalogueLiteralTextEquals($0, selected) }) {
            return "Valoarea selectată nu există în catalogul curent. Rămâne activă până o elimini explicit."
        }
        if !availableValues.contains(where: { catalogueLiteralTextEquals($0, selected) }) {
            return "Valoarea selectată nu are potriviri pentru căutarea și celelalte filtre. Rămâne activă până o elimini explicit."
        }
        return nil
    }

    private var visibleChoices: [Choice] {
        guard let availableValues = currentAvailableValues else { return [] }
        var values = availableValues.filter(matchesChoiceQuery)
        if let selected = filters.value(for: dimension),
           !values.contains(where: { catalogueLiteralTextEquals($0, selected) }) {
            values.insert(selected, at: 0)
        }
        return values.map(Choice.init(value:))
    }

    private var emptyChoicesText: String {
        if currentAvailableValues?.isEmpty == true {
            return "Nicio valoare disponibilă pentru căutarea și celelalte filtre curente."
        }
        return "Nicio valoare nu corespunde căutării din această listă."
    }

    private func matchesChoiceQuery(_ value: String) -> Bool {
        let normalizedQuery = CatalogueSearchIndex.normalize(choiceQuery)
        return normalizedQuery.isEmpty
            || CatalogueSearchIndex.normalize(value).range(of: normalizedQuery, options: .literal) != nil
    }

    private func filterChoiceRow(_ value: String) -> some View {
        let selected = filters.value(for: dimension).map { catalogueLiteralTextEquals($0, value) } == true
        return Button {
            guard accessIsCurrent(), snapshot.isCurrentlyAccessible else {
                dismiss()
                return
            }
            var next = filters
            next.set(selected ? nil : value, for: dimension)
            filters = next
            dismiss()
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: value)
                        .foregroundStyle(.primary)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    if selected, selectedValueWarning != nil {
                        Text("Selectat; atenție la disponibilitate")
                            .font(.caption)
                            .foregroundStyle(.orange)
                    }
                }
                Spacer(minLength: 0)
                if selected {
                    Image(systemName: "checkmark")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("catalogue-filter-\(dimension.rawValue)-\(value)")
        .accessibilityHint(selected ? "Elimină acest filtru" : "Aplică acest filtru")
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }
}

private func catalogueLiteralTextEquals(_ lhs: String, _ rhs: String) -> Bool {
    lhs.utf8.elementsEqual(rhs.utf8)
}

private func catalogueFilterDimensionTitle(_ dimension: CatalogueFilterDimension) -> String {
    switch dimension {
    case .activeSubstance: return "Substanță activă (DCI)"
    case .strength: return "Concentrație exactă"
    case .form: return "Formă farmaceutică"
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
