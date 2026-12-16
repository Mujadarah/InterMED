import Foundation
import InterMEDCore
import Observation

@MainActor
@Observable
final class NativeReferenceState {
    private(set) var preferences = LocalPreferences()
    private(set) var snapshot: NativeCatalogueSnapshot?
    private(set) var results: CatalogueSearchResults?
    private(set) var canSavePreferences = false
    var showsPreferencesError = false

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

    func showDemo() {
        snapshot = NativeCatalogueSnapshot.demo
    }

    func hideDemo() {
        snapshot = nil
        results = nil
    }

    func search(_ query: String) {
        results = snapshot?.index.search(query)
    }

    func recordOpenedSearch(_ query: String) {
        persist { $0.recordOpenedSearch(query, at: .now) }
    }

    func setFavorite(_ medicine: NativeMedicine, saved: Bool) {
        persist { $0.setFavorite(productID: medicine.id, commercialName: medicine.name, saved: saved) }
    }

    func restoreFavorites(_ preview: NativeFavoritesRestorePreview) {
        persist { $0 = preview.applying(to: $0) }
    }

    func clearRecents() {
        persist { $0.clearRecents() }
    }

    private func persist(_ mutate: (inout LocalPreferences) -> Void) {
        guard canSavePreferences, let store else { return }
        var candidate = preferences
        mutate(&candidate)
        do {
            try store.save(candidate)
            preferences = candidate
        } catch {
            showsPreferencesError = true
        }
    }
}

struct NativeMedicine: Identifiable {
    let id: String
    let name: String
    let ingredient: String?
    let strength: String?
    let form: String?
    let cim: String?
    let atc: String?
    let manufacturer: String?

    var rowDescription: String? {
        let values = [ingredient, strength, form].compactMap { $0 }
        return values.isEmpty ? nil : values.joined(separator: " · ")
    }

    var searchRecord: CatalogueSearchRecord {
        CatalogueSearchRecord(productID: id, commercialName: name,
                              searchText: [ingredient, manufacturer].compactMap { $0 },
                              searchCodes: [cim, atc].compactMap { $0 })
    }
}

/// Compile-time fictional examples only. Backend records never enter the source bundle.
struct NativeCatalogueSnapshot {
    let version: String
    let index: CatalogueSearchIndex
    private let medicines: [String: NativeMedicine]

    init(version: String, medicines: [NativeMedicine]) throws {
        self.version = version
        index = try CatalogueSearchIndex(medicines.map(\.searchRecord))
        self.medicines = Dictionary(uniqueKeysWithValues: medicines.map { ($0.id, $0) })
    }

    func medicine(_ id: String) -> NativeMedicine? { medicines[id] }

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
}
