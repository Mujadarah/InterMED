import Foundation
import XCTest

final class InterMEDUITests: XCTestCase {
    @MainActor
    func testFictionalCatalogueSearchBackAndFavoriteSurvivesRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let isolationID = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = isolationID
        app.launch()

        let catalogue = app.tabBars.buttons["Catalog"]
        let favorites = app.tabBars.buttons["Favorite"]
        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(app.staticTexts["Niciun catalog disponibil"].waitForExistence(timeout: 10))

        settings.tap()
        let openDemo = app.buttons["open-demo-catalogue"]
        XCTAssertTrue(openDemo.waitForExistence(timeout: 5))
        openDemo.tap()
        let confirmDemo = app.buttons["Deschide datele fictive"]
        XCTAssertTrue(confirmDemo.waitForExistence(timeout: 5))
        confirmDemo.tap()
        catalogue.tap()

        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("sirex")
        let smallProduct = app.buttons["catalogue-product-demo-sirex-20"]
        let largeProduct = app.buttons["catalogue-product-demo-sirex-40"]
        XCTAssertTrue(smallProduct.waitForExistence(timeout: 5))
        XCTAssertTrue(largeProduct.exists)
        largeProduct.tap()

        let title = app.staticTexts["medication-detail-name"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Șirex 40")
        let toggle = app.buttons["toggle-medication-favorite"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        XCTAssertEqual(toggle.label, "Adaugă la Favorite")
        toggle.tap()
        XCTAssertEqual(toggle.label, "Elimină din Favorite")

        let back = app.navigationBars.buttons.matching(NSPredicate(format: "identifier != %@", "toggle-medication-favorite")).firstMatch
        XCTAssertTrue(back.exists)
        back.tap()
        XCTAssertTrue(largeProduct.waitForExistence(timeout: 5))
        XCTAssertEqual(search.value as? String, "sirex")

        if !favorites.isHittable {
            // Search presentation may cover the tab bar. Exiting it here
            // comes after verifying the original query survived Back.
            let cancel = app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "Anulați", "Anulează"])).firstMatch
            XCTAssertTrue(cancel.waitForExistence(timeout: 5))
            cancel.tap()
        }
        favorites.tap()
        let persistedFavorite = app.descendants(matching: .any)["favorite-demo-sirex-40"].firstMatch
        XCTAssertTrue(persistedFavorite.waitForExistence(timeout: 5))
        app.terminate()
        app.launch()

        // Relaunch deliberately starts without the fictional catalogue. A
        // locally persisted Favorite remains visible even without a match.
        favorites.tap()
        XCTAssertTrue(persistedFavorite.waitForExistence(timeout: 5))
    }
}
