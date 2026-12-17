import Foundation
import XCTest
@testable import InterMEDCore

final class PreferencesBackupTests: XCTestCase {
    private let date = Date(timeIntervalSince1970: 1_767_225_600)
    private let first = "mp\u{1f}fictional\u{1f}one"
    private let second = "mp\u{1f}fictional\u{1f}two"

    func testPreviewAndMergeIgnoreImportedLabelsAndSearches() throws {
        var local = LocalPreferences()
        local.setFavorite(productID: first, commercialName: "Local name", saved: true, at: date)
        local.recordOpenedSearch("local search", at: date)
        let bytes = try encoded(favorites: [row(first), row(second), row(second)], recents: [["query": "not imported"]])
        let preview = try PreferencesBackup.preview(bytes, current: local)
        XCTAssertEqual(preview.newCount, 1)
        XCTAssertEqual(preview.existingCount, 1)
        XCTAssertEqual(preview.duplicateCount, 1)
        XCTAssertEqual(preview.ignoredRecentSearchCount, 1)
        let merged = preview.applying(to: local)
        XCTAssertEqual(merged.favorites.map(\.commercialName), ["Local name", ""])
        XCTAssertEqual(merged.visibleRecents(at: date).map(\.query), ["local search"])
        XCTAssertEqual(preview.applying(to: merged), merged)
    }

    func testRestoreCountsCurrentFavoritesRatherThanStalePreview() throws {
        let bytes = try encoded(favorites: [row(first), row(second), row(second)])
        let preview = try PreferencesBackup.preview(bytes, current: LocalPreferences())
        XCTAssertEqual(preview.newCount, 2)
        var current = LocalPreferences()
        current.setFavorite(productID: second, commercialName: "Added after preview", saved: true, at: date)
        current.recordOpenedSearch("keep this query", at: date)

        let restore = preview.restore(into: current)
        XCTAssertEqual(restore.addedCount, 1)
        XCTAssertEqual(restore.existingCount, 1)
        XCTAssertEqual(restore.preferences.favorites.map(\.commercialName), ["Added after preview", ""])
        XCTAssertEqual(restore.preferences.visibleRecents(at: date).map(\.query), ["keep this query"])
        let repeated = preview.restore(into: restore.preferences)
        XCTAssertEqual(repeated.addedCount, 0)
        XCTAssertEqual(repeated.existingCount, 2)
        XCTAssertEqual(repeated.preferences, restore.preferences)
    }

    func testExportRoundTripKeepsCanonicalIDsAndDoesNotExportDemoFavorites() throws {
        var local = LocalPreferences()
        local.setFavorite(productID: first, commercialName: "Fictiv", saved: true, at: date)
        local.setFavorite(productID: "demo-fictivol-50", commercialName: "Demo", saved: true, at: date)
        local.recordOpenedSearch("local search", at: date)
        let bytes = try PreferencesBackup.export(local, at: date)
        let roundTrip = try PreferencesBackup.preview(bytes, current: LocalPreferences())
        XCTAssertEqual(roundTrip.newCount, 1)
        XCTAssertEqual(roundTrip.ignoredRecentSearchCount, 1)
        XCTAssertEqual(roundTrip.applying(to: LocalPreferences()).favorites.first?.createdAt, date)
    }

    func testRejectsOversizeUnsupportedVersionAndMalformedIdentity() throws {
        let local = LocalPreferences()
        XCTAssertThrowsError(try PreferencesBackup.preview(Data(repeating: 0, count: PreferencesBackup.maxBytes + 1), current: local))
        for version in [true as Any, 2] {
            XCTAssertThrowsError(try PreferencesBackup.preview(encoded(favorites: [], version: version), current: local))
        }
        XCTAssertThrowsError(try PreferencesBackup.preview(encoded(favorites: [row("demo-id")]), current: local)) {
            XCTAssertEqual($0 as? PreferencesBackup.Failure, .invalidProductID)
        }
        var corrupt = row(first)
        corrupt["createdAt"] = "2026-01-01"
        XCTAssertThrowsError(try PreferencesBackup.preview(encoded(favorites: [corrupt]), current: local))
    }

    private func row(_ id: String) -> [String: Any] {
        ["productId": id, "createdAt": "2026-01-01T00:00:00.000Z",
         "lastKnownDisplayName": "Do not import", "lastKnownDatasetVersionId": NSNull(), "status": "available"]
    }

    private func encoded(favorites: [[String: Any]], recents: [[String: Any]] = [],
                         version: Any = 1) throws -> Data {
        try JSONSerialization.data(withJSONObject: [
            "format": "intermed-preferences", "version": version, "exportedAt": "2026-01-01T02:00:00+02:00",
            "favorites": favorites, "recentSearches": recents
        ])
    }
}
