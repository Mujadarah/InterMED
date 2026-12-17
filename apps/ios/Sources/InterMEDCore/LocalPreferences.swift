import Foundation

public struct NativeFavorite: Codable, Equatable, Identifiable, Sendable {
    public let productID: String
    public let commercialName: String
    public let createdAt: Date?
    public var id: CatalogueProductIdentity { .init(productID) }
}

/// A snapshot's scope must be established before interpreting a missing ID.
public enum NativeFavoriteAvailability: Equatable, Sendable {
    case notCheckable, notListed, available, removed, unresolved

    public init(checked: Bool, sourceStatus: String?) {
        guard checked else { self = .notCheckable; return }
        switch sourceStatus {
        case nil: self = .notListed
        case "active": self = .available
        case "removed": self = .removed
        default: self = .unresolved
        }
    }
}

public struct NativeRecentSearch: Codable, Equatable, Identifiable, Sendable {
    public let query: String
    public let openedAt: Date
    public var id: String { CatalogueSearchIndex.normalize(query) }
}

/// Preferences are independent of catalogue activation and are not patient records.
public struct LocalPreferences: Codable, Equatable, Sendable {
    public private(set) var favorites: [NativeFavorite] = []
    private var recents: [NativeRecentSearch] = []
    public init() {}

    public mutating func setFavorite(productID: String, commercialName: String, saved: Bool, at now: Date = .now) {
        guard !productID.isEmpty else { return }
        if saved {
            if !favorites.contains(where: { $0.productID.utf8.elementsEqual(productID.utf8) }) {
                favorites.append(NativeFavorite(productID: productID, commercialName: commercialName, createdAt: now))
            }
        } else {
            favorites.removeAll { $0.productID.utf8.elementsEqual(productID.utf8) }
        }
    }

    public func isFavorite(_ productID: String) -> Bool {
        favorites.contains { $0.productID.utf8.elementsEqual(productID.utf8) }
    }

    public mutating func recordOpenedSearch(_ query: String, at now: Date) {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized = CatalogueSearchIndex.normalize(trimmed)
        guard !normalized.isEmpty else { return }
        recents.removeAll { $0.id == normalized }
        recents.append(NativeRecentSearch(query: trimmed, openedAt: now))
        recents = visibleRecents(at: now)
    }

    public func visibleRecents(at now: Date) -> [NativeRecentSearch] {
        let cutoff = now.addingTimeInterval(-30 * 24 * 60 * 60)
        return Array(recents.filter { $0.openedAt >= cutoff }.sorted {
            if $0.openedAt != $1.openedAt { return $0.openedAt > $1.openedAt }
            return $0.id > $1.id
        }.prefix(10))
    }

    public mutating func clearRecents() { recents.removeAll() }
}

public struct LocalPreferencesStore: Sendable {
    private let directory: URL
    private var file: URL { directory.appendingPathComponent("preferences-v1.json") }

    public init(directory: URL) { self.directory = directory }

    public func load() throws -> LocalPreferences {
        do {
            return try JSONDecoder().decode(LocalPreferences.self, from: Data(contentsOf: file))
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return LocalPreferences()
        }
    }

    public func save(_ preferences: LocalPreferences) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(preferences)
        #if os(iOS)
        var location = directory
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try location.setResourceValues(flags)
        try data.write(to: file, options: [.atomic, .completeFileProtection])
        #else
        try data.write(to: file, options: .atomic)
        #endif
    }
}
