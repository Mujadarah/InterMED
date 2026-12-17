import CoreFoundation
import Foundation

public struct NativeFavoritesRestorePreview: Equatable, Sendable {
    public let exportedAt: Date
    public let newCount: Int
    public let existingCount: Int
    public let duplicateCount: Int
    public let ignoredRecentSearchCount: Int
    fileprivate let entries: [RestoreEntry]

    fileprivate struct RestoreEntry: Equatable, Sendable {
        let productID: String
        let createdAt: Date
    }

    public struct RestoreResult: Equatable, Sendable {
        public let preferences: LocalPreferences
        public let addedCount: Int
        public let existingCount: Int
    }

    /// Recalculate at confirmation so the result describes the data actually saved.
    public func restore(into preferences: LocalPreferences) -> RestoreResult {
        var next = preferences
        var existing = 0
        for entry in entries {
            if next.isFavorite(entry.productID) {
                existing += 1
            } else {
                next.setFavorite(productID: entry.productID, commercialName: "", saved: true, at: entry.createdAt)
            }
        }
        return .init(preferences: next, addedCount: entries.count - existing, existingCount: existing)
    }

    public func applying(to preferences: LocalPreferences) -> LocalPreferences {
        restore(into: preferences).preferences
    }
}

public enum PreferencesBackup: Sendable {
    public enum Failure: Error, Equatable, Sendable {
        case tooLarge, invalidJSON, invalidFormat, unsupportedVersion, invalidShape, invalidProductID, tooManyFavorites
    }

    public static let maxBytes = 1_048_576
    public static let maxFavorites = 5_000
    private static let timestampPattern = #"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$"#

    public static func preview(_ bytes: Data, current: LocalPreferences) throws -> NativeFavoritesRestorePreview {
        guard bytes.count <= maxBytes else { throw Failure.tooLarge }
        guard let json = try? JSONSerialization.jsonObject(with: bytes, options: [.fragmentsAllowed]) else { throw Failure.invalidJSON }
        guard let root = json as? [String: Any] else { throw Failure.invalidShape }
        guard root["format"] as? String == "intermed-preferences" else { throw Failure.invalidFormat }
        guard let version = root["version"] as? NSNumber, CFGetTypeID(version) != CFBooleanGetTypeID(),
              version.doubleValue == 1 else { throw Failure.unsupportedVersion }
        guard let date = timestamp(root["exportedAt"]),
              let favorites = root["favorites"] as? [Any],
              let recents = root["recentSearches"] as? [Any] else { throw Failure.invalidShape }
        guard favorites.count <= maxFavorites else { throw Failure.tooManyFavorites }

        var seen = Set<Data>()
        var entries: [NativeFavoritesRestorePreview.RestoreEntry] = []
        var duplicates = 0
        var existing = 0
        for value in favorites {
            guard let row = value as? [String: Any] else { throw Failure.invalidShape }
            guard let id = row["productId"] as? String, CatalogueSnapshotReferences.validID(id, prefix: "mp")
            else { throw Failure.invalidProductID }
            guard let createdAt = timestamp(row["createdAt"]), row["lastKnownDisplayName"] is String,
                  let status = row["status"] as? String, ["available", "removed", "unresolved"].contains(status),
                  let datasetID = row["lastKnownDatasetVersionId"],
                  datasetID is NSNull || (datasetID as? String).map({ CatalogueSnapshotReferences.validID($0, prefix: "dv") }) == true
            else { throw Failure.invalidShape }
            guard seen.insert(Data(id.utf8)).inserted else { duplicates += 1; continue }
            if current.isFavorite(id) { existing += 1 }
            entries.append(.init(productID: id, createdAt: createdAt))
        }
        return .init(exportedAt: date, newCount: entries.count - existing, existingCount: existing,
                     duplicateCount: duplicates, ignoredRecentSearchCount: recents.count, entries: entries)
    }

    public static func export(_ preferences: LocalPreferences, at now: Date) throws -> Data {
        let clock = ISO8601DateFormatter()
        clock.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let favorites: [[String: Any]] = preferences.favorites.compactMap { item in
            // Simulator demo IDs are not interoperable medication identities.
            guard CatalogueSnapshotReferences.validID(item.productID, prefix: "mp") else { return nil }
            return [
                "productId": item.productID,
                "createdAt": clock.string(from: item.createdAt ?? now),
                "lastKnownDisplayName": item.commercialName,
                "lastKnownDatasetVersionId": NSNull(),
                "status": "unresolved"
            ]
        }
        guard favorites.count <= maxFavorites else { throw Failure.tooManyFavorites }
        let recents: [[String: Any]] = preferences.visibleRecents(at: now).map {
            ["id": $0.id, "query": $0.query, "occurredAt": clock.string(from: $0.openedAt),
             "lastKnownDatasetVersionId": NSNull()]
        }
        let export: [String: Any] = [
            "format": "intermed-preferences", "version": 1, "exportedAt": clock.string(from: now),
            "favorites": favorites, "recentSearches": recents
        ]
        let data = try JSONSerialization.data(withJSONObject: export, options: [.sortedKeys, .prettyPrinted])
        guard data.count <= maxBytes else { throw Failure.tooLarge }
        return data
    }

    private static func timestamp(_ value: Any?) -> Date? {
        guard let raw = value as? String, raw.utf8.count <= 40,
              raw.range(of: timestampPattern, options: .regularExpression) != nil else { return nil }
        let clock = ISO8601DateFormatter()
        clock.formatOptions = raw.contains(".") ? [.withInternetDateTime, .withFractionalSeconds] : [.withInternetDateTime]
        return clock.date(from: raw)
    }
}
