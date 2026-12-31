import Foundation
import InterMEDCore
import Observation

#if DEBUG && targetEnvironment(simulator)
import OSLog

// Diagnostic-only branch; the existing synthetic session-lifecycle fixture is
// the sole opt-in. The logger never receives query, account or product data.
enum SignOutNavigationTrace {
    static let enabled = ProcessInfo.processInfo.environment["INTERMED_TEST_CATALOGUE_SESSION_LIFECYCLE"] == "1"
    static let logger = Logger(subsystem: "org.intermed.reference.development", category: "signout-navigation")
}

private final class FixtureControlTarget: @unchecked Sendable {
    let handler: @Sendable @MainActor () -> Void

    init(handler: @escaping @Sendable @MainActor () -> Void) {
        self.handler = handler
    }
}

private let fixtureControlCallback: CFNotificationCallback = { _, observer, _, _, _ in
    guard let observer else { return }
    let target = Unmanaged<FixtureControlTarget>.fromOpaque(observer).takeUnretainedValue()
    Task { @MainActor in target.handler() }
}

private final class FixtureControlRegistry: @unchecked Sendable {
    static let shared = FixtureControlRegistry()
    private let lock = NSLock()
    private var targets: [String: FixtureControlTarget] = [:]

    func register(controlID: String, action: String, handler: @escaping @Sendable @MainActor () -> Void) {
        let name = "org.intermed.reference.development.test-control.\(controlID).\(action)"
        lock.lock()
        if targets[name] != nil {
            lock.unlock()
            return
        }
        let target = FixtureControlTarget(handler: handler)
        targets[name] = target
        lock.unlock()
        CFNotificationCenterAddObserver(
            CFNotificationCenterGetDarwinNotifyCenter(),
            Unmanaged.passUnretained(target).toOpaque(),
            fixtureControlCallback,
            name as CFString,
            nil,
            .deliverImmediately
        )
    }
}
#endif

private struct ActiveCatalogueSearchContext: Equatable {
    let normalizedQuery: String
    let filters: CatalogueSearchFilters
    let generation: [UInt8]
    let accessRevision: UUID
}

@MainActor
@Observable
final class NativeReferenceState {
    private(set) var preferences = LocalPreferences()
    private(set) var snapshot: NativeCatalogueSnapshot?
    private(set) var results: CatalogueSearchResults?
    private(set) var searchFilters = CatalogueSearchFilters()
    private(set) var isSearching = false
    @ObservationIgnored private var searchTask: Task<Void, Never>?
    private var searchRequest: UInt64 = 0
    private var activeSearchContext: ActiveCatalogueSearchContext?
    private(set) var canSavePreferences = false
    var showsPreferencesError = false
    private(set) var hasCatalogueGrant = false
    private(set) var catalogueIsUpdating = false
    private(set) var catalogueLoadStage: NativeCatalogueLoadStage?
    private(set) var catalogueProblem = false
    private(set) var localDataIsClearing = false
    var showsClearError = false
    private var officialSnapshot: NativeCatalogueSnapshot?
    private var isDemoSelected = false
    private var didOpenOfficial = false

    private let account: AppleCatalogueAccount
    private let runtime: NativeCatalogueRuntime?
    private let usesRecoveryFixture: Bool
    #if DEBUG && targetEnvironment(simulator)
    private var sessionLifecycleFixtureActive = false
    private var damageFixtureSlotOnRefresh: URL?
    private(set) var controlledFixtureClockRevision = 0
    #endif
    private(set) var hasPrivateSession = false
    var signIn = CatalogueSignIn()
    private var signingOut = false
    var catalogueAuthBusy: Bool { signingOut || signIn.action != nil }
    var signInLocked: Bool {
        catalogueAuthBusy || catalogueIsUpdating || localDataIsClearing || hasPrivateSession ||
            showsCatalogueAuthError || showsCatalogueCodeRequestError
    }
    var showsCatalogueAuthError = false
    var showsCatalogueCodeRequestError = false

    var canSignInForCatalogue: Bool { NativeCatalogueRuntime.hasConfiguredPrivatePublication }

    private static var signInFixtureEnabled: Bool {
        #if DEBUG && targetEnvironment(simulator)
        return ProcessInfo.processInfo.environment["INTERMED_TEST_CATALOGUE_SIGN_IN"] == "1" || resendFailureFixtureEnabled
        #else
        return false
        #endif
    }

    private static var resendFailureFixtureEnabled: Bool {
        #if DEBUG && targetEnvironment(simulator)
        return ProcessInfo.processInfo.environment["INTERMED_TEST_CATALOGUE_RESEND_FAILURE"] == "1"
        #else
        return false
        #endif
    }

    private static var sessionLifecycleFixtureEnabled: Bool {
        #if DEBUG && targetEnvironment(simulator)
        return ProcessInfo.processInfo.environment["INTERMED_TEST_CATALOGUE_SESSION_LIFECYCLE"] == "1"
        #else
        return false
        #endif
    }

    init() {
        let account = AppleCatalogueAccount()
        self.account = account
        #if DEBUG && targetEnvironment(simulator)
        let environment = ProcessInfo.processInfo.environment
        if let mode = environment["INTERMED_TEST_CATALOGUE_RECOVERY"],
           let id = environment["INTERMED_TEST_PREFERENCES_ID"].flatMap(UUID.init(uuidString:)) {
            let directory = FileManager.default.temporaryDirectory
                .appendingPathComponent("InterMEDUITest-Catalogue-" + id.uuidString, isDirectory: true)
            let slot = directory.appendingPathComponent("catalogue-v1-a.json")
            if mode == "cold-damage" { try? Data("corrupt".utf8).write(to: slot, options: .atomic) }
            if mode == "warm-damage" { damageFixtureSlotOnRefresh = slot }
            let controlID = environment["INTERMED_TEST_CONTROL_ID"]
            let controlledExpiry = controlID != nil
            let validUntil = mode == "expiring"
                ? (controlledExpiry ? RecoveryFixtureTestControl.controlledCatalogueAccessDeadline : Date().addingTimeInterval(18))
                : .distantFuture
            runtime = try? NativeCatalogueRuntime.recoveryFixture(
                directory: directory,
                failFirstDownload: mode != "online" && mode != "expiring",
                validUntil: validUntil,
                includeDirectLinkProduct: environment["INTERMED_TEST_DIRECT_LINK_FIXTURE"] == "1",
                includeExpiringSharedDirectLinkPeer: environment["INTERMED_TEST_SHARED_DIRECT_LINK_EXPIRY"] == "1",
                includeRefreshGeneration: environment["INTERMED_TEST_RECOVERY_REFRESH_GENERATION"] == "1"
            )
            usesRecoveryFixture = true
            hasPrivateSession = true
            if let controlID {
                if mode == "expiring" {
                    FixtureControlRegistry.shared.register(controlID: controlID, action: "catalogue-expiry") { [weak self] in
                        guard let self else { return }
                        let realDeadline = Date().addingTimeInterval(2)
                        RecoveryFixtureTestControl.expireCatalogueAccess(at: realDeadline)
                        controlledFixtureClockRevision += 1
                    }
                }
                if environment["INTERMED_TEST_SHARED_DIRECT_LINK_EXPIRY"] == "1" {
                    FixtureControlRegistry.shared.register(controlID: controlID, action: "direct-link-peer-expiry") { [weak self] in
                        guard let self else { return }
                        let realDeadline = Date().addingTimeInterval(2)
                        RecoveryFixtureTestControl.expireSharedDirectLinkPeer(at: realDeadline)
                        controlledFixtureClockRevision += 1
                    }
                }
            }
            return
        }
        #endif
        usesRecoveryFixture = false
        #if DEBUG && targetEnvironment(simulator)
        if Self.sessionLifecycleFixtureEnabled {
            runtime = nil
            sessionLifecycleFixtureActive = true
            hasPrivateSession = true
            if environment["INTERMED_TEST_PRIVATE_CATALOGUE_SNAPSHOT"] == "1" {
                snapshot = NativeCatalogueSnapshot.demo
            }
            return
        }
        #endif
        if Self.signInFixtureEnabled {
            self.runtime = nil
            return
        }
        self.runtime = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)
            .first.map { NativeCatalogueRuntime(directory: $0.appendingPathComponent("InterMEDPrivateCatalogue", isDirectory: true),
                                               account: account) }
    }

    // Reserve the shared form synchronously, before a second tab can schedule another task.
    func submitSignIn(_ action: CatalogueSignIn.Action, currentQuery: @escaping @MainActor () -> String) {
        guard canSignInForCatalogue, !signInLocked, let request = signIn.begin(action) else { return }
        Task {
            switch request.action {
            case .send, .resend:
                do {
                    let address = try await sendCatalogueEmailCode(to: request.address)
                    _ = signIn.finish(request, .sent(address))
                } catch {
                    // Requesting another code already discarded the local token.
                    if signIn.finish(request, .requestFailed) { showsCatalogueCodeRequestError = true }
                }
            case .changeEmail:
                await account.cancelPendingEmailCode()
                _ = signIn.finish(request, .changed)
            case .verify:
                await verifyCatalogueCode(request, currentQuery: currentQuery)
                search(currentQuery())
            }
        }
    }

    private func sendCatalogueEmailCode(to address: String) async throws -> String {
        #if DEBUG && targetEnvironment(simulator)
        if Self.resendFailureFixtureEnabled {
            // The simulator fixture never sends mail or creates an account session.
            guard address == "resend@example.invalid" else { throw AppleCatalogueAccount.Failure.invalidEmail }
            if signIn.sentAddress != nil { throw AppleCatalogueAccount.Failure.transport }
            return address
        }
        if Self.signInFixtureEnabled || Self.sessionLifecycleFixtureEnabled {
            let email = address.trimmingCharacters(in: .whitespacesAndNewlines)
            guard email.hasSuffix("@example.invalid") else { throw AppleCatalogueAccount.Failure.invalidEmail }
            return email
        }
        #endif
        return try await account.sendEmailCode(to: address)
    }

    private func verifyCatalogueCode(_ request: CatalogueSignIn.Request, currentQuery: @MainActor () -> String) async {
        #if DEBUG && targetEnvironment(simulator)
        if Self.sessionLifecycleFixtureEnabled {
            guard request.code == "123456" else {
                if signIn.finish(request, .verificationFailed(.pending)) { showsCatalogueAuthError = true }
                return
            }
            guard signIn.finish(request, .verified) else { return }
            sessionLifecycleFixtureActive = true
            hasPrivateSession = true
            return
        }
        #endif
        guard !Self.signInFixtureEnabled else {
            _ = signIn.finish(request, .verificationFailed(.pending))
            return
        }
        do {
            try await account.verifyEmailCode(request.code)
            guard signIn.finish(request, .verified) else { return }
            didOpenOfficial = false
            hasPrivateSession = true
            await openOfficial(currentQuery: currentQuery)
        } catch {
            let challenge = await account.localEmailChallenge
            guard signIn.finish(request, .verificationFailed(challenge)) else { return }
            showsCatalogueAuthError = true
        }
    }

    func signOutOfCatalogue(query: String) async {
        guard !Self.signInFixtureEnabled, !usesRecoveryFixture, !catalogueAuthBusy, !catalogueIsUpdating, !localDataIsClearing else { return }
        signingOut = true
        defer {
            signingOut = false
            #if DEBUG && targetEnvironment(simulator)
            if SignOutNavigationTrace.enabled {
                SignOutNavigationTrace.logger.notice("milestone=signout-state-complete privateSession=\(self.hasPrivateSession, privacy: .public)")
            }
            #endif
        }
        #if DEBUG && targetEnvironment(simulator)
        if SignOutNavigationTrace.enabled {
            SignOutNavigationTrace.logger.notice("milestone=signout-state-start privateSession=\(self.hasPrivateSession, privacy: .public)")
        }
        #endif
        #if DEBUG && targetEnvironment(simulator)
        sessionLifecycleFixtureActive = false
        #endif
        hasPrivateSession = false
        hasCatalogueGrant = false
        officialSnapshot = nil
        invalidateCatalogueSearchState(query: query)
        #if DEBUG && targetEnvironment(simulator)
        if SignOutNavigationTrace.enabled {
            SignOutNavigationTrace.logger.notice("milestone=signout-search-invalidated privateSession=\(self.hasPrivateSession, privacy: .public) demoSelected=\(self.isDemoSelected, privacy: .public)")
        }
        #endif
        if !isDemoSelected { snapshot = nil }
        signIn = CatalogueSignIn()
        didOpenOfficial = false
        do {
            #if DEBUG && targetEnvironment(simulator)
            if !Self.sessionLifecycleFixtureEnabled { try await account.signOutLocal() }
            #else
            try await account.signOutLocal()
            #endif
            try await runtime?.clearLocalCatalogue()
        } catch { showsCatalogueAuthError = true }
    }

    private let store: LocalPreferencesStore? = {
        #if DEBUG
        // Keep UI tests isolated without permitting an arbitrary file path or
        // adding a launch override to Release builds.
        if let value = ProcessInfo.processInfo.environment["INTERMED_TEST_PREFERENCES_ID"],
           let id = UUID(uuidString: value) {
            let directory = FileManager.default.temporaryDirectory
                .appendingPathComponent("InterMEDUITest-" + id.uuidString, isDirectory: true)
            return LocalPreferencesStore(directory: directory)
        }
        #endif
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)
            .first.map { LocalPreferencesStore(directory: $0.appendingPathComponent("InterMEDNative", isDirectory: true)) }
    }()
    private var didOpen = false

    func openPreferences() {
        guard !didOpen else { return }
        didOpen = true
        guard let store else {
            showsPreferencesError = true
            return
        }
        do {
            preferences = try store.load()
            canSavePreferences = true
        } catch {
            // Never replace an unreadable file or assert that it was empty.
            showsPreferencesError = true
        }
    }

    func openOfficial(currentQuery: @MainActor () -> String) async {
        guard !didOpenOfficial, !catalogueIsUpdating, !localDataIsClearing, let runtime else { return }
        didOpenOfficial = true
        catalogueIsUpdating = true
        catalogueLoadStage = nil
        defer {
            catalogueIsUpdating = false
            catalogueLoadStage = nil
        }
        await runtime.setProgressHandler { [weak self] stage in
            Task { @MainActor in
                self?.catalogueLoadStage = stage
            }
        }
        hasCatalogueGrant = await runtime.hasCurrentGrant
        hasPrivateSession = await privateSessionIsActive
        do {
            officialSnapshot = try await runtime.openOrDownload().map(NativeCatalogueSnapshot.init)
            if !isDemoSelected { snapshot = officialSnapshot; search(currentQuery()) }
        } catch is CancellationError {
            didOpenOfficial = false
        } catch {
            catalogueProblem = true
        }
        hasCatalogueGrant = await runtime.hasCurrentGrant
        hasPrivateSession = await privateSessionIsActive
    }

    func refreshOfficial(query: String) async {
        guard let runtime, !catalogueIsUpdating else { return }
        catalogueIsUpdating = true
        catalogueProblem = false
        catalogueLoadStage = nil
        defer {
            catalogueIsUpdating = false
            catalogueLoadStage = nil
        }
        await runtime.setProgressHandler { [weak self] stage in
            Task { @MainActor in
                self?.catalogueLoadStage = stage
            }
        }
        do {
            #if DEBUG && targetEnvironment(simulator)
            if let slot = damageFixtureSlotOnRefresh {
                damageFixtureSlotOnRefresh = nil
                try Data("corrupt".utf8).write(to: slot, options: .atomic)
            }
            #endif
            officialSnapshot = try await runtime.update().map(NativeCatalogueSnapshot.init)
        } catch {
            catalogueProblem = true
            officialSnapshot = (try? await runtime.current()).map(NativeCatalogueSnapshot.init)
        }
        if !isDemoSelected { snapshot = officialSnapshot; search(query) }
        hasCatalogueGrant = await runtime.hasCurrentGrant
        hasPrivateSession = await privateSessionIsActive
        if !hasCatalogueGrant {
            officialSnapshot = nil
            invalidateCatalogueSearchState(query: query)
            if !isDemoSelected { snapshot = nil }
        }
    }

    var activeOfficialCatalogue: NativeApprovedCatalogue? {
        guard let approved = officialSnapshot?.approved, approved.validUntil > .now else { return nil }
        return approved
    }

    var catalogueDeadline: Date? {
        let actualDeadline = officialSnapshot?.approved?.validUntil
        #if DEBUG && targetEnvironment(simulator)
        _ = controlledFixtureClockRevision
        guard let actualDeadline else { return nil }
        return RecoveryFixtureTestControl.wallClockDeadline(for: actualDeadline)
        #else
        return actualDeadline
        #endif
    }

    private var privateSessionIsActive: Bool {
        get async {
            #if DEBUG && targetEnvironment(simulator)
            if Self.sessionLifecycleFixtureEnabled { return sessionLifecycleFixtureActive }
            #endif
            if usesRecoveryFixture { return true }
            return await account.authorizedUntil != nil
        }
    }

    func clearExpiredCatalogue(query: String) async {
        guard !Self.signInFixtureEnabled else { return }
        let hadPrivateSession = hasPrivateSession
        hasPrivateSession = await privateSessionIsActive
        let catalogueInvalidated = catalogueDeadline.map { $0 <= .now || !hasPrivateSession } == true
        let sessionEnded = hadPrivateSession && !hasPrivateSession
        guard catalogueInvalidated || sessionEnded else { return }
        officialSnapshot = nil
        invalidateCatalogueSearchState(query: query)
        if !isDemoSelected { snapshot = nil }
        if let runtime { hasCatalogueGrant = await runtime.hasCurrentGrant }
    }

    static var fixtureCatalogueEnabled: Bool {
        #if DEBUG
        return ProcessInfo.processInfo.environment["INTERMED_TEST_ENABLE_FIXTURES"] == "1"
        #else
        return false
        #endif
    }

    func showDemo() {
        guard Self.fixtureCatalogueEnabled else { return }
        #if DEBUG
        isDemoSelected = true
        if ProcessInfo.processInfo.environment["INTERMED_TEST_TWIN_CATALOGUE"] == "1" {
            snapshot = NativeCatalogueSnapshot.testTwins
        } else if ProcessInfo.processInfo.environment["INTERMED_TEST_FILTER_SCALE_CATALOGUE"] == "1" {
            snapshot = NativeCatalogueSnapshot.filterScale
        } else if ProcessInfo.processInfo.environment["INTERMED_TEST_PRESENTATION_CATALOGUE"] == "1" {
            snapshot = NativeCatalogueSnapshot.presentationDemo
        } else {
            snapshot = NativeCatalogueSnapshot.demo
        }
        #endif
    }

    func hideDemo(query: String) {
        isDemoSelected = false
        snapshot = officialSnapshot
        search(query)
    }

    var catalogueLoadingTitle: String {
        switch catalogueLoadStage {
        case .openingLocalCopy: return "Se citește catalogul local"
        case .validatingLocalCopy: return "Se validează catalogul local"
        case .preparingSearch: return "Se pregătește căutarea în catalog"
        case .checkingCatalogueSource: return "Se verifică sursa catalogului"
        case .savingVerifiedCopy: return "Se salvează catalogul verificat"
        case nil: return "Se pregătește catalogul ANMDMR"
        }
    }

    func updateSearchFilters(_ filters: CatalogueSearchFilters, query: String,
                             sourceAccessRevision: UUID? = nil) {
        guard let snapshot, snapshot.isCurrentlyAccessible,
              sourceAccessRevision == nil || sourceAccessRevision == snapshot.accessRevision else { return }
        searchFilters = filters
        search(query)
    }

    func clearSearchFilters(query: String) {
        updateSearchFilters(CatalogueSearchFilters(), query: query)
    }

    func search(_ query: String) {
        cancelSearch()
        searchRequest &+= 1
        let request = searchRequest
        let filters = searchFilters
        let normalizedQuery = CatalogueSearchIndex.normalize(query)
        guard let snapshot, !normalizedQuery.isEmpty || !filters.isEmpty else { return }
        let context = ActiveCatalogueSearchContext(normalizedQuery: normalizedQuery,
                                                   filters: filters,
                                                   generation: Array(snapshot.version.utf8),
                                                   accessRevision: snapshot.accessRevision)
        activeSearchContext = context
        isSearching = true
        searchTask = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(65)) }
            catch { return }
            let worker = Task.detached(priority: .userInitiated) { snapshot.search(query, filters: filters) }
            let outcome = await withTaskCancellationHandler {
                await worker.value
            } onCancel: {
                worker.cancel()
            }
            guard !Task.isCancelled, let self, self.searchRequest == request else { return }
            guard self.activeSearchContext == context,
                  let currentSnapshot = self.snapshot,
                  currentSnapshot.isCurrentlyAccessible,
                  currentSnapshot.accessRevision == context.accessRevision,
                  currentSnapshot.version.utf8.elementsEqual(context.generation) else {
                self.activeSearchContext = nil
                self.results = nil
                self.isSearching = false
                return
            }
            self.results = outcome
            self.isSearching = false
            #if DEBUG && targetEnvironment(simulator)
            if SignOutNavigationTrace.enabled {
                SignOutNavigationTrace.logger.notice("milestone=search-committed request=\(request, privacy: .public) hasResults=\(outcome != nil, privacy: .public) total=\(outcome?.total ?? -1, privacy: .public)")
            }
            #endif
        }
    }

    private func invalidateCatalogueSearchState(query: String? = nil) {
        searchFilters = CatalogueSearchFilters()
        cancelSearch()
        if isDemoSelected, snapshot != nil, let query { search(query) }
    }

    private func cancelSearch() {
        searchRequest &+= 1
        searchTask?.cancel()
        searchTask = nil
        activeSearchContext = nil
        results = nil
        isSearching = false
    }

    func recordOpenedSearch(_ query: String) {
        persist { $0.recordOpenedSearch(query, at: .now) }
    }

    func setFavorite(_ medicine: NativeMedicine, saved: Bool) {
        persist { $0.setFavorite(productID: medicine.id, commercialName: medicine.name, saved: saved) }
    }

    func removeFavorite(_ favorite: NativeFavorite) {
        persist { $0.setFavorite(productID: favorite.productID, commercialName: favorite.commercialName, saved: false) }
    }

    func restoreFavorites(_ preview: NativeFavoritesRestorePreview) -> NativeFavoritesRestorePreview.RestoreResult? {
        let result = preview.restore(into: preferences)
        return persist { $0 = result.preferences } ? result : nil
    }

    func clearRecents() {
        persist { $0.clearRecents() }
    }

    func clearLocalData() async -> Bool {
        guard canSavePreferences, !catalogueAuthBusy, !catalogueIsUpdating, !localDataIsClearing, let store else { return false }
        localDataIsClearing = true
        defer { localDataIsClearing = false }
        // Remove the view even if the operation only partially completes.
        isDemoSelected = false
        snapshot = nil
        officialSnapshot = nil
        invalidateCatalogueSearchState()
        do {
            try await runtime?.clearLocalCatalogue()
            let empty = LocalPreferences()
            try store.save(empty)
            preferences = empty
            catalogueProblem = false
            return true
        } catch {
            showsClearError = true
            return false
        }
    }

    @discardableResult
    private func persist(_ mutate: (inout LocalPreferences) -> Void) -> Bool {
        guard canSavePreferences, !localDataIsClearing, let store else { return false }
        var candidate = preferences
        mutate(&candidate)
        do {
            try store.save(candidate)
            preferences = candidate
            return true
        } catch {
            showsPreferencesError = true
            return false
        }
    }
}

struct NativeMedicine: Identifiable, Sendable {
    let id: String
    let name: String
    let ingredient: String?
    let strength: String?
    let form: String?
    let cim: String?
    let atc: String?
    let manufacturer: String?
    var sourceLabel: String? = nil
    var sourceVersion: String? = nil
    var sourceRecord: String? = nil
    var fieldState: [String: CatalogueDisplayField] = [:]
    var status: String? = nil
    var linkedIngredients: [CatalogueIngredientDetail] = []
    var regulatoryDocuments: [CatalogueRegulatoryDocumentDetail] = []

    var rowIdentity: CatalogueProductIdentity { .init(id) }

    var searchRecord: CatalogueSearchRecord {
        CatalogueSearchRecord(productID: id, commercialName: name,
                              searchText: [ingredient, manufacturer].compactMap { $0 },
                              searchCodes: [cim, atc].compactMap { $0 },
                              activeSubstance: ingredient, strength: strength, form: form)
    }
}

/// The demonstration is compiled separately from any approved local catalogue.
struct NativeCatalogueSnapshot: Sendable {
    let version: String
    let accessRevision: UUID
    let approved: NativeApprovedCatalogue?
    private let demoIndex: CatalogueSearchIndex?
    private let medicines: [CatalogueProductIdentity: NativeMedicine]

    var isDemo: Bool { approved == nil }
    var isCurrentlyAccessible: Bool { approved?.isCurrentlyValid ?? true }

    init(version: String, medicines: [NativeMedicine]) throws {
        self.version = version
        accessRevision = UUID()
        approved = nil
        demoIndex = try CatalogueSearchIndex(medicines.map(\.searchRecord))
        self.medicines = Dictionary(uniqueKeysWithValues: medicines.map { ($0.rowIdentity, $0) })
    }

    init(_ approved: NativeApprovedCatalogue) {
        version = approved.manifest.version
        accessRevision = UUID()
        self.approved = approved
        demoIndex = nil
        medicines = [:]
    }

    var filterFacets: CatalogueFilterFacets {
        approved?.filterFacets ?? demoIndex?.filterFacets ?? CatalogueFilterFacets()
    }

    func search(_ query: String, filters: CatalogueSearchFilters = CatalogueSearchFilters()) -> CatalogueSearchResults? {
        approved?.search(query, filters: filters) ?? demoIndex?.search(query, filters: filters)
    }

    func availableFilterValues(for dimension: CatalogueFilterDimension, query: String,
                               filters: CatalogueSearchFilters) -> [String]? {
        approved?.availableFilterValues(for: dimension, query: query, filters: filters)
            ?? demoIndex?.availableFilterValues(for: dimension, query: query, filters: filters)
    }

    func favoriteAvailability(_ id: String) -> NativeFavoriteAvailability {
        if let approved { return approved.favoriteAvailability(id) }
        return medicines[.init(id)] == nil ? .notCheckable : .available
    }

    func regulatoryDocumentResolution(
        productID: String,
        documentID: String
    ) -> CatalogueDocumentDirectLinkResolution? {
        approved?.regulatoryDocumentResolution(productID: productID, documentID: documentID)
    }

    func verifiedRegulatoryDocumentURL(productID: String, documentID: String) -> URL? {
        approved?.verifiedRegulatoryDocumentURL(productID: productID, documentID: documentID)
    }

    func medicine(_ id: String) -> NativeMedicine? {
        guard let item = approved?.medicine(id) else { return medicines[.init(id)] }
        return NativeMedicine(
            id: item.id, name: item.name, ingredient: item.originalDCI.value, strength: item.strength.value,
            form: item.form.value, cim: item.cim.value, atc: item.atcCodes.isEmpty ? nil : item.atcCodes.joined(separator: ", "),
            manufacturer: item.manufacturers.isEmpty ? nil : item.manufacturers.joined(separator: ", "),
            sourceLabel: item.sourceName, sourceVersion: item.sourceVersion, sourceRecord: item.sourceRecordKey,
            fieldState: [
                "ingredient": item.originalDCI, "strength": item.strength, "form": item.form, "cim": item.cim,
                "route": item.route, "pack": item.pack, "authorizationNumber": item.authorizationNumber,
                "authorizationDate": item.authorizationDate, "authorizationStatus": item.authorizationStatus,
                "authorizationHolder": item.authorizationHolder
            ],
            status: item.status, linkedIngredients: item.linkedIngredients,
            regulatoryDocuments: item.regulatoryDocuments
        )
    }

    #if DEBUG
    static let filterScale: NativeCatalogueSnapshot? = {
        let generated = (0..<160).map { index in
            NativeMedicine(id: String(format: "demo-scale-%03d", index),
                           name: String(format: "Scalvol %03d", index),
                           ingredient: String(format: "Substanță fictivă %03d", index),
                           strength: String(format: "%d unități fictive", index + 1),
                           form: "Comprimat scalar demonstrativ",
                           cim: nil, atc: nil, manufacturer: nil)
        }
        let compound = NativeMedicine(id: "demo-scale-compound", name: "Compus fictional",
                                      ingredient: "Șirexină compusă", strength: "10 mg/5 ml",
                                      form: "Sirop demonstrativ", cim: nil, atc: nil, manufacturer: nil)
        return try? NativeCatalogueSnapshot(version: "InterMED · Fictiv filtre", medicines: generated + [compound])
    }()

    static let testTwins = try? NativeCatalogueSnapshot(version: "InterMED · Fictiv 1", medicines:
        ["A", "B"].map { suffix in
            NativeMedicine(id: "test-twin-" + suffix, name: "Dublivol",
                           ingredient: "Dublivolină", strength: "10 unități fictive",
                           form: "Comprimat demonstrativ", cim: nil, atc: nil,
                           manufacturer: "Producător fictiv " + suffix, sourceRecord: "FICT-" + suffix,
                           linkedIngredients: suffix == "A" ? [
                            .init(id: "test-composition-A", sourceText: "Ingredient ficțional exact",
                                  mapping: .unresolved, preferredName: "Denumire candidată fictivă",
                                  dci: .present("DCI candidat nesigur"), strength: .present("1,000 mg"),
                                  qualityNotes: [.ambiguousDecimal])
                           ] : [],
                           regulatoryDocuments: suffix == "A" ? [
                            .init(id: "test-document-A", type: "PIL", title: .present("Prospect fictiv"),
                                  language: .present("ro"), version: .present("fictiv-2026-01"),
                                  publishedAt: .present("2026-01-01"), retrievedAt: .missing,
                                  lastCheckedAt: "2026-01-02T12:00:00Z",
                                  sourceName: "Sursă fictivă", sourceVersion: "fictiv-1",
                                  cacheRightsStatus: "not-assessed", hasCachedReference: false, linkState: .notEnabled)
                           ] : [])
        } + [
            NativeMedicine(id: "test-rcp-only", name: "RCPFictiv",
                           ingredient: "RCPFictivină", strength: "5 unități fictive",
                           form: "Soluție demonstrativă", cim: nil, atc: nil,
                           manufacturer: "Producător fictiv RCP", sourceRecord: "FICT-RCP",
                           regulatoryDocuments: [
                            .init(id: "test-document-rcp-only", type: "RCP", title: .present("RCP fictiv"),
                                  language: .present("ro"), version: .present("fictiv-rcp-2026-01"),
                                  publishedAt: .present("2026-01-03"), retrievedAt: .missing,
                                  lastCheckedAt: "2026-01-04T12:00:00Z",
                                  sourceName: "Sursă fictivă", sourceVersion: "fictiv-1",
                                  cacheRightsStatus: "not-assessed", hasCachedReference: false, linkState: .notEnabled)
                           ]),
            NativeMedicine(id: "test-invalid-cim", name: "Plusvol",
                           ingredient: "Plusvolină", strength: "7 unități fictive",
                           form: "Comprimat demonstrativ", cim: "FICT+CIM+004", atc: nil,
                           manufacturer: "Producător fictiv plus", sourceRecord: "FICT-PLUS"),
            NativeMedicine(id: "test-dci-twin-A", name: "Colizivol",
                           ingredient: "Alfabolina", strength: "5 unități fictive",
                           form: "Comprimat demonstrativ", cim: nil, atc: nil,
                           manufacturer: "Producător fictiv comun", sourceRecord: "FICT-DCI"),
            NativeMedicine(id: "test-dci-twin-B", name: "Colizivol",
                           ingredient: "Betabolina", strength: "5 unități fictive",
                           form: "Comprimat demonstrativ", cim: nil, atc: nil,
                           manufacturer: "Producător fictiv comun", sourceRecord: "FICT-DCI")
        ]
    )

    static let presentationDemo: NativeCatalogueSnapshot? = {
        func product(id: String, name: String = "Fictionalmos 500 mg", ingredient: String = "AMOXICILLINUM",
                     strength: String, form: String, cim: String, pack: String) -> NativeMedicine {
            var product = NativeMedicine(id: id, name: name, ingredient: ingredient,
                                         strength: strength, form: form, cim: cim, atc: nil,
                                         manufacturer: "Producător fictiv de prezentare")
            product.fieldState = ["pack": .present(pack), "cim": .present(cim)]
            return product
        }
        return try? NativeCatalogueSnapshot(version: "InterMED · Fictiv prezentări", medicines: [
            product(id: "demo-presentation-pack-10", strength: "500mg", form: "COMPR. FILM.",
                    cim: "FICT-CIM-P010", pack: "Cutie fictivă cu 1 blist. PVC/Al x 10 compr. film."),
            product(id: "demo-presentation-pack-20", strength: "500mg", form: "COMPR. FILM.",
                    cim: "FICT-CIM-P020", pack: "Cutie fictivă cu 1 blist. PVC/Al x 20 compr. film."),
            product(id: "demo-presentation-capsule", name: "Fictionalcilin ATB 500 mg",
                    strength: "500mg", form: "CAPS.", cim: "FICT-CIM-P500",
                    pack: "Cutie fictivă cu 1 blist. PVC/Al x 12 caps."),
            product(id: "demo-presentation-strength-250", name: "Fictionalmos 250 mg",
                    strength: "250mg", form: "COMPR. FILM.", cim: "FICT-CIM-P250",
                    pack: "Cutie fictivă cu 1 blist. PVC/Al x 10 compr. film."),
            product(id: "demo-presentation-release-prolonged", name: "Eliberomos 500 mg",
                    ingredient: "ELIBERINUM", strength: "500mg", form: "COMPR. CU ELIB. PREL.",
                    cim: "FICT-CIM-PREL", pack: "Cutie fictivă x 10 compr. cu elib. prel."),
            product(id: "demo-presentation-release-modified", name: "Eliberomos Modificat 500 mg",
                    ingredient: "ELIBERINUM", strength: "500mg", form: "COMPR. CU ELIB. MODIF.",
                    cim: "FICT-CIM-MODIF", pack: "Cutie fictivă x 10 compr. cu elib. modif.")
        ])
    }()

    static let demo = try? NativeCatalogueSnapshot(version: "InterMED · Fictiv 1", medicines: [
        NativeMedicine(id: "demo-fictivol-50", name: "Fictivol 50", ingredient: "Fictivolină",
                       strength: "50 unități fictive", form: "Comprimat demonstrativ",
                       cim: "FICT-CIM-001", atc: nil, manufacturer: "Producător fictiv"),
        NativeMedicine(id: "demo-sirex-20", name: "Șirex 20", ingredient: "Șirexină",
                       strength: "20 unități fictive", form: "Capsulă demonstrativă",
                       cim: "FICT-CIM-002", atc: nil, manufacturer: nil),
        NativeMedicine(id: "demo-sirex-40", name: "Șirex 40", ingredient: "Șirexină",
                       strength: "40 unități fictive", form: "Capsulă demonstrativă",
                       cim: "FICT-CIM-003", atc: nil, manufacturer: nil)
    ])
    #endif
}
