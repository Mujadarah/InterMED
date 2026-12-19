import Foundation
import XCTest
@testable import InterMEDCore

final class LocalReferenceTests: XCTestCase {
    func testRomanianSearchPreservesVerbatimSourceAndRanksMatches() throws {
        let index = try CatalogueSearchIndex([
            entry("c", "Produs Șir lung"), entry("b", "Şir Forte"),
            entry("a", "Șir"), entry("w", "Alt nume", text: ["ȘIR"])
        ])
        let result = index.search("  şÎR ")
        XCTAssertEqual(result.matches.map(\.productID), ["w", "a", "b", "c"])
        XCTAssertEqual(result.matches.map(\.rank), [.exact, .exact, .prefix, .partial])
        XCTAssertEqual(result.matches[1].commercialName, "Șir")
        XCTAssertTrue(index.search(" \n\t ").matches.isEmpty)
    }

    func testCIMAndATCArePrefixOnlyAndRankingIsStable() throws {
        let index = try CatalogueSearchIndex([
            entry("b", "Same", codes: ["N02BE01", "C0000084"]),
            entry("a", "Same", codes: ["N02BE01", "C0000084"]),
            entry("z", "Unrelated")
        ])
        let response = index.search("n02be", limit: 1)
        XCTAssertEqual(response.matches.map(\.productID), ["a"])
        XCTAssertEqual(response.matches.first?.rank, .prefix)
        XCTAssertEqual(response.total, 2)
        XCTAssertTrue(response.truncated)
        XCTAssertTrue(index.search("02BE").matches.isEmpty)
        XCTAssertEqual(index.search("c0000084", limit: 0).total, 2)
        XCTAssertEqual(index.search("c0000084").matches.first?.rank, .exact)
    }

    func testIndexRejectsDuplicateIDsAndBoundsResults() throws {
        XCTAssertThrowsError(try CatalogueSearchIndex([entry("a", "Same"), entry("a", "Other")]))
        let result = try CatalogueSearchIndex((0..<80).map { entry("p\($0)", "Produs \($0)") })
            .search("produs", limit: 500)
        XCTAssertEqual(result.matches.count, 50)
        XCTAssertEqual(result.total, 80)
    }

    func testLocalPreferencesSurviveReopenAndHistoryExpires() throws {
        let calendar = Calendar(identifier: .gregorian)
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let old = calendar.date(byAdding: .day, value: -31, to: now)!
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = LocalPreferencesStore(directory: folder)
        var preferences = try store.load()
        preferences.recordOpenedSearch("şir", at: old)
        preferences.recordOpenedSearch("Şir forte", at: now)
        preferences.recordOpenedSearch("șir FORTE", at: now.addingTimeInterval(1))
        preferences.setFavorite(productID: "stable-id", commercialName: "Șir", saved: true)
        try store.save(preferences)
        let reopened = try LocalPreferencesStore(directory: folder).load()
        XCTAssertEqual(reopened.favorites.map(\.productID), ["stable-id"])
        XCTAssertEqual(reopened.visibleRecents(at: now.addingTimeInterval(1)).map(\.query), ["șir FORTE"])
    }

    func testOfflineFavoriteRemovalPersistsAfterReopeningStore() throws {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let originalStore = LocalPreferencesStore(directory: folder)
        var original = LocalPreferences()
        original.setFavorite(productID: "fictional-remove", commercialName: "Fictional A", saved: true, at: now)
        original.setFavorite(productID: "fictional-keep", commercialName: "Fictional B", saved: true, at: now)
        try originalStore.save(original)

        let offlineStore = LocalPreferencesStore(directory: folder)
        var preferences = try offlineStore.load()
        XCTAssertEqual(preferences.favorites.map(\.productID), ["fictional-remove", "fictional-keep"])
        preferences.setFavorite(productID: "fictional-remove", commercialName: "Fictional A", saved: false, at: now)
        try offlineStore.save(preferences)

        let reopened = try LocalPreferencesStore(directory: folder).load()
        XCTAssertEqual(reopened.favorites, original.favorites.filter { $0.productID == "fictional-keep" })
    }

    func testReasonablyBoundedRecentHistoryAndPlainlyEmptyFavorites() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        var preferences = LocalPreferences()
        for i in 0..<13 {
            preferences.recordOpenedSearch("termen \(i)", at: now.addingTimeInterval(Double(i)))
        }
        preferences.recordOpenedSearch("  ", at: now.addingTimeInterval(13))
        XCTAssertEqual(preferences.visibleRecents(at: now.addingTimeInterval(14)).count, 10)
        XCTAssertEqual(preferences.visibleRecents(at: now.addingTimeInterval(14)).first?.query, "termen 12")
        preferences.setFavorite(productID: "p", commercialName: "Test", saved: true)
        preferences.setFavorite(productID: "p", commercialName: "Test", saved: false)
        XCTAssertTrue(preferences.favorites.isEmpty)
        preferences.clearRecents()
        XCTAssertTrue(preferences.visibleRecents(at: now).isEmpty)
    }

    func testFavoriteAvailabilityDoesNotInferRemovalFromAbsence() {
        XCTAssertEqual(NativeFavoriteAvailability(checked: false, sourceStatus: "removed"), .notCheckable)
        XCTAssertEqual(NativeFavoriteAvailability(checked: false, sourceStatus: nil), .notCheckable)
        XCTAssertEqual(NativeFavoriteAvailability(checked: true, sourceStatus: nil), .notListed)
        XCTAssertEqual(NativeFavoriteAvailability(checked: true, sourceStatus: "active"), .available)
        XCTAssertEqual(NativeFavoriteAvailability(checked: true, sourceStatus: "removed"), .removed)
        XCTAssertEqual(NativeFavoriteAvailability(checked: true, sourceStatus: "unresolved"), .unresolved)
        XCTAssertEqual(NativeFavoriteAvailability(checked: true, sourceStatus: "unexpected"), .unresolved)
    }

    private func entry(_ id: String, _ name: String, text: [String] = [], codes: [String] = []) -> CatalogueSearchRecord {
        .init(productID: id, commercialName: name, searchText: text, searchCodes: codes)
    }
}
