import Foundation
import XCTest

final class InterMEDUITests: XCTestCase {
    private struct NativeEditingMenuAction {
        let label: String
        let element: XCUIElement
    }

    @MainActor
    func testNormalLaunchDoesNotOfferFictionalCatalogue() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launch()
        XCTAssertTrue(app.staticTexts["Niciun catalog disponibil"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["catalogue-sign-in-heading"].waitForExistence(timeout: 5))
        assertPrivateCatalogueIsSignedOut(app)
        XCTAssertFalse(app.textFields["catalogue-search"].exists, "Search is unavailable until a catalogue is ready.")
        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        assertPrivateCatalogueIsSignedOut(app)
        XCTAssertFalse(app.buttons["open-demo-catalogue"].exists)
        for _ in 0..<4 { app.swipeUp() }
        XCTAssertFalse(app.descendants(matching: .any)["open-interaction-preview"].firstMatch.exists)
    }

    @MainActor
    private func assertPrivateCatalogueIsSignedOut(_ app: XCUIApplication) {
        let email = app.textFields["E-mailul contului privat"]
        XCTAssertTrue(email.waitForExistence(timeout: 10), "Expected the private InterMED sign-in form.")
        let requestCode = app.buttons["Trimite cod prin e-mail"]
        XCTAssertTrue(requestCode.waitForExistence(timeout: 5))
        XCTAssertFalse(requestCode.isEnabled, "An empty address must not send a sign-in code.")
        XCTAssertFalse(app.buttons["Verifică actualizările"].exists, "Signed-out users cannot download the official catalogue.")
        XCTAssertFalse(app.descendants(matching: .any)["official-catalogue-offline-ready"].firstMatch.exists)
    }

    @MainActor
    func testCatalogueSignInCanCorrectEmailFromEitherEntryPoint() {
        continueAfterFailure = false
        assertCatalogueSignInCanCorrectEmailFromEitherEntryPoint(sizeSuffix: "default", accessibilityXXXL: false)
        assertCatalogueSignInCanCorrectEmailFromEitherEntryPoint(sizeSuffix: "accessibility-xxxl", accessibilityXXXL: true)
    }

    @MainActor
    private func assertCatalogueSignInCanCorrectEmailFromEitherEntryPoint(sizeSuffix: String, accessibilityXXXL: Bool) {
        let app = XCUIApplication()
        if accessibilityXXXL {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_SIGN_IN"] = "1"
        app.launch()
        defer { app.terminate() }
        assertCatalogueSignInTabSelected(app)

        let firstAddress = "first@example.invalid"
        let secondAddress = "second@example.invalid"
        let email = app.textFields["E-mailul contului privat"]
        let send = app.buttons["Trimite cod prin e-mail"]
        let code = app.secureTextFields["Cod din e-mail"]
        let change = app.buttons["Schimbă adresa de e-mail"]
        let verify = app.buttons["Verifică codul"]
        scrollContentUntilReachable(email, app: app)
        XCTAssertTrue(email.waitForExistence(timeout: 10))
        assertInputFullyVisibleAbovePrimaryAction(email, send, app: app)
        if accessibilityXXXL {
            let pinned = app.descendants(matching: .any)["catalogue-persistent-accessibility-warning"].firstMatch
            XCTAssertTrue(pinned.exists)
            print("no-catalogue-pinned-warning frame=\(pinned.frame) label=\(pinned.label)")
            XCTAssertTrue(pinned.isHittable)
            XCTAssertEqual(pinned.label, "Versiune de dezvoltare. Nu pentru uz clinic.")
        }
        assertDedicatedNonclinicalWarning(app, label: "Versiune de dezvoltare. Nu pentru uz clinic.")
        email.tap()
        let partialAddress = "first@ex"
        email.typeText(partialAddress)
        let partialAddressVisible = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "value == %@", partialAddress),
            object: email
        )
        XCTAssertEqual(XCTWaiter.wait(for: [partialAddressVisible], timeout: 5), .completed)
        XCTAssertTrue(send.exists)
        XCTAssertTrue(send.wait(for: \.isEnabled, toEqual: false, timeout: 5))
        XCTAssertEqual(email.value as? String, partialAddress)
        XCTAssertFalse(send.isEnabled)
        XCTAssertFalse(code.exists)
        XCTAssertFalse(app.alerts["Codul nu a putut fi trimis"].exists)
        email.typeText("ample.invalid")
        let firstAddressReady = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "value == %@", firstAddress),
            object: email
        )
        XCTAssertEqual(
            XCTWaiter.wait(for: [firstAddressReady], timeout: 5),
            .completed,
            "Email field did not finish receiving the first address before Send; observed \(String(describing: email.value))"
        )
        XCTAssertTrue(send.wait(for: \.isEnabled, toEqual: true, timeout: 5),
                      "Send must be enabled after the complete first address is visible")
        XCTAssertTrue(send.wait(for: \.isHittable, toEqual: true, timeout: 5),
                      "Send must be hittable after the complete first address is visible")
        assertKeyboardLeavesInputAndActionVisible(app, input: email, action: send, label: "Trimite cod prin e-mail")
        attachSignInScreenshot("intermed-signin-catalog-send-\(sizeSuffix)")
        XCTAssertEqual(email.value as? String, firstAddress,
                       "Email field must still contain the complete first address at the Send tap boundary")
        send.tap()
        XCTAssertTrue(code.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Codul a fost trimis la \(firstAddress)."].exists)
        XCTAssertTrue(change.isHittable)

        assertInputFullyVisibleAbovePrimaryAction(code, verify, app: app)
        code.tap()
        code.typeText("123456")
        XCTAssertTrue(verify.wait(for: \.isEnabled, toEqual: true, timeout: 5),
                      "Verify must become enabled once the secure code input is ready")
        XCTAssertTrue(verify.isEnabled)
        assertKeyboardLeavesInputAndActionVisible(app, input: code, action: verify, label: "Verifică codul")
        attachSignInScreenshot("intermed-signin-catalog-verify-\(sizeSuffix)")
        scrollContentUntilReachable(change, app: app)
        change.tap()
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        XCTAssertEqual(email.value as? String, firstAddress)
        XCTAssertFalse(code.exists)

        assertCatalogueSignInTabSelected(app)
        dismissSoftwareKeyboardWithReturn(app, email: email)
        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.wait(for: \.isHittable, toEqual: true, timeout: 5),
                      "Settings tab must be hittable after legitimate keyboard dismissal")
        settings.tap()
        assertSettingsSignInTabSelected(app)
        scrollContentUntilReachable(email, app: app)
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        XCTAssertEqual(email.value as? String, firstAddress,
                       "The corrected Settings form must start from the exact first address before editing")
        assertInputFullyVisibleAbovePrimaryAction(email, send, app: app)
        email.tap()
        XCTAssertTrue(app.keyboards.element.waitForExistence(timeout: 5),
                      "The corrected Settings email field must regain native keyboard focus before editing")
        email.press(forDuration: 0.8)
        let editingMenuAction = revealNativeEditingMenuAction(
            app,
            labels: ["Selectați tot", "Tăiați", "Select All", "Cut"]
        )
        guard let editingMenuAction else {
            XCTFail("The native iOS editing menu must expose Select All or Cut, including through semantic pagination")
            return
        }
        let cutAction: NativeEditingMenuAction
        if editingMenuAction.label == "Selectați tot" || editingMenuAction.label == "Select All" {
            editingMenuAction.element.tap()
            guard let selectedCutAction = revealNativeEditingMenuAction(app, labels: ["Tăiați", "Cut"]) else {
                XCTFail("Native Cut must become exposed after Select All selects the address")
                return
            }
            cutAction = selectedCutAction
        } else {
            cutAction = editingMenuAction
        }
        cutAction.element.tap()
        let emptyAddress = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "value == '' OR value == 'Introdu adresa'"),
            object: email
        )
        XCTAssertEqual(XCTWaiter.wait(for: [emptyAddress], timeout: 5), .completed,
                       "Native Cut must empty the completely selected address; observed \(String(describing: email.value))")
        XCTAssertFalse(code.exists)
        XCTAssertFalse(send.isEnabled, "Send must remain disabled after the selected address is cut")
        email.tap()
        email.typeText(secondAddress)
        let secondAddressReady = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "value == %@", secondAddress),
            object: email
        )
        XCTAssertEqual(
            XCTWaiter.wait(for: [secondAddressReady], timeout: 5),
            .completed,
            "Email field did not finish receiving the corrected address before Send; observed \(String(describing: email.value))"
        )
        XCTAssertTrue(send.wait(for: \.isEnabled, toEqual: true, timeout: 5),
                      "Send must be enabled after the complete corrected address is visible")
        XCTAssertTrue(send.wait(for: \.isHittable, toEqual: true, timeout: 5),
                      "Send must be hittable after the complete corrected address is visible")
        assertKeyboardLeavesInputAndActionVisible(app, input: email, action: send, label: "Trimite cod prin e-mail")
        attachSignInScreenshot("intermed-signin-settings-send-\(sizeSuffix)")
        XCTAssertEqual(email.value as? String, secondAddress,
                       "Email field must still contain the complete corrected address at the Send tap boundary")
        send.tap()
        XCTAssertTrue(code.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Codul a fost trimis la \(secondAddress)."].exists)
        XCTAssertFalse(verify.isEnabled, "The previous code must not carry over to the corrected address.")
        assertInputFullyVisibleAbovePrimaryAction(code, verify, app: app)
        code.tap()
        code.typeText("012345")
        XCTAssertTrue(verify.wait(for: \.isEnabled, toEqual: true, timeout: 5),
                      "Verify must become enabled once the corrected secure code input is ready")
        XCTAssertEqual(code.value as? String, "••••••",
                       "The corrected secure code must remain masked as six digits without exposing the leading zero")
        assertKeyboardLeavesInputAndActionVisible(app, input: code, action: verify, label: "Verifică codul")
        attachSignInScreenshot("intermed-signin-settings-verify-\(sizeSuffix)")
        scrollContentUntilReachable(change, app: app)
        change.tap()
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        XCTAssertEqual(email.value as? String, secondAddress)
        XCTAssertFalse(code.exists)
    }

    @MainActor
    private func assertCatalogueSignInTabSelected(_ app: XCUIApplication) {
        let catalogue = app.tabBars.buttons["Catalog"]
        XCTAssertTrue(catalogue.exists, "Catalog tab must exist before sign-in navigation")
        XCTAssertTrue(catalogue.isSelected, "Catalog tab must be selected during the Catalog sign-in phase")
        XCTAssertTrue(app.navigationBars["Medicamente"].exists,
                      "The unique Medicamente navigation bar must be visible during the Catalog sign-in phase")
    }

    @MainActor
    private func assertSettingsSignInTabSelected(_ app: XCUIApplication) {
        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.exists, "Settings tab must exist after the semantic tab tap")
        XCTAssertTrue(settings.isSelected, "Settings tab must be selected after the semantic tab tap")
        XCTAssertTrue(app.navigationBars["Stare și setări"].waitForExistence(timeout: 5),
                      "The unique Settings navigation bar must appear after the semantic tab tap")
    }

    @MainActor
    private func dismissSoftwareKeyboardWithReturn(_ app: XCUIApplication, email: XCUIElement) {
        let keyboard = app.keyboards.element
        guard keyboard.exists else { return }
        email.tap()
        email.typeText("\n")
        let dismissed = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"),
            object: keyboard
        )
        XCTAssertEqual(
            XCTWaiter.wait(for: [dismissed], timeout: 5),
            .completed,
            "The native email keyboard Done action must remove the software keyboard before tab navigation"
        )
    }

    @MainActor
    private func revealNativeEditingMenuAction(_ app: XCUIApplication, labels: [String]) -> NativeEditingMenuAction? {
        let paginationLabels = ["Înainte", "Next"]
        for page in 0..<4 {
            logNativeEditingMenuControls(app, page: page)
            for label in labels {
                if let element = uniqueVisibleHittableMenuAction(app, label: label) {
                    return NativeEditingMenuAction(label: label, element: element)
                }
            }
            guard page < 3, let next = uniquePaginationButton(app, labels: paginationLabels) else {
                return nil
            }
            next.tap()
        }
        return nil
    }

    @MainActor
    private func uniqueVisibleHittableMenuAction(_ app: XCUIApplication, label: String) -> XCUIElement? {
        let predicate = NSPredicate(format: "label == %@", label)
        let visible = [
            app.menuItems.matching(predicate),
            app.buttons.matching(predicate)
        ].flatMap { query in
            query.allElementsBoundByIndex.filter { $0.exists && $0.isHittable }
        }
        guard visible.count == 1 else { return nil }
        return visible[0]
    }

    @MainActor
    private func uniquePaginationButton(_ app: XCUIApplication, labels: [String]) -> XCUIElement? {
        let predicate = NSPredicate(format: "label IN %@", labels)
        let visible = [
            app.buttons.matching(predicate),
            app.images.matching(predicate)
        ].flatMap { query in
            query.allElementsBoundByIndex.filter { $0.exists }
        }
        guard visible.count == 1 else { return nil }
        return visible[0]
    }

    @MainActor
    private func logNativeEditingMenuControls(_ app: XCUIApplication, page: Int) {
        let labels = ["Lipiți", "Selectați", "Selectați tot", "Tăiați", "Copiați", "Auto-completare", "Înainte", "Înapoi", "Paste", "Select", "Select All", "Cut", "Copy", "Next", "Previous"]
        let query = app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", labels))
        for element in query.allElementsBoundByIndex where element.exists {
            print("NATIVE_EDIT_MENU page=\(page) type=\(element.elementType.rawValue) label=\(element.label) hittable=\(element.isHittable) frame=\(element.frame)")
        }
    }

    @MainActor
    private func scrollContentUntilReachable(_ element: XCUIElement, app: XCUIApplication) {
        for _ in 0..<4 where !element.isHittable {
            app.swipeUp()
        }
    }

    @MainActor
    private func assertInputFullyVisibleAbovePrimaryAction(_ input: XCUIElement, _ action: XCUIElement, app: XCUIApplication) {
        let window = app.windows.element(boundBy: 0)
        XCTAssertTrue(window.exists, "The app window must exist for input visibility QA")
        XCTAssertTrue(action.waitForExistence(timeout: 5), "The primary action must exist for input visibility QA")
        for (frame, frameLabel) in [(input.frame, input.label), (action.frame, action.label)] {
            XCTAssertTrue(frame.minX.isFinite && frame.minY.isFinite && frame.width.isFinite && frame.height.isFinite,
                          "\(frameLabel) frame must be finite: \(frame)")
            XCTAssertFalse(frame.isEmpty, "\(frameLabel) frame must be nonempty: \(frame)")
            XCTAssertTrue(window.frame.contains(frame),
                          "\(frameLabel) frame must be fully inside the app window; frame \(frame), window \(window.frame)")
        }
        XCTAssertLessThanOrEqual(
            input.frame.maxY,
            action.frame.minY + 1,
            "\(input.label) must end above the primary action before activation; input frame \(input.frame), action frame \(action.frame)"
        )
    }

    @MainActor
    private func assertKeyboardLeavesInputAndActionVisible(_ app: XCUIApplication, input: XCUIElement, action button: XCUIElement, label: String) {
        let keyboard = app.keyboards.element
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5), "Software keyboard must remain present for keyboard-visibility QA")
        XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == %@", label)).count, 1,
                       "Exactly one logical \(label) action must be exposed")
        XCTAssertTrue(input.exists, "The active input must exist while the keyboard is present")
        XCTAssertTrue(input.isHittable, "The active input must remain hittable while the keyboard is present")
        XCTAssertTrue(button.isEnabled, "\(label) must be enabled while the keyboard is present")
        XCTAssertTrue(button.wait(for: \.isHittable, toEqual: true, timeout: 5),
                      "\(label) must remain hittable while the keyboard is present")
        let window = app.windows.element(boundBy: 0)
        XCTAssertTrue(window.exists, "The app window must exist for keyboard geometry QA")
        for (frame, frameLabel) in [(input.frame, input.label), (button.frame, label), (keyboard.frame, "software keyboard")] {
            XCTAssertTrue(frame.minX.isFinite && frame.minY.isFinite && frame.width.isFinite && frame.height.isFinite,
                          "\(frameLabel) frame must be finite: \(frame)")
            XCTAssertFalse(frame.isEmpty, "\(frameLabel) frame must be nonempty: \(frame)")
            XCTAssertTrue(window.frame.contains(frame),
                          "\(frameLabel) frame must be fully inside the app window; frame \(frame), window \(window.frame)")
        }
        XCTAssertLessThanOrEqual(
            input.frame.maxY,
            keyboard.frame.minY + 1,
            "The active input must end above the software keyboard; input frame \(input.frame), keyboard frame \(keyboard.frame)"
        )
        XCTAssertLessThanOrEqual(
            button.frame.maxY,
            keyboard.frame.minY + 1,
            "\(label) must end above the software keyboard; button frame \(button.frame), keyboard frame \(keyboard.frame)"
        )
    }

    @MainActor
    private func attachSignInScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    func testFailedCatalogueCodeResendReturnsToEmailAndClearsCode() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RESEND_FAILURE"] = "1"
        app.launch()

        let address = "resend@example.invalid"
        let email = app.textFields["E-mailul contului privat"]
        let send = app.buttons["Trimite cod prin e-mail"]
        let resend = app.buttons["Trimite alt cod"]
        let code = app.secureTextFields["Cod din e-mail"]
        let verify = app.buttons["Verifică codul"]

        XCTAssertTrue(email.waitForExistence(timeout: 10))
        email.tap()
        email.typeText(address)
        send.tap()
        XCTAssertTrue(code.waitForExistence(timeout: 5))
        code.tap()
        code.typeText("123456")
        XCTAssertTrue(verify.isEnabled)

        for _ in 0..<4 where !resend.isHittable { app.swipeUp() }
        XCTAssertTrue(resend.wait(for: \.isHittable, toEqual: true, timeout: 5))
        resend.tap()
        let failure = app.alerts["Codul nu a putut fi trimis"]
        XCTAssertTrue(failure.waitForExistence(timeout: 5))
        failure.buttons["OK"].tap()

        XCTAssertTrue(email.waitForExistence(timeout: 5))
        XCTAssertEqual(email.value as? String, address)
        XCTAssertFalse(code.exists)

        send.tap()
        XCTAssertTrue(code.waitForExistence(timeout: 5))
        XCTAssertFalse(verify.isEnabled, "A fresh challenge must not reuse the previous code.")
        XCTAssertTrue(app.staticTexts["Codul a fost trimis la \(address)."].exists)
        code.tap()
        code.typeText("012345")
        XCTAssertTrue(verify.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        XCTAssertTrue(verify.isEnabled)
    }

    @MainActor
    func testCatalogueRetryRecoversCorruptCacheAfterFailedDownload() {
        assertCatalogueRecovery(fromSettings: false)
    }

    @MainActor
    func testCheckForUpdatesRecoversCorruptCacheAfterFailedDownload() {
        assertCatalogueRecovery(fromSettings: true)
    }

    @MainActor
    private func assertCatalogueRecovery(fromSettings: Bool) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "online"
        app.launch()

        let productID = "mp\u{1f}fictional\u{1f}cache-recovery"
        let query = "fictivol"
        let search = app.textFields["catalogue-search"]
        let product = app.buttons["catalogue-product-" + productID]
        let settings = app.tabBars.buttons["Stare și setări"]
        let catalog = app.tabBars.buttons["Catalog"]
        let favorites = app.tabBars.buttons["Favorite"]
        let favorite = app.descendants(matching: .any)["favorite-" + productID].firstMatch
        let retry = app.buttons["retry-official-catalogue"]
        let check = app.buttons["Verifică actualizările"]
        let ready = app.descendants(matching: .any)["official-catalogue-offline-ready"].firstMatch
        let unavailable = app.staticTexts["official-catalogue-unavailable"]

        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 10))
        search.tap()
        search.typeText(query)
        XCTAssertTrue(product.waitForExistence(timeout: 5))
        product.tap()
        let save = app.buttons["toggle-medication-favorite"]
        XCTAssertTrue(save.waitForExistence(timeout: 5))
        save.tap()
        favorites.tap()
        XCTAssertTrue(favorite.waitForExistence(timeout: 5))
        app.terminate()

        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = fromSettings ? "warm-damage" : "cold-damage"
        app.launch()
        if fromSettings {
            XCTAssertTrue(search.waitForExistence(timeout: 10))
            settings.tap()
            XCTAssertTrue(ready.waitForExistence(timeout: 5))
            XCTAssertTrue(check.wait(for: \.isHittable, toEqual: true, timeout: 5))
            // The button stays hittable while disabled during the opening
            // catalogue load, and a tap then is swallowed without effect.
            XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
            check.tap()
        } else {
            XCTAssertTrue(retry.wait(for: \.isHittable, toEqual: true, timeout: 10))
            XCTAssertFalse(search.exists)
            retry.tap()
            settings.tap()
        }
        XCTAssertTrue(unavailable.waitForExistence(timeout: 10))
        XCTAssertFalse(ready.exists)
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        attachRecoveryScreenshot(app, name: "Failed download – no verified offline catalogue")

        favorites.tap()
        XCTAssertTrue(favorite.waitForExistence(timeout: 5))
        XCTAssertTrue(favorite.label.contains("Fictivol Recovery"), favorite.label)
        XCTAssertTrue(favorite.label.contains("Disponibilitatea nu poate fi verificată"), favorite.label)
        catalog.tap()
        XCTAssertTrue(retry.waitForExistence(timeout: 5))
        XCTAssertFalse(app.descendants(matching: .any)["catalogue-status-disclosure"].firstMatch.exists)
        XCTAssertFalse(search.exists)
        if fromSettings { settings.tap() }
        let recover = fromSettings ? check : retry
        XCTAssertTrue(recover.wait(for: \.isHittable, toEqual: true, timeout: 5))
        recover.tap()
        if !fromSettings {
            XCTAssertTrue(search.waitForExistence(timeout: 10))
            settings.tap()
        }
        XCTAssertTrue(ready.waitForExistence(timeout: 10))
        XCTAssertFalse(unavailable.exists)
        attachRecoveryScreenshot(app, name: "Verified replacement ready offline")
        app.terminate()

        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "offline"
        app.launch()
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        let recent = app.buttons[query]
        XCTAssertTrue(recent.waitForExistence(timeout: 5))
        recent.tap()
        XCTAssertTrue(product.waitForExistence(timeout: 5))
        favorites.tap()
        XCTAssertTrue(favorite.waitForExistence(timeout: 5))
        favorite.tap()
        let title = app.staticTexts["medication-detail-name"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Fictivol Recovery")
    }

    @MainActor
    private func attachRecoveryScreenshot(_ app: XCUIApplication, name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    func testFictionalCatalogueSearchBackAndFavoriteSurvivesRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let isolationID = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = isolationID
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        let catalogue = app.tabBars.buttons["Catalog"]
        let favorites = app.tabBars.buttons["Favorite"]
        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(app.staticTexts["Niciun catalog disponibil"].waitForExistence(timeout: 10))

        settings.tap()
        assertPrivateCatalogueIsSignedOut(app)
        let openDemo = app.buttons["open-demo-catalogue"]
        for _ in 0..<4 where !openDemo.isHittable { app.swipeUp() }
        XCTAssertTrue(openDemo.wait(for: \.isHittable, toEqual: true, timeout: 10))
        openDemo.tap()
        let confirmDemo = app.buttons["Deschide datele fictive"]
        XCTAssertTrue(confirmDemo.waitForExistence(timeout: 5))
        confirmDemo.tap()
        catalogue.tap()

        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5),
                      "Search must be usable on the ready Catalog screen without a swipe.")
        let demoWarning = app.descendants(matching: .any)["catalogue-development-warning"].firstMatch
        XCTAssertTrue(demoWarning.wait(for: \.label, toEqual: "Date demonstrative. Nu pentru uz clinic.", timeout: 5))
        for dimension in ["activeSubstance", "strength", "form"] {
            let chipFrame = app.buttons["catalogue-filter-open-" + dimension].frame
            print("default-filter-chip \(dimension) frame=\(chipFrame)")
            XCTAssertGreaterThanOrEqual(chipFrame.width, 44, "\(dimension) \(chipFrame)")
            XCTAssertGreaterThanOrEqual(chipFrame.height, 44, "\(dimension) \(chipFrame)")
        }
        XCTAssertFalse(app.buttons["catalogue-filters-toggle"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["catalogue-status-disclosure"].firstMatch.exists)
        search.tap()
        search.typeText("fictivol")
        let firstResult = app.buttons["catalogue-product-demo-fictivol-50"]
        XCTAssertTrue(firstResult.waitForExistence(timeout: 5))
        // Replacing a query must not leave the old catalogue rows visible.
        search.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "fictivol".count) + "sirex")
        let smallProduct = app.buttons["catalogue-product-demo-sirex-20"]
        let largeProduct = app.buttons["catalogue-product-demo-sirex-40"]
        XCTAssertTrue(smallProduct.waitForExistence(timeout: 5))
        XCTAssertTrue(largeProduct.exists)
        XCTAssertFalse(firstResult.exists)
        largeProduct.tap()

        let title = app.staticTexts["medication-detail-name"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Șirex 40")
        XCTAssertTrue(app.staticTexts["Date demonstrative. Nu pentru uz clinic."].waitForExistence(timeout: 5))
        XCTAssertFalse(app.descendants(matching: .any)["catalogue-status-disclosure"].firstMatch.exists)

        // A retained detail route should explain why it can't resolve and
        // take the user to the right recovery screen without changing product.
        settings.tap()
        let hideDemo = app.buttons["hide-demo-catalogue"]
        XCTAssertTrue(hideDemo.waitForExistence(timeout: 5))
        hideDemo.tap()
        catalogue.tap()
        let unavailable = app.staticTexts["detail-no-local-catalogue"]
        XCTAssertTrue(unavailable.waitForExistence(timeout: 5))
        XCTAssertFalse(title.exists)
        let recovery = app.buttons["open-settings-from-unavailable-detail"]
        XCTAssertTrue(recovery.waitForExistence(timeout: 5))
        recovery.tap()
        XCTAssertTrue(openDemo.waitForExistence(timeout: 5))
        openDemo.tap()
        XCTAssertTrue(confirmDemo.waitForExistence(timeout: 5))
        confirmDemo.tap()
        catalogue.tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Șirex 40")
        XCTAssertFalse(unavailable.exists)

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
        smallProduct.tap()
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        toggle.tap()
        XCTAssertEqual(toggle.label, "Elimină din Favorite")
        back.tap()

        XCTAssertTrue(favorites.wait(for: \.isHittable, toEqual: true, timeout: 10),
                      "Favorites must be reachable after Back without cancelling search.")
        favorites.tap()
        let persistedFavorite = app.descendants(matching: .any)["favorite-demo-sirex-40"].firstMatch
        XCTAssertTrue(persistedFavorite.waitForExistence(timeout: 5))
        app.terminate()
        app.launch()

        // Relaunch deliberately starts without the fictional catalogue. A
        // locally persisted Favorite remains visible even without a match.
        favorites.tap()
        XCTAssertTrue(persistedFavorite.waitForExistence(timeout: 5))

        // A saved product must be removable even when details are unavailable.
        let removeOther = app.buttons["remove-favorite-demo-sirex-20"]
        XCTAssertTrue(removeOther.waitForExistence(timeout: 5))
        removeOther.tap()
        let cancelRemoval = app.buttons["cancel-favorite-removal"]
        XCTAssertTrue(cancelRemoval.waitForExistence(timeout: 5))
        cancelRemoval.tap()
        XCTAssertTrue(removeOther.waitForExistence(timeout: 5))
        removeOther.tap()
        let confirmRemoval = app.buttons["confirm-favorite-removal"]
        XCTAssertTrue(confirmRemoval.waitForExistence(timeout: 5))
        confirmRemoval.tap()
        let disappears = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: removeOther)
        XCTAssertEqual(XCTWaiter.wait(for: [disappears], timeout: 5), .completed)
        XCTAssertTrue(persistedFavorite.exists)

        settings.tap()
        let reset = app.buttons["open-local-data-reset"]
        for _ in 0..<4 where !reset.isHittable { app.swipeUp() }
        XCTAssertTrue(reset.isHittable)
        reset.tap()
        let cancelReset = app.buttons["cancel-local-data-reset"]
        XCTAssertTrue(cancelReset.waitForExistence(timeout: 5))
        cancelReset.tap()
        favorites.tap()
        XCTAssertTrue(persistedFavorite.waitForExistence(timeout: 5))

        settings.tap()
        for _ in 0..<4 where !reset.isHittable { app.swipeUp() }
        XCTAssertTrue(reset.isHittable)
        reset.tap()
        let confirmReset = app.buttons["confirm-local-data-reset"]
        XCTAssertTrue(confirmReset.waitForExistence(timeout: 5))
        confirmReset.tap()
        let favoritesEnabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: favorites)
        XCTAssertEqual(XCTWaiter.wait(for: [favoritesEnabled], timeout: 5), .completed)
        favorites.tap()
        XCTAssertTrue(app.staticTexts["Niciun favorit"].waitForExistence(timeout: 5))
        XCTAssertFalse(persistedFavorite.exists)
    }

    @MainActor
    func testCompletePresentationSearchSelectsExactPackAndCIMFavorite() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_PRESENTATION_CATALOGUE"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        let query = "amoxicilina 500mg comprimate"
        search.typeText(query + "\n")

        XCTAssertTrue(app.staticTexts["Rezultate (2)"].waitForExistence(timeout: 5))
        let pack10 = app.buttons["catalogue-product-demo-presentation-pack-10"]
        let pack20 = app.buttons["catalogue-product-demo-presentation-pack-20"]
        XCTAssertTrue(pack10.waitForExistence(timeout: 5))
        XCTAssertTrue(pack20.waitForExistence(timeout: 5))
        attachRecoveryScreenshot(app, name: "presentation-search-results-standard")
        XCTAssertFalse(app.buttons["catalogue-product-demo-presentation-capsule"].exists)
        XCTAssertFalse(app.buttons["catalogue-product-demo-presentation-strength-250"].exists)
        for (row, cim, pack) in [
            (pack10, "FICT-CIM-P010", "Cutie fictivă cu 1 blist. PVC/Al x 10 compr. film."),
            (pack20, "FICT-CIM-P020", "Cutie fictivă cu 1 blist. PVC/Al x 20 compr. film.")
        ] {
            for expected in ["Fictionalmos 500 mg", "AMOXICILLINUM", "500mg", "COMPR. FILM.", pack, cim] {
                XCTAssertTrue(row.label.contains(expected), row.label)
            }
        }

        pack20.tap()
        let title = app.staticTexts["medication-detail-name"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Fictionalmos 500 mg")
        attachRecoveryScreenshot(app, name: "presentation-detail-identity-standard")
        let detailStrength = app.descendants(matching: .any)["medication-detail-strength"].firstMatch
        let detailForm = app.descendants(matching: .any)["medication-detail-form"].firstMatch
        XCTAssertTrue(detailStrength.waitForExistence(timeout: 5))
        XCTAssertTrue(detailStrength.label.contains("500mg"), detailStrength.label)
        XCTAssertTrue(detailForm.waitForExistence(timeout: 5))
        XCTAssertTrue(detailForm.label.contains("COMPR. FILM."), detailForm.label)
        let copyCIM = app.buttons["copy-medication-cim"]
        for _ in 0..<6 where !copyCIM.isHittable { app.swipeUp() }
        XCTAssertTrue(copyCIM.waitForExistence(timeout: 5))
        XCTAssertTrue(copyCIM.wait(for: \.isHittable, toEqual: true, timeout: 5))
        attachRecoveryScreenshot(app, name: "presentation-detail-documents-standard")
        XCTAssertGreaterThanOrEqual(copyCIM.frame.height, 44)
        XCTAssertTrue(copyCIM.label.contains("FICT-CIM-P020"), copyCIM.label)
        let packDetail = app.staticTexts.containing(
            NSPredicate(format: "label CONTAINS %@", "Cutie fictivă cu 1 blist. PVC/Al x 20 compr. film.")
        ).firstMatch
        for _ in 0..<3 where !packDetail.exists { app.swipeUp() }
        XCTAssertTrue(packDetail.waitForExistence(timeout: 5))

        let toggle = app.buttons["toggle-medication-favorite"]
        XCTAssertTrue(toggle.wait(for: \.isHittable, toEqual: true, timeout: 5))
        toggle.tap()
        XCTAssertTrue(toggle.wait(for: \.label, toEqual: "Elimină din Favorite", timeout: 5))

        let back = app.navigationBars.buttons.matching(
            NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
        ).firstMatch
        XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
        back.tap()
        XCTAssertTrue(pack20.waitForExistence(timeout: 5))
        XCTAssertTrue(pack10.exists)
        XCTAssertEqual(search.value as? String, query)

        let favorites = app.tabBars.buttons["Favorite"]
        XCTAssertTrue(favorites.wait(for: \.isHittable, toEqual: true, timeout: 5))
        favorites.tap()
        let saved20 = app.descendants(matching: .any)["favorite-demo-presentation-pack-20"].firstMatch
        XCTAssertTrue(saved20.waitForExistence(timeout: 5))
        XCTAssertTrue(saved20.label.contains("FICT-CIM-P020"), saved20.label)
        XCTAssertFalse(app.descendants(matching: .any)["favorite-demo-presentation-pack-10"].firstMatch.exists)
        let remove20 = app.buttons["remove-favorite-demo-presentation-pack-20"]
        XCTAssertTrue(remove20.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertGreaterThanOrEqual(remove20.frame.height, 44)
        for expected in ["500mg", "COMPR. FILM.", "Cutie fictivă cu 1 blist. PVC/Al x 20 compr. film.", "FICT-CIM-P020"] {
            XCTAssertTrue(remove20.label.contains(expected), remove20.label)
        }
        XCTAssertFalse(remove20.label.contains("FICT-CIM-P010"), remove20.label)

        app.terminate()
        app.launch()
        XCTAssertTrue(favorites.wait(for: \.isHittable, toEqual: true, timeout: 10))
        favorites.tap()
        XCTAssertTrue(saved20.waitForExistence(timeout: 5))
        XCTAssertFalse(app.descendants(matching: .any)["favorite-demo-presentation-pack-10"].firstMatch.exists)
    }

    @MainActor
    func testCompletePresentationSearchMatchesConnectorFormPhraseInMainField() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_PRESENTATION_CATALOGUE"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        search.typeText("eliberinum 500mg comprimate cu elib prel")

        XCTAssertTrue(app.staticTexts["Rezultate (1)"].waitForExistence(timeout: 5))
        let prolonged = app.buttons["catalogue-product-demo-presentation-release-prolonged"]
        XCTAssertTrue(prolonged.waitForExistence(timeout: 5))
        XCTAssertTrue(prolonged.label.contains("COMPR. CU ELIB. PREL."), prolonged.label)
        XCTAssertTrue(prolonged.label.contains("FICT-CIM-PREL"), prolonged.label)
        XCTAssertFalse(app.buttons["catalogue-product-demo-presentation-release-modified"].exists)
    }

    @MainActor
    func testCompletePresentationSearchIsDiscoverableInEmptyCatalogueState() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_PRESENTATION_CATALOGUE"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        attachRecoveryScreenshot(app, name: "presentation-search-empty-help-standard")
        XCTAssertEqual(search.placeholderValue as? String, "Denumire, DCI, concentrație, formă, CIM")
        let help = app.descendants(matching: .any)["catalogue-search-help"].firstMatch
        XCTAssertTrue(help.waitForExistence(timeout: 5))
        XCTAssertTrue(help.label.contains("Exemplu: Amoxicilină 500 mg comprimate"), help.label)
        XCTAssertTrue(help.label.contains("rezultatele depind de catalogul local"), help.label)
        XCTAssertFalse(help.label.contains("garant"), help.label)
    }

    @MainActor
    func testCompletePresentationSearchBackPreservesContextAtAccessibilityXXXL() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_PRESENTATION_CATALOGUE"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()
        defer { app.terminate() }

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        let query = "amoxicilina 500mg comprimate"
        search.typeText(query + "\n")

        let controlBounds = CGRect(x: 20, y: 200, width: 320, height: 240)
        let clippedSliver = CGRect(x: 20, y: 430, width: 320, height: 160)
        let horizontallyOutside = CGRect(x: 340, y: 200, width: 100, height: 100)
        XCTAssertNil(Self.visibleRowIntersection(rowFrame: clippedSliver, visibleBounds: controlBounds),
                     "A clipped row without a minimum visible hit area must not be exposed")
        XCTAssertNil(Self.visibleRowIntersection(rowFrame: horizontallyOutside, visibleBounds: controlBounds),
                     "A horizontally outside row must not be exposed")
        XCTAssertNotNil(Self.visibleRowIntersection(rowFrame: CGRect(x: 20, y: 200, width: 320, height: 200),
                                                    visibleBounds: controlBounds))

        let selected = app.buttons["catalogue-product-demo-presentation-pack-20"]
        for _ in 0..<5 where !exposesVisibleAreaInContent(selected, app: app) {
            scrollCatalogueResultsWithinContent(app: app)
        }
        XCTAssertTrue(selected.waitForExistence(timeout: 5))
        XCTAssertTrue(exposesVisibleAreaInContent(selected, app: app))
        attachRecoveryScreenshot(app, name: "presentation-search-results-xxxl")
        XCTAssertFalse(app.buttons["catalogue-product-demo-presentation-capsule"].exists)
        for expected in ["500mg", "COMPR. FILM.", "x 20 compr. film.", "FICT-CIM-P020"] {
            XCTAssertTrue(selected.label.contains(expected), selected.label)
        }
        XCTAssertFalse(selected.label.contains("FICT-CIM-P010"), selected.label)
        assertPersistentAccessibilityWarning(app)
        tapVisibleArea(of: selected, app: app)
        XCTAssertTrue(app.staticTexts["medication-detail-name"].waitForExistence(timeout: 5))
        attachRecoveryScreenshot(app, name: "presentation-detail-identity-xxxl")
        let detailStrength = app.descendants(matching: .any)["medication-detail-strength"].firstMatch
        let detailForm = app.descendants(matching: .any)["medication-detail-form"].firstMatch
        XCTAssertTrue(detailStrength.waitForExistence(timeout: 5))
        XCTAssertTrue(detailStrength.label.contains("500mg"), detailStrength.label)
        for _ in 0..<3 where !detailForm.exists { app.swipeUp() }
        XCTAssertTrue(detailForm.waitForExistence(timeout: 5))
        XCTAssertTrue(detailForm.label.contains("COMPR. FILM."), detailForm.label)
        let detailCIM = app.staticTexts.containing(
            NSPredicate(format: "label CONTAINS %@", "FICT-CIM-P020")
        ).firstMatch
        for _ in 0..<4 where !detailCIM.exists { app.swipeUp() }
        XCTAssertTrue(detailCIM.waitForExistence(timeout: 5), "The x20 detail must expose CIM FICT-CIM-P020")
        XCTAssertFalse(app.staticTexts.containing(
            NSPredicate(format: "label CONTAINS %@", "FICT-CIM-P010")
        ).firstMatch.exists, "The x10 CIM must not appear in the x20 detail")

        let back = app.navigationBars.buttons.matching(
            NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
        ).firstMatch
        XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
        back.tap()
        assertPersistentAccessibilityWarning(app)
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        XCTAssertEqual(search.value as? String, query)
        for _ in 0..<5 where !exposesVisibleAreaInContent(selected, app: app) {
            scrollCatalogueResultsWithinContent(app: app)
        }
        XCTAssertTrue(selected.waitForExistence(timeout: 5))
        XCTAssertTrue(exposesVisibleAreaInContent(selected, app: app))
    }

    @MainActor
    func testMedicationDetailOffersGenericReferenceAndCopiesSelectedExactCIM() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        let openDemo = app.buttons["open-demo-catalogue"]
        for _ in 0..<4 where !openDemo.isHittable { app.swipeUp() }
        XCTAssertTrue(openDemo.wait(for: \.isHittable, toEqual: true, timeout: 5))
        openDemo.tap()
        let confirmDemo = app.buttons["Deschide datele fictive"]
        XCTAssertTrue(confirmDemo.waitForExistence(timeout: 5))
        confirmDemo.tap()
        app.tabBars.buttons["Catalog"].tap()

        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        search.typeText("sirex")
        let selectedProduct = app.buttons["catalogue-product-demo-sirex-40"]
        XCTAssertTrue(selectedProduct.waitForExistence(timeout: 5))
        selectedProduct.tap()
        let title = app.staticTexts["medication-detail-name"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Șirex 40")

        let rcp = app.descendants(matching: .any)["official-document-rcp"].firstMatch
        let pil = app.descendants(matching: .any)["official-document-pil"].firstMatch
        let identity = app.staticTexts["anmdmr-reference-product-identity"]
        let notDirect = app.staticTexts["anmdmr-reference-not-product-document"]
        for _ in 0..<5 where !identity.exists { app.swipeUp() }
        XCTAssertTrue(rcp.exists)
        XCTAssertTrue(rcp.label.contains("RCP"), rcp.label)
        XCTAssertTrue(rcp.label.contains("nu oferă"), rcp.label)
        XCTAssertTrue(pil.exists)
        XCTAssertTrue(pil.label.contains("Prospect"), pil.label)
        XCTAssertTrue(pil.label.contains("nu oferă"), pil.label)
        XCTAssertTrue(identity.exists)
        XCTAssertTrue(identity.label.contains("Șirex 40"), identity.label)
        XCTAssertTrue(identity.label.contains("40 unități fictive"), identity.label)
        XCTAssertTrue(identity.label.contains("Capsulă demonstrativă"), identity.label)
        XCTAssertTrue(identity.label.contains("FICT-CIM-003"), identity.label)
        XCTAssertFalse(identity.label.contains("Șirex 20"), identity.label)
        XCTAssertFalse(identity.label.contains("FICT-CIM-002"), identity.label)
        XCTAssertTrue(notDirect.exists)
        XCTAssertTrue(notDirect.label.contains("nu este un RCP sau un prospect direct"), notDirect.label)

        let directSearch = app.descendants(matching: .any)["anmdmr-cim-search-link"].firstMatch
        let directSearchURL = app.staticTexts["anmdmr-cim-search-url"]
        let copy = app.buttons["copy-medication-cim"]
        for _ in 0..<8 where !directSearch.exists { app.swipeUp() }
        XCTAssertTrue(directSearch.exists)
        XCTAssertEqual(directSearch.elementType, XCUIElement.ElementType.link, "expected link role")
        XCTAssertEqual(directSearchURL.label, "https://nomenclator.anm.ro/medicamente?cim=FICT-CIM-003")
        XCTAssertFalse(app.descendants(matching: .any)["anmdmr-nomenclator-reference"].exists)
        XCTAssertTrue(directSearch.label.contains("Nomenclatorul ANMDMR"), directSearch.label)
        XCTAssertFalse(app.staticTexts["anmdmr-nomenclator-url"].exists)
        XCTAssertTrue(app.staticTexts["anmdmr-reference-connectivity"].label.contains("necesită conectivitate"))
        for _ in 0..<8 where !isFullyVisibleInContentArea(copy, app: app) {
            nudgeContentTowardFullVisibility(copy, app: app)
        }
        XCTAssertTrue(copy.exists)
        XCTAssertTrue(copy.label.contains("FICT-CIM-003"), copy.label)
        XCTAssertTrue(copy.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(copy.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        XCTAssertTrue(isFullyVisibleInContentArea(copy, app: app))
        copy.tap()
        XCTAssertTrue(app.staticTexts["copy-medication-cim-confirmation"].waitForExistence(timeout: 2))

        let back = app.navigationBars.buttons.matching(
            NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
        ).firstMatch
        XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
        back.tap()
        XCTAssertTrue(selectedProduct.waitForExistence(timeout: 5))
        selectedProduct.tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Șirex 40")
        for _ in 0..<8 where !copy.isHittable { app.swipeUp() }
        XCTAssertTrue(copy.exists)
        XCTAssertTrue(copy.label.contains("FICT-CIM-003"), copy.label)
        XCTAssertFalse(app.staticTexts["copy-medication-cim-confirmation"].exists)
    }

    @MainActor
    func testMedicationDetailSeparatesOfficialDocumentTypesAndKeepsCIMFallback() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_TWIN_CATALOGUE"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launchEnvironment["INTERMED_TEST_CAPTURE_DOCUMENT_OPEN"] = "1"
        app.launch()

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        search.typeText("dublivol")

        let twinA = app.buttons["catalogue-product-test-twin-A"]
        XCTAssertTrue(twinA.waitForExistence(timeout: 5))
        twinA.tap()
        XCTAssertTrue(app.staticTexts["medication-detail-name"].waitForExistence(timeout: 5))
        let rcp = app.descendants(matching: .any)["official-document-rcp"].firstMatch
        let pil = app.descendants(matching: .any)["official-document-pil"].firstMatch
        let document = app.descendants(matching: .any)["regulatory-document-test-document-A"].firstMatch
        let fallback = app.descendants(matching: .any)["generic-anmdmr-reference"].firstMatch
        let notDirect = app.staticTexts["anmdmr-reference-not-product-document"]
        for _ in 0..<5 where !document.exists { app.swipeUp() }
        attachRecoveryScreenshot(app, name: "medication-documents-states-standard")
        XCTAssertTrue(rcp.exists)
        XCTAssertTrue(rcp.label.contains("RCP"), rcp.label)
        XCTAssertTrue(rcp.label.contains("Indisponibil în catalogul local"), rcp.label)
        XCTAssertTrue(rcp.label.contains("nu oferă"), rcp.label)
        XCTAssertTrue(pil.exists)
        XCTAssertTrue(pil.label.contains("Prospect"), pil.label)
        XCTAssertTrue(document.exists)
        XCTAssertTrue(document.label.contains("Referință verificată în catalog"), document.label)
        XCTAssertTrue(document.label.contains("link valid, neactivat"), document.label)
        XCTAssertTrue(document.label.contains("Prospect fictiv"), document.label)
        XCTAssertTrue(document.label.contains("fictiv-2026-01"), document.label)
        XCTAssertTrue(document.label.contains("2026-01-01"), document.label)
        XCTAssertTrue(document.label.contains("Sursă fictivă"), document.label)
        XCTAssertTrue(document.label.contains("fictiv-1"), document.label)
        XCTAssertTrue(document.label.contains("2026-01-02T12:00:00Z"), document.label)
        XCTAssertTrue(document.label.contains("Deschiderea linkului nu este activată"), document.label)
        XCTAssertFalse(app.links["regulatory-document-test-document-A"].exists)
        for _ in 0..<4 where !fallback.exists { app.swipeUp() }
        XCTAssertTrue(fallback.exists)
        XCTAssertTrue(notDirect.exists)
        XCTAssertTrue(notDirect.label.contains("nu este un RCP sau un prospect direct"), notDirect.label)
        XCTAssertTrue(app.staticTexts["anmdmr-reference-cim-missing"].exists)
        XCTAssertTrue(app.descendants(matching: .any)["anmdmr-nomenclator-reference"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["anmdmr-cim-search-link"].exists)
        let unavailableCIM = app.staticTexts["copy-medication-cim-unavailable"]
        for _ in 0..<4 where !unavailableCIM.exists { app.swipeUp() }
        XCTAssertTrue(unavailableCIM.exists)
        let offlineDisclaimer = app.staticTexts["official-documents-offline-disclaimer"]
        for _ in 0..<4 where !offlineDisclaimer.exists { app.swipeUp() }
        XCTAssertTrue(offlineDisclaimer.exists)
        XCTAssertEqual(offlineDisclaimer.label, "Documentele oficiale externe nu sunt descărcate pentru utilizare offline.")

        let back = app.navigationBars.buttons.matching(
            NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
        ).firstMatch
        XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
        back.tap()
        let twinB = app.buttons["catalogue-product-test-twin-B"]
        XCTAssertTrue(twinB.waitForExistence(timeout: 5))
        twinB.tap()
        XCTAssertTrue(app.staticTexts["medication-detail-name"].waitForExistence(timeout: 5))
        for _ in 0..<6 where !fallback.exists { app.swipeUp() }
        XCTAssertTrue(rcp.exists)
        XCTAssertTrue(rcp.label.contains("nu oferă"), rcp.label)
        XCTAssertTrue(pil.exists)
        XCTAssertTrue(pil.label.contains("nu oferă"), pil.label)
        XCTAssertTrue(fallback.exists)
        XCTAssertTrue(app.descendants(matching: .any)["anmdmr-nomenclator-reference"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["anmdmr-cim-search-link"].exists)

        let backToResults = app.navigationBars.buttons.matching(
            NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
        ).firstMatch
        XCTAssertTrue(backToResults.wait(for: \.isHittable, toEqual: true, timeout: 5))
        backToResults.tap()
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        search.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "dublivol".count) + "rcpfictiv")
        let rcpOnly = app.buttons["catalogue-product-test-rcp-only"]
        XCTAssertTrue(rcpOnly.wait(for: \.isHittable, toEqual: true, timeout: 5))
        rcpOnly.tap()
        let rcpOnlyName = app.staticTexts["medication-detail-name"]
        XCTAssertTrue(rcpOnlyName.waitForExistence(timeout: 5))
        XCTAssertTrue(rcpOnlyName.label.contains("RCPFictiv"), rcpOnlyName.label)
        let rcpDocument = app.descendants(matching: .any)["regulatory-document-test-document-rcp-only"].firstMatch
        for _ in 0..<5 where !rcpDocument.exists { app.swipeUp() }
        XCTAssertTrue(rcp.exists)
        XCTAssertTrue(rcp.label.contains("RCP"), rcp.label)
        XCTAssertFalse(rcp.label.contains("nu oferă"), rcp.label)
        XCTAssertTrue(rcpDocument.exists)
        XCTAssertTrue(rcpDocument.label.contains("Referință verificată în catalog"), rcpDocument.label)
        XCTAssertTrue(rcpDocument.label.contains("link valid, neactivat"), rcpDocument.label)
        XCTAssertTrue(rcpDocument.label.contains("RCP fictiv"), rcpDocument.label)
        XCTAssertTrue(rcpDocument.label.contains("fictiv-rcp-2026-01"), rcpDocument.label)
        XCTAssertTrue(rcpDocument.label.contains("Nu există o dovadă exactă"), rcpDocument.label)
        let directOpenButtons = app.buttons.matching(
            NSPredicate(format: "identifier BEGINSWITH %@", "open-regulatory-document-")
        )
        XCTAssertEqual(directOpenButtons.count, 0)
        XCTAssertFalse(app.staticTexts["regulatory-document-open-confirmation"].exists)
        for _ in 0..<4 where !pil.exists { app.swipeUp() }
        XCTAssertTrue(pil.exists)
        XCTAssertTrue(pil.label.contains("nu oferă"), pil.label)
        XCTAssertFalse(app.descendants(matching: .any)["regulatory-document-test-document-pil-direct"].exists)
    }

    @MainActor
    func testVerifiedProductDocumentsOpenExactSyntheticTargetsWithoutNetwork() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "online"
        app.launchEnvironment["INTERMED_TEST_DIRECT_LINK_FIXTURE"] = "1"
        app.launchEnvironment["INTERMED_TEST_CAPTURE_DOCUMENT_OPEN"] = "1"
        app.launch()

        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 10))
        search.tap()
        search.typeText("directlinkin")
        let rcpOnly = app.buttons["catalogue-product-mp\u{1f}fictional\u{1f}direct-link-ui"]
        XCTAssertTrue(rcpOnly.wait(for: \.isHittable, toEqual: true, timeout: 10))
        rcpOnly.tap()
        let name = app.staticTexts["medication-detail-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        XCTAssertTrue(name.label.contains("Directlinkin UI"), name.label)
        XCTAssertFalse(app.staticTexts["regulatory-document-open-confirmation"].exists)

        let rcpURL = "https://www.anm.ro/_/_RCP/FICT-UI-RCP.pdf"
        let openRCP = app.buttons["open-regulatory-document-rd\u{1f}fictional\u{1f}direct-link-ui-rcp"]
        let rcpURLText = app.staticTexts["regulatory-document-url-rd\u{1f}fictional\u{1f}direct-link-ui-rcp"]
        for _ in 0..<20 where !isFullyVisibleInContentArea(openRCP, app: app) {
            nudgeContentTowardFullVisibility(openRCP, app: app)
        }
        XCTAssertTrue(openRCP.exists)
        XCTAssertEqual(openRCP.label, "Deschide RCP-ul oficial")
        XCTAssertTrue(rcpURLText.exists)
        XCTAssertEqual(rcpURLText.label, rcpURL)
        XCTAssertTrue(openRCP.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(openRCP.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        XCTAssertTrue(isFullyVisibleInContentArea(openRCP, app: app))
        let rcpActionFrame = openRCP.frame
        print("DOCUMENT_ACTION_GEOMETRY RCP \(rcpActionFrame)")
        XCTAssertGreaterThanOrEqual(rcpActionFrame.width, 44, "\(rcpActionFrame)")
        XCTAssertGreaterThanOrEqual(rcpActionFrame.height, 44, "\(rcpActionFrame)")
        openRCP.tap()
        let rcpConfirmation = app.staticTexts["regulatory-document-open-confirmation"]
        XCTAssertTrue(rcpConfirmation.waitForExistence(timeout: 2))
        XCTAssertEqual(rcpConfirmation.label, "Deschidere externă pregătită: \(rcpURL)")

        let pilURL = "https://www.anm.ro/_/_PRO/FICT-UI-PIL.pdf"
        let openPIL = app.buttons["open-regulatory-document-rd\u{1f}fictional\u{1f}direct-link-ui-pil"]
        let pilURLText = app.staticTexts["regulatory-document-url-rd\u{1f}fictional\u{1f}direct-link-ui-pil"]
        for _ in 0..<20 where !isFullyVisibleInContentArea(openPIL, app: app) {
            nudgeContentTowardFullVisibility(openPIL, app: app)
        }
        XCTAssertTrue(openPIL.exists)
        XCTAssertEqual(openPIL.label, "Deschide prospectul oficial")
        XCTAssertTrue(pilURLText.exists)
        XCTAssertEqual(pilURLText.label, pilURL)
        XCTAssertTrue(openPIL.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(openPIL.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        XCTAssertTrue(isFullyVisibleInContentArea(openPIL, app: app))
        let pilActionFrame = openPIL.frame
        print("DOCUMENT_ACTION_GEOMETRY PIL \(pilActionFrame)")
        XCTAssertGreaterThanOrEqual(pilActionFrame.width, 44, "\(pilActionFrame)")
        XCTAssertGreaterThanOrEqual(pilActionFrame.height, 44, "\(pilActionFrame)")
        openPIL.tap()
        let pilConfirmation = app.staticTexts["regulatory-document-open-confirmation"]
        XCTAssertTrue(pilConfirmation.waitForExistence(timeout: 2))
        XCTAssertEqual(pilConfirmation.label, "Deschidere externă pregătită: \(pilURL)")
    }

    @MainActor
    func testDirectDocumentDetailRetainsDeepScrollAndActionsAcrossForeground() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "online"
        app.launchEnvironment["INTERMED_TEST_DIRECT_LINK_FIXTURE"] = "1"
        app.launch()
        assertDeepScrollCopyFavoriteAndBackSurviveForeground(
            app,
            query: "directlinkin",
            productID: "mp\u{1f}fictional\u{1f}direct-link-ui"
        )
    }

    @MainActor
    func testNoDocumentDetailRetainsDeepScrollAndActionsAcrossForeground() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_TWIN_CATALOGUE"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()
        openDemoCatalogue(app)
        assertDeepScrollCopyFavoriteAndBackSurviveForeground(
            app,
            query: "plusvol",
            productID: "test-invalid-cim"
        )
    }

    @MainActor
    private func assertDeepScrollCopyFavoriteAndBackSurviveForeground(
        _ app: XCUIApplication,
        query: String,
        productID: String
    ) {
        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 10))
        search.tap()
        search.typeText(query)
        let row = app.buttons["catalogue-product-" + productID]
        XCTAssertTrue(row.wait(for: \.isHittable, toEqual: true, timeout: 10))
        row.tap()
        XCTAssertTrue(app.staticTexts["medication-detail-name"].waitForExistence(timeout: 5))

        let bottomAnchor = app.staticTexts["Nu pentru uz clinic"]
        for _ in 0..<12 where !bottomAnchor.isHittable { app.swipeUp() }
        XCTAssertTrue(bottomAnchor.isHittable, "The bottom source-section anchor must be visible before backgrounding")
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(
            bottomAnchor.wait(for: \.isHittable, toEqual: true, timeout: 5),
            "Returning to the detail must preserve the deeply scrolled source-section anchor"
        )

        let copy = app.buttons["copy-medication-cim"]
        for _ in 0..<10 where !copy.exists { app.swipeDown() }
        XCTAssertTrue(copy.waitForExistence(timeout: 2))
        for _ in 0..<20 where !isFullyVisibleInContentArea(copy, app: app) {
            nudgeContentTowardFullVisibility(copy, app: app)
        }
        XCTAssertTrue(isFullyVisibleInContentArea(copy, app: app))
        copy.tap()
        XCTAssertTrue(app.staticTexts["copy-medication-cim-confirmation"].waitForExistence(timeout: 2))

        let favorite = app.buttons["toggle-medication-favorite"]
        XCTAssertTrue(favorite.wait(for: \.isHittable, toEqual: true, timeout: 5))
        favorite.tap()
        let back = app.navigationBars.buttons.matching(
            NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
        ).firstMatch
        XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
        back.tap()
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
    }

    @MainActor
    func testSharedPeerDeadlineRefreshesDirectDocumentRowWithoutReopeningCatalogue() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let controlID = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "online"
        app.launchEnvironment["INTERMED_TEST_DIRECT_LINK_FIXTURE"] = "1"
        app.launchEnvironment["INTERMED_TEST_SHARED_DIRECT_LINK_EXPIRY"] = "1"
        app.launchEnvironment["INTERMED_TEST_CAPTURE_DOCUMENT_OPEN"] = "1"
        app.launchEnvironment["INTERMED_TEST_CONTROL_ID"] = controlID
        app.launch()

        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 10))
        search.tap()
        search.typeText("directlinkin")
        let row = app.buttons["catalogue-product-mp\u{1f}fictional\u{1f}direct-link-ui"]
        XCTAssertTrue(row.wait(for: \.isHittable, toEqual: true, timeout: 10))
        row.tap()
        XCTAssertTrue(app.staticTexts["medication-detail-name"].waitForExistence(timeout: 5))

        let openRCP = app.buttons["open-regulatory-document-rd\u{1f}fictional\u{1f}direct-link-ui-rcp"]
        for _ in 0..<20 where !isFullyVisibleInContentArea(openRCP, app: app) {
            nudgeContentTowardFullVisibility(openRCP, app: app)
        }
        XCTAssertTrue(isFullyVisibleInContentArea(openRCP, app: app), "The shared link must open before the peer deadline")
        XCTAssertFalse(app.staticTexts["regulatory-document-open-confirmation"].exists)
        postFixtureControl(controlID: controlID, action: "direct-link-peer-expiry")

        let closed = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"),
            object: openRCP
        )
        XCTAssertEqual(
            XCTWaiter.wait(for: [closed], timeout: 30),
            .completed,
            "The visible open action must refresh closed when the earlier shared participant approval expires"
        )
        XCTAssertFalse(app.staticTexts["regulatory-document-open-confirmation"].exists)
        XCTAssertTrue(app.staticTexts["medication-detail-name"].exists)
        XCTAssertTrue(app.descendants(matching: .any)["regulatory-document-rd\u{1f}fictional\u{1f}direct-link-ui-rcp"].exists)
        XCTAssertFalse(app.staticTexts["detail-no-local-catalogue"].exists)
    }

    @MainActor
    func testMedicationDetailRejectsUnsupportedCIMNavigationButPreservesExactCopy() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_TWIN_CATALOGUE"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        search.typeText("plusvol")
        let row = app.buttons["catalogue-product-test-invalid-cim"]
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.tap()
        XCTAssertTrue(app.staticTexts["medication-detail-name"].waitForExistence(timeout: 5))

        let identity = app.staticTexts["anmdmr-reference-product-identity"]
        let invalid = app.staticTexts["anmdmr-reference-cim-invalid"]
        let copy = app.buttons["copy-medication-cim"]
        for _ in 0..<8 where !isFullyVisibleInContentArea(copy, app: app) {
            nudgeContentTowardFullVisibility(copy, app: app)
        }
        XCTAssertTrue(identity.exists)
        XCTAssertTrue(identity.label.contains("FICT+CIM+004"), identity.label)
        XCTAssertTrue(invalid.exists)
        XCTAssertTrue(app.descendants(matching: .any)["anmdmr-nomenclator-reference"].exists)
        XCTAssertEqual(app.staticTexts["anmdmr-nomenclator-url"].label, "https://nomenclator.anm.ro/medicamente")
        XCTAssertFalse(app.descendants(matching: .any)["anmdmr-cim-search-link"].exists)
        XCTAssertFalse(app.staticTexts["anmdmr-cim-search-url"].exists)
        XCTAssertTrue(copy.exists)
        XCTAssertEqual(copy.label, "Copiază CIM FICT+CIM+004")
        XCTAssertTrue(copy.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(copy.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        XCTAssertTrue(isFullyVisibleInContentArea(copy, app: app))
        copy.tap()
        XCTAssertTrue(app.staticTexts["copy-medication-cim-confirmation"].waitForExistence(timeout: 2))
    }

    private func postFixtureControl(controlID: String, action: String) {
        let center = CFNotificationCenterGetDarwinNotifyCenter()
        let name = CFNotificationName("org.intermed.reference.development.test-control.\(controlID).\(action)" as CFString)
        CFNotificationCenterPostNotification(center, name, nil, nil, true)
    }

    @MainActor
    private func openDemoCatalogueFromSettings(_ app: XCUIApplication) {
        let openDemo = app.buttons["open-demo-catalogue"]
        for _ in 0..<4 where !openDemo.isHittable { app.swipeUp() }
        XCTAssertTrue(openDemo.wait(for: \.isHittable, toEqual: true, timeout: 5))
        openDemo.tap()
        let confirmDemo = app.buttons["Deschide datele fictive"]
        XCTAssertTrue(confirmDemo.waitForExistence(timeout: 5))
        confirmDemo.tap()
    }

    @MainActor
    private func openDemoCatalogue(_ app: XCUIApplication) {
        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        openDemoCatalogueFromSettings(app)
    }

    @MainActor
    private func dragContent(up: Bool, points: CGFloat, app: XCUIApplication) {
        let distance = points / app.frame.height
        let startY = 0.55
        let endY = up ? startY - distance : startY + distance
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: startY))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: endY))
        start.press(forDuration: 0.05, thenDragTo: end,
                    withVelocity: XCUIGestureVelocity(80), thenHoldForDuration: 0.05)
    }

    @MainActor
    private func contentAreaVerticalBounds(app: XCUIApplication) -> (top: CGFloat, bottom: CGFloat) {
        var topLimit: CGFloat = 0
        let navigationBar = app.navigationBars.firstMatch
        if navigationBar.exists {
            let frame = navigationBar.frame
            if !frame.isNull, !frame.isEmpty { topLimit = frame.maxY }
        }
        var bottomLimit = app.windows.firstMatch.frame.maxY
        let tabBar = app.tabBars.firstMatch
        if tabBar.exists { bottomLimit = min(bottomLimit, tabBar.frame.minY) }
        let keyboard = app.keyboards.firstMatch
        if keyboard.exists { bottomLimit = min(bottomLimit, keyboard.frame.minY) }
        return (topLimit, bottomLimit)
    }

    @MainActor
    private func isFullyVisibleInContentArea(_ element: XCUIElement, app: XCUIApplication) -> Bool {
        guard element.exists, element.isHittable else { return false }
        let frame = element.frame
        guard !frame.isNull, !frame.isEmpty else { return false }
        let bounds = contentAreaVerticalBounds(app: app)
        return frame.minY >= bounds.top && frame.maxY <= bounds.bottom
    }

    @MainActor
    private func catalogueListFrame(app: XCUIApplication) -> CGRect? {
        let list = app.collectionViews["catalogue-list"]
        guard list.exists else { return nil }
        let frame = list.frame
        guard !frame.isNull, !frame.isEmpty else { return nil }
        return frame
    }

    static func catalogueRowVisibleBounds(listFrame: CGRect, windowFrame: CGRect, navigationBottom: CGFloat?,
                                          tabTop: CGFloat?, keyboardTop: CGFloat?) -> CGRect? {
        var top = max(listFrame.minY, windowFrame.minY)
        var bottom = min(listFrame.maxY, windowFrame.maxY)
        if let navigationBottom { top = max(top, navigationBottom) }
        if let tabTop { bottom = min(bottom, tabTop) }
        if let keyboardTop { bottom = min(bottom, keyboardTop) }
        let left = max(listFrame.minX, windowFrame.minX)
        let right = min(listFrame.maxX, windowFrame.maxX)
        guard right > left, bottom > top else { return nil }
        return CGRect(x: left, y: top, width: right - left, height: bottom - top)
    }

    static func visibleRowIntersection(rowFrame: CGRect, visibleBounds: CGRect?) -> CGRect? {
        guard let visibleBounds else { return nil }
        let intersection = rowFrame.intersection(visibleBounds)
        guard !intersection.isNull, !intersection.isEmpty,
              intersection.width >= 44, intersection.height >= 44 else { return nil }
        return intersection
    }

    @MainActor
    private func assertPersistentAccessibilityWarning(
        _ app: XCUIApplication,
        label: String = "Date demonstrative. Nu pentru uz clinic."
    ) {
        let warning = app.descendants(matching: .any)["catalogue-persistent-accessibility-warning"].firstMatch
        XCTAssertTrue(warning.waitForExistence(timeout: 5))
        let frame = warning.frame
        let windowFrame = app.windows.firstMatch.frame
        print("persistent-accessibility-warning frame=\(frame) window=\(windowFrame) label=\(warning.label) isHittable=\(warning.isHittable)")
        XCTAssertFalse(frame.isNull)
        XCTAssertFalse(frame.isEmpty)
        XCTAssertTrue(windowFrame.contains(frame), "The persistent accessibility warning must be wholly inside the window")
        XCTAssertTrue(warning.isHittable)
        XCTAssertEqual(warning.label, label)
    }

    @MainActor
    private func assertDedicatedNonclinicalWarning(_ app: XCUIApplication, label: String) {
        let dedicatedIDs = ["catalogue-development-warning", "catalogue-persistent-accessibility-warning"]
        let inDetail = app.staticTexts["medication-detail-name"].exists
        // Every visible element mentioning the phrase is considered, including a bare short label.
        let mentions = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Nu pentru uz clinic"))
        XCTAssertTrue(mentions.firstMatch.waitForExistence(timeout: 5))
        let visible = (0..<mentions.count).map { mentions.element(boundBy: $0) }.filter { $0.isHittable }
        print("dedicated-nonclinical-warning detail=\(inDetail) visible=\(visible.map { "\($0.elementType.rawValue)|\($0.identifier)|\($0.label)|\($0.frame)" })")
        if inDetail {
            XCTAssertEqual(visible.count, 1, "Medication detail must show exactly one nonclinical warning")
            XCTAssertEqual(visible.first?.elementType, .staticText)
            XCTAssertEqual(visible.first?.label, label)
            return
        }
        let identified = visible.filter { dedicatedIDs.contains($0.identifier) }
        guard let outer = identified.max(by: { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }) else {
            return XCTFail("The dedicated nonclinical warning element must be visible")
        }
        XCTAssertEqual(outer.label, label)
        XCTAssertEqual(Set(identified.map(\.identifier)).count, 1)
        // Only the dedicated element's own text may sit inside it; any other mention is a duplicate.
        let outerFrame = outer.frame.insetBy(dx: -1, dy: -1)
        for element in visible where element.frame != outer.frame || element.identifier != outer.identifier {
            XCTAssertEqual(element.elementType, .staticText, "\(element.identifier)|\(element.label)")
            XCTAssertEqual(element.label, label)
            XCTAssertTrue(outerFrame.contains(element.frame), "Separate nonclinical warning at \(element.frame): \(element.label)")
        }
    }

    @MainActor
    private func assertSingleVisibleNonclinicalWarning(
        _ app: XCUIApplication,
        label: String = "Date demonstrative. Nu pentru uz clinic."
    ) {
        let warnings = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Nu pentru uz clinic"))
        let visible = (0..<warnings.count).map { warnings.element(boundBy: $0) }.filter { $0.isHittable }
        print("nonclinical-warning visible=\(visible.map { "\($0.identifier)|\($0.label)|\($0.frame)" })")
        XCTAssertEqual(visible.count, 1, "Exactly one nonclinical warning must be visible")
        XCTAssertEqual(visible.first?.identifier, "catalogue-persistent-accessibility-warning")
        XCTAssertEqual(visible.first?.label, label)
    }

    @MainActor
    private func assertFirstResultUsableInInitialViewport(
        _ result: XCUIElement,
        app: XCUIApplication,
        warning: String = "Date demonstrative. Nu pentru uz clinic."
    ) {
        XCTAssertTrue(result.waitForExistence(timeout: 5), "The first result must be in the initial viewport without scrolling")
        let intersection = catalogueRowVisibleIntersection(result, app: app)
        let toggle = app.buttons["catalogue-filters-toggle"]
        print("ax5-initial-viewport row=\(result.frame) visible=\(String(describing: intersection)) toggle=\(toggle.frame) toggleValue=\(String(describing: toggle.value))")
        XCTAssertNotNil(intersection, "The first result needs at least 44x44 pt visible above the tab bar before any scroll")
        XCTAssertTrue(result.isHittable)
        XCTAssertTrue(toggle.isHittable)
        XCTAssertGreaterThanOrEqual(toggle.frame.height, 44)
        XCTAssertEqual(toggle.label, "Filtre")
        XCTAssertEqual(toggle.value as? String, "Niciun filtru activ")
        XCTAssertFalse(app.buttons["catalogue-filter-open-strength"].exists)
        assertSingleVisibleNonclinicalWarning(app, label: warning)
    }

    @MainActor
    private func assertNoFalseCatalogueStateWithSnapshot(_ app: XCUIApplication) {
        for _ in 0..<3 {
            scrollCatalogueResultsWithinContent(app: app)
        }
        let signIn = app.descendants(matching: .any)["catalogue-sign-in-heading"].firstMatch.exists
        let unavailable = app.staticTexts["Niciun catalog disponibil"].exists
        let retry = app.buttons["retry-official-catalogue"].exists
        let loading = app.descendants(matching: .any)["official-catalogue-loading"].firstMatch.exists
        print("catalogue-state-precedence signIn=\(signIn) unavailable=\(unavailable) retry=\(retry) loading=\(loading)")
        XCTAssertFalse(signIn)
        XCTAssertFalse(unavailable)
        XCTAssertFalse(retry)
        XCTAssertFalse(loading)
    }

    @MainActor
    private func catalogueRowVisibleBounds(app: XCUIApplication) -> CGRect? {
        guard let listFrame = catalogueListFrame(app: app) else { return nil }
        let windowFrame = app.windows.firstMatch.frame
        guard !windowFrame.isNull, !windowFrame.isEmpty else { return nil }
        let navigationBar = app.navigationBars.firstMatch
        let navigationBottom = navigationBar.exists && !navigationBar.frame.isNull && !navigationBar.frame.isEmpty
            ? navigationBar.frame.maxY : nil
        let tabBar = app.tabBars.firstMatch
        let tabTop = tabBar.exists && !tabBar.frame.isNull && !tabBar.frame.isEmpty
            ? tabBar.frame.minY : nil
        let keyboard = app.keyboards.firstMatch
        let keyboardTop = keyboard.exists && !keyboard.frame.isNull && !keyboard.frame.isEmpty
            ? keyboard.frame.minY : nil
        return Self.catalogueRowVisibleBounds(listFrame: listFrame, windowFrame: windowFrame,
                                              navigationBottom: navigationBottom,
                                              tabTop: tabTop, keyboardTop: keyboardTop)
    }

    @MainActor
    private func catalogueRowVisibleIntersection(_ element: XCUIElement, app: XCUIApplication) -> CGRect? {
        guard element.exists else { return nil }
        let frame = element.frame
        guard !frame.isNull, !frame.isEmpty else { return nil }
        return Self.visibleRowIntersection(rowFrame: frame, visibleBounds: catalogueRowVisibleBounds(app: app))
    }

    @MainActor
    private func exposesVisibleAreaInContent(_ element: XCUIElement, app: XCUIApplication) -> Bool {
        catalogueRowVisibleIntersection(element, app: app) != nil
    }

    @MainActor
    private func scrollCatalogueResultsWithinContent(app: XCUIApplication, up: Bool = true) {
        guard let bounds = catalogueRowVisibleBounds(app: app) else {
            return XCTFail("The identified catalogue list must expose visible bounds before scrolling rows")
        }
        let inset = bounds.height * 0.15
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let startY = up ? bounds.maxY - inset : bounds.minY + inset
        let endY = up ? bounds.minY + inset : bounds.maxY - inset
        let start = origin.withOffset(CGVector(dx: bounds.midX, dy: startY))
        let end = origin.withOffset(CGVector(dx: bounds.midX, dy: endY))
        start.press(forDuration: 0.08, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.1)
        XCTAssertTrue(app.tabBars.buttons["Catalog"].isSelected, "Scrolling the results left Catalog")
    }

    @MainActor
    private func tapVisibleArea(of element: XCUIElement, app: XCUIApplication) {
        XCTAssertTrue(element.exists)
        guard let intersection = catalogueRowVisibleIntersection(element, app: app) else {
            return XCTFail("The exact catalogue row must expose a minimum hit area inside the identified list bounds")
        }
        let origin = app.coordinate(withNormalizedOffset: .zero)
        origin.withOffset(CGVector(dx: intersection.midX, dy: intersection.midY)).tap()
    }

    @MainActor
    private func nudgeContentTowardFullVisibility(_ element: XCUIElement, app: XCUIApplication) {
        guard element.exists else {
            app.swipeUp()
            return
        }
        let frame = element.frame
        guard !frame.isNull, !frame.isEmpty else {
            app.swipeUp()
            return
        }
        let bounds = contentAreaVerticalBounds(app: app)
        if frame.maxY > bounds.bottom {
            dragContent(up: true, points: 40, app: app)
        } else if frame.minY < bounds.top {
            dragContent(up: false, points: 40, app: app)
        } else {
            app.swipeUp()
        }
    }

    @MainActor
    private func scrollTowardCatalogueElement(_ element: XCUIElement, app: XCUIApplication,
                                              revealLaterWhenAbsent: Bool = false) {
        // Swipe up to reveal later content only when the target sits below the visible list.
        let bounds = catalogueRowVisibleBounds(app: app)
        var revealLater = revealLaterWhenAbsent
        if element.exists, let bounds {
            let frame = element.frame
            revealLater = frame.midY > bounds.midY
            print("CATALOGUE_FILTER_NAVIGATION target=\(element.identifier) frame=\(frame) bounds=\(bounds) up=\(revealLater)")
        }
        scrollCatalogueResultsWithinContent(app: app, up: revealLater)
    }

    @MainActor
    private func selectCatalogueFilter(_ app: XCUIApplication, dimension: String, value: String, pickerQuery: String? = nil) {
        let dimensionRow = app.buttons["catalogue-filter-open-" + dimension]
        // Navigation only: at accessibility sizes the same chips sit behind the
        // single "Filtre" control, which is opened first.
        let filtersToggle = app.buttons["catalogue-filters-toggle"]
        for _ in 0..<6 where !dimensionRow.isHittable && !filtersToggle.isHittable {
            scrollTowardCatalogueElement(dimensionRow.exists ? dimensionRow : filtersToggle, app: app)
        }
        // Chips already loaded mean the panel is open; toggling would collapse it.
        let filterChipsLoaded = app.buttons.matching(
            NSPredicate(format: "identifier BEGINSWITH %@", "catalogue-filter-open-")
        ).count > 0
        if !dimensionRow.exists, !filterChipsLoaded, filtersToggle.exists {
            XCTAssertTrue(filtersToggle.wait(for: \.isHittable, toEqual: true, timeout: 5))
            filtersToggle.tap()
        }
        for _ in 0..<6 where !dimensionRow.isHittable {
            scrollTowardCatalogueElement(dimensionRow, app: app)
        }
        XCTAssertTrue(dimensionRow.wait(for: \.isHittable, toEqual: true, timeout: 5))
        dimensionRow.tap()
        if let pickerQuery {
            let pickerSearch = app.searchFields["Caută valori de filtru"]
            XCTAssertTrue(pickerSearch.wait(for: \.isHittable, toEqual: true, timeout: 5))
            pickerSearch.tap()
            pickerSearch.typeText(pickerQuery)
        }
        let choice = app.buttons["catalogue-filter-" + dimension + "-" + value]
        XCTAssertTrue(choice.waitForExistence(timeout: 5))
        choice.tap()
        XCTAssertTrue(app.searchFields["Caută valori de filtru"].waitForNonExistence(timeout: 5))
        XCTAssertTrue(dimensionRow.waitForExistence(timeout: 5))
    }

    @MainActor
    private func assertCatalogueFilterSelected(_ app: XCUIApplication, dimension: String, value: String) {
        let chip = app.buttons["catalogue-filter-open-" + dimension]
        XCTAssertTrue(chip.waitForExistence(timeout: 5))
        XCTAssertEqual(chip.value as? String, value)
    }

    @MainActor
    private func assertCatalogueFiltersCleared(_ app: XCUIApplication) {
        XCTAssertFalse(app.buttons["clear-catalogue-filters"].exists)
        for dimension in ["activeSubstance", "strength", "form"] {
            let chip = app.buttons["catalogue-filter-open-" + dimension]
            if chip.exists { XCTAssertEqual(chip.value as? String, "Nicio valoare selectată") }
        }
    }

    @MainActor
    func testCatalogueFiltersResetWhenLocalDataIsCleared() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let smallProduct = app.buttons["catalogue-product-demo-sirex-20"]
        let largeProduct = app.buttons["catalogue-product-demo-sirex-40"]
        selectCatalogueFilter(app, dimension: "activeSubstance", value: "Șirexină")
        XCTAssertTrue(app.staticTexts["Rezultate (2)"].waitForExistence(timeout: 5))
        assertCatalogueFilterSelected(app, dimension: "activeSubstance", value: "Șirexină")

        app.tabBars.buttons["Stare și setări"].tap()
        let reset = app.buttons["open-local-data-reset"]
        for _ in 0..<4 where !reset.isHittable { app.swipeUp() }
        XCTAssertTrue(reset.isHittable)
        reset.tap()
        let confirmReset = app.buttons["confirm-local-data-reset"]
        XCTAssertTrue(confirmReset.waitForExistence(timeout: 5))
        confirmReset.tap()
        openDemoCatalogueFromSettings(app)
        app.tabBars.buttons["Catalog"].tap()

        assertCatalogueFiltersCleared(app)
        XCTAssertFalse(smallProduct.exists)
        XCTAssertFalse(largeProduct.exists)
    }

    @MainActor
    func testCatalogueFiltersResetOnCatalogueSignOutAndReauthentication() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_SESSION_LIFECYCLE"] = "1"
        app.launch()

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let smallProduct = app.buttons["catalogue-product-demo-sirex-20"]
        let largeProduct = app.buttons["catalogue-product-demo-sirex-40"]
        selectCatalogueFilter(app, dimension: "activeSubstance", value: "Șirexină")
        XCTAssertTrue(app.staticTexts["Rezultate (2)"].waitForExistence(timeout: 5))
        assertCatalogueFilterSelected(app, dimension: "activeSubstance", value: "Șirexină")

        app.tabBars.buttons["Stare și setări"].tap()
        let signOut = app.buttons["Deconectează și șterge catalogul local"]
        for _ in 0..<4 where !signOut.isHittable { app.swipeDown() }
        XCTAssertTrue(signOut.wait(for: \.isHittable, toEqual: true, timeout: 5))
        signOut.tap()
        let email = app.textFields["E-mailul contului privat"]
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        app.tabBars.buttons["Catalog"].tap()
        assertCatalogueFiltersCleared(app)
        XCTAssertFalse(smallProduct.exists)
        XCTAssertFalse(largeProduct.exists)

        app.tabBars.buttons["Stare și setări"].tap()
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        email.tap()
        email.typeText("lifecycle@example.invalid")
        app.buttons["Trimite cod prin e-mail"].tap()
        let code = app.secureTextFields["Cod din e-mail"]
        XCTAssertTrue(code.waitForExistence(timeout: 5))
        code.tap()
        code.typeText("123456")
        app.buttons["Verifică codul"].tap()
        XCTAssertTrue(signOut.waitForExistence(timeout: 5))
        app.tabBars.buttons["Catalog"].tap()
        assertCatalogueFiltersCleared(app)
        XCTAssertFalse(smallProduct.exists)
        XCTAssertFalse(largeProduct.exists)
    }

    @MainActor
    func testPrivateCatalogueSignOutClearsResultsAndFilters() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_SESSION_LIFECYCLE"] = "1"
        app.launchEnvironment["INTERMED_TEST_PRIVATE_CATALOGUE_SNAPSHOT"] = "1"
        app.launch()

        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        search.typeText("sirex")
        XCTAssertTrue(app.staticTexts["Rezultate (2)"].waitForExistence(timeout: 5))

        let smallProduct = app.buttons["catalogue-product-demo-sirex-20"]
        let largeProduct = app.buttons["catalogue-product-demo-sirex-40"]
        selectCatalogueFilter(app, dimension: "strength", value: "40 unități fictive")
        XCTAssertTrue(app.staticTexts["Rezultate (1)"].waitForExistence(timeout: 5))
        assertCatalogueFilterSelected(app, dimension: "strength", value: "40 unități fictive")
        XCTAssertFalse(smallProduct.exists)
        XCTAssertTrue(largeProduct.exists)

        app.tabBars.buttons["Stare și setări"].tap()
        let signOut = app.buttons["Deconectează și șterge catalogul local"]
        for _ in 0..<4 where !signOut.isHittable { app.swipeDown() }
        XCTAssertTrue(signOut.wait(for: \.isHittable, toEqual: true, timeout: 5))
        signOut.tap()
        XCTAssertTrue(app.textFields["E-mailul contului privat"].waitForExistence(timeout: 5))
        app.tabBars.buttons["Catalog"].tap()

        assertCatalogueFiltersCleared(app)
        XCTAssertFalse(app.staticTexts["Rezultate (1)"].exists)
        XCTAssertFalse(app.staticTexts["Rezultate (2)"].exists)
        XCTAssertFalse(smallProduct.exists)
        XCTAssertFalse(largeProduct.exists)
    }

    @MainActor
    func testVerifiedCatalogueAtAccessibilityXXXLShowsFirstResultAndSingleWarning() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "online"
        app.launch()

        let warning = "Versiune de dezvoltare. Nu pentru uz clinic."
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 10))
        search.tap()
        search.typeText("fictivol\n")
        let product = app.buttons["catalogue-product-mp\u{1f}fictional\u{1f}cache-recovery"]
        assertFirstResultUsableInInitialViewport(product, app: app, warning: warning)

        let status = app.descendants(matching: .any)["catalogue-status-disclosure"].firstMatch
        for _ in 0..<10 where !status.exists { scrollCatalogueResultsWithinContent(app: app) }
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertTrue(status.label.contains("Catalog local verificat"), status.label)
        XCTAssertFalse(status.label.contains("Nu pentru uz clinic"), status.label)
        assertSingleVisibleNonclinicalWarning(app, label: warning)
    }

    @MainActor
    func testRecoveredCatalogueAtAccessibilityXXXLShowsFirstResultStatusAndSingleWarning() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "online"
        app.launchEnvironment["INTERMED_TEST_RECOVERY_REFRESH_GENERATION"] = "1"
        app.launch()

        // Same synthetic steps as testCheckForUpdatesRecoversCorruptCacheAfterFailedDownload
        // to reach a recovered previous copy, then relaunch at the largest text size.
        let status = app.descendants(matching: .any)["catalogue-status-disclosure"].firstMatch
        XCTAssertTrue(status.waitForExistence(timeout: 10))
        app.terminate()
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "offline"
        app.launch()
        XCTAssertTrue(status.waitForExistence(timeout: 10))
        app.tabBars.buttons["Stare și setări"].tap()
        let check = app.buttons["Verifică actualizările"]
        let failure = app.descendants(matching: .any)["official-catalogue-update-failed"].firstMatch
        let refreshedVersion = app.staticTexts.matching(NSPredicate(format: "label == %@", "Versiune, cache-recovery-refresh")).firstMatch
        XCTAssertTrue(check.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        check.tap()
        XCTAssertTrue(failure.waitForExistence(timeout: 10))
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        check.tap()
        XCTAssertTrue(refreshedVersion.waitForExistence(timeout: 10))
        app.terminate()

        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launchEnvironment["INTERMED_TEST_DAMAGE_REFRESH_SLOT"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        let warning = "Versiune de dezvoltare. Nu pentru uz clinic."
        let recovered = "A fost recuperată copia locală anterioară."
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 10))
        search.tap()
        search.typeText("fictivol\n")
        let product = app.buttons["catalogue-product-mp\u{1f}fictional\u{1f}cache-recovery"]
        assertFirstResultUsableInInitialViewport(product, app: app, warning: warning)
        assertDedicatedNonclinicalWarning(app, label: warning)

        // The recovered status stays complete and reachable directly after the first result.
        for _ in 0..<10 where !status.exists { scrollCatalogueResultsWithinContent(app: app) }
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertTrue(status.label.contains("Catalog local verificat"), status.label)
        XCTAssertTrue(status.label.contains(recovered), status.label)
        XCTAssertFalse(status.label.contains("Nu pentru uz clinic"), status.label)
        XCTAssertGreaterThanOrEqual(status.frame.minY, product.frame.maxY - 1)
        assertSingleVisibleNonclinicalWarning(app, label: warning)

        // One control: select, clear one filter, select again, reset all.
        let toggle = app.buttons["catalogue-filters-toggle"]
        selectCatalogueFilter(app, dimension: "strength", value: "10 mg/5 ml")
        assertCatalogueFilterSelected(app, dimension: "strength", value: "10 mg/5 ml")
        XCTAssertEqual(toggle.value as? String, "1 filtru activ")
        let clearStrength = app.buttons["catalogue-filter-clear-strength"]
        XCTAssertTrue(clearStrength.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertGreaterThanOrEqual(clearStrength.frame.width, 44)
        XCTAssertGreaterThanOrEqual(clearStrength.frame.height, 44)
        clearStrength.tap()
        XCTAssertTrue(clearStrength.waitForNonExistence(timeout: 5))
        XCTAssertEqual(toggle.value as? String, "Niciun filtru activ")
        assertCatalogueFiltersCleared(app)
        selectCatalogueFilter(app, dimension: "strength", value: "10 mg/5 ml")
        XCTAssertEqual(toggle.value as? String, "1 filtru activ")
        let clearAll = app.buttons["clear-catalogue-filters"]
        XCTAssertTrue(clearAll.wait(for: \.isHittable, toEqual: true, timeout: 5))
        clearAll.tap()
        assertCatalogueFiltersCleared(app)
        XCTAssertEqual(toggle.value as? String, "Niciun filtru activ")
        XCTAssertEqual(search.value as? String, "fictivol")

        // Zero matches: nothing to protect, so the recovered status is shown ahead of the empty result.
        let clear = app.buttons["Șterge căutarea"]
        XCTAssertTrue(clear.wait(for: \.isHittable, toEqual: true, timeout: 5))
        clear.tap()
        search.tap()
        search.typeText("zero-match-query\n")
        let emptyState = app.staticTexts.matching(
            NSPredicate(format: "label BEGINSWITH %@ OR label BEGINSWITH %@ OR label BEGINSWITH %@", "Niciun rezultat", "No Results", "Fără rezultate")
        ).firstMatch
        for _ in 0..<10 where !emptyState.exists { scrollCatalogueResultsWithinContent(app: app) }
        XCTAssertTrue(emptyState.waitForExistence(timeout: 5))
        XCTAssertFalse(product.exists)
        for _ in 0..<10 where !status.exists { scrollCatalogueResultsWithinContent(app: app, up: false) }
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertTrue(status.label.contains(recovered), status.label)
        XCTAssertFalse(status.label.contains("Nu pentru uz clinic"), status.label)
        assertPersistentAccessibilityWarning(app, label: warning)
        assertSingleVisibleNonclinicalWarning(app, label: warning)
    }

    @MainActor
    func testCatalogueFilterSheetDismissesWhenCatalogueAccessExpires() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let controlID = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "expiring"
        app.launchEnvironment["INTERMED_TEST_CONTROL_ID"] = controlID
        app.launch()

        XCTAssertTrue(app.descendants(matching: .any)["catalogue-status-disclosure"].firstMatch.waitForExistence(timeout: 10))
        selectCatalogueFilter(app, dimension: "strength", value: "10 mg/5 ml")
        let strengthRow = app.buttons["catalogue-filter-open-strength"]
        let selectedStrength = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "value == %@", "10 mg/5 ml"),
            object: strengthRow
        )
        XCTAssertEqual(XCTWaiter.wait(for: [selectedStrength], timeout: 5), .completed)
        XCTAssertTrue(strengthRow.wait(for: \.isHittable, toEqual: true, timeout: 5))
        strengthRow.tap()
        XCTAssertTrue(app.searchFields["Caută valori de filtru"].waitForExistence(timeout: 5))
        postFixtureControl(controlID: controlID, action: "catalogue-expiry")

        XCTAssertTrue(strengthRow.waitForNonExistence(timeout: 15))
        XCTAssertTrue(app.descendants(matching: .any)["catalogue-status-disclosure"].firstMatch.waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.searchFields["Caută valori de filtru"].waitForNonExistence(timeout: 5))
        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.wait(for: \.isHittable, toEqual: true, timeout: 5))
        settings.tap()
        XCTAssertTrue(app.buttons["open-development-calculators"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["catalogue-filter-strength-10 mg/5 ml"].exists)
        XCTAssertFalse(strengthRow.exists)
    }

    @MainActor
    func testDemoCatalogueSignOutRefreshesUnfilteredNonemptyQuery() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_SESSION_LIFECYCLE"] = "1"
        app.launch()

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        search.typeText("sirex")
        XCTAssertTrue(app.staticTexts["Rezultate (2)"].waitForExistence(timeout: 5))

        let smallProduct = app.buttons["catalogue-product-demo-sirex-20"]
        let largeProduct = app.buttons["catalogue-product-demo-sirex-40"]
        selectCatalogueFilter(app, dimension: "strength", value: "40 unități fictive")
        XCTAssertTrue(app.staticTexts["Rezultate (1)"].waitForExistence(timeout: 5))
        assertCatalogueFilterSelected(app, dimension: "strength", value: "40 unități fictive")
        XCTAssertFalse(smallProduct.exists)
        XCTAssertTrue(largeProduct.exists)

        app.tabBars.buttons["Stare și setări"].tap()
        let signOut = app.buttons["Deconectează și șterge catalogul local"]
        for _ in 0..<4 where !signOut.isHittable { app.swipeDown() }
        XCTAssertTrue(signOut.wait(for: \.isHittable, toEqual: true, timeout: 5))
        signOut.tap()
        app.tabBars.buttons["Catalog"].tap()

        assertCatalogueFiltersCleared(app)
        XCTAssertTrue(app.staticTexts["Rezultate (2)"].waitForExistence(timeout: 5))
        XCTAssertTrue(smallProduct.exists)
        XCTAssertTrue(largeProduct.exists)
        XCTAssertFalse(app.buttons["catalogue-product-demo-fictivol-50"].exists)
    }

    @MainActor
    func testCatalogueFilterSelectionSurvivesSuccessfulCatalogueRefresh() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "online"
        app.launchEnvironment["INTERMED_TEST_RECOVERY_REFRESH_GENERATION"] = "1"
        app.launch()

        let status = app.descendants(matching: .any)["catalogue-status-disclosure"].firstMatch
        let missing = "Data publicării la sursă: indisponibilă"
        let recovered = "A fost recuperată copia locală anterioară."
        let retained = "Actualizarea nu a putut fi verificată. Se afișează copia locală verificată."
        let updated = "Data publicării la sursă: 2025-12-31"
        let catalog = app.tabBars.buttons["Catalog"]
        let settings = app.tabBars.buttons["Stare și setări"]
        let favorites = app.tabBars.buttons["Favorite"]
        let search = app.textFields["catalogue-search"]
        let id = "mp\u{1f}fictional\u{1f}cache-recovery"
        let product = app.buttons["catalogue-product-" + id]
        let favorite = app.descendants(matching: .any)["favorite-" + id].firstMatch
        let title = app.staticTexts["medication-detail-name"]
        let toggle = app.buttons["toggle-medication-favorite"]

        func verifyStatus(_ source: String, failed: Bool = false, fallback: Bool = false, timeout: TimeInterval = 5) {
            let expected = app.descendants(matching: .any).matching(
                NSPredicate(format: "identifier == %@ AND label CONTAINS %@", "catalogue-status-disclosure", source)
            ).firstMatch
            XCTAssertTrue(expected.waitForExistence(timeout: timeout))
            let label = expected.label
            XCTAssertTrue(label.contains("Catalog local verificat"), label)
            // The warning left the status label for its own element: it must be
            // hittable exactly once with the exact wording, and not repeated here.
            XCTAssertFalse(label.contains("Nu pentru uz clinic"), label)
            assertDedicatedNonclinicalWarning(app, label: "Versiune de dezvoltare. Nu pentru uz clinic.")
            XCTAssertEqual(label.contains(retained), failed, label)
            XCTAssertEqual(label.contains(recovered), fallback, label)
            XCTAssertFalse(label.contains("Se verifică actualizările"), label)
            XCTAssertFalse(label.contains("manifest-only"), label)
        }

        func verifyPublication(version: String, published: String) {
            XCTAssertTrue(status.wait(for: \.isHittable, toEqual: true, timeout: 5))
            status.tap()
            let date = app.staticTexts["Publicat de InterMED: " + published]
            XCTAssertTrue(date.waitForExistence(timeout: 5))
            XCTAssertTrue(app.staticTexts["Versiune: " + version].waitForExistence(timeout: 5))
            status.tap()
            XCTAssertTrue(date.waitForNonExistence(timeout: 5))
        }

        verifyStatus(missing, timeout: 10)
        verifyPublication(version: "cache-recovery", published: "2026-01-01T00:00:00Z")
        app.terminate()
        // Reopen the intact cache. The fixture fails the next download only.
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "offline"
        app.launch()
        verifyStatus(missing, timeout: 10)
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        search.typeText("fictivol\n")
        XCTAssertTrue(product.wait(for: \.isHittable, toEqual: true, timeout: 5))
        product.tap()
        XCTAssertTrue(title.wait(for: \.label, toEqual: "Fictivol Recovery", timeout: 5))
        verifyStatus(missing)
        XCTAssertTrue(toggle.wait(for: \.label, toEqual: "Adaugă la Favorite", timeout: 5))
        toggle.tap()
        XCTAssertTrue(toggle.wait(for: \.label, toEqual: "Elimină din Favorite", timeout: 5))
        let back = app.navigationBars.buttons.matching(
            NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
        ).firstMatch
        XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
        back.tap()
        selectCatalogueFilter(app, dimension: "strength", value: "10 mg/5 ml")
        XCTAssertTrue(app.staticTexts["Rezultate (1)"].waitForExistence(timeout: 5))
        assertCatalogueFilterSelected(app, dimension: "strength", value: "10 mg/5 ml")

        app.tabBars.buttons["Stare și setări"].tap()
        let initialVersion = app.staticTexts.matching(NSPredicate(format: "label == %@", "Versiune, cache-recovery")).firstMatch
        let refreshedVersion = app.staticTexts.matching(NSPredicate(format: "label == %@", "Versiune, cache-recovery-refresh")).firstMatch
        XCTAssertTrue(initialVersion.waitForExistence(timeout: 5))
        XCTAssertFalse(refreshedVersion.exists)
        XCTAssertTrue(app.staticTexts["Data publicării la sursă: indisponibilă"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Publicat de InterMED: 2026-01-01T00:00:00Z"].exists)
        let check = app.buttons["Verifică actualizările"]
        XCTAssertTrue(check.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        check.tap()
        let failure = app.descendants(matching: .any)["official-catalogue-update-failed"].firstMatch
        XCTAssertTrue(failure.waitForExistence(timeout: 10))
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        XCTAssertTrue(initialVersion.exists)
        catalog.tap()
        verifyStatus(missing, failed: true)
        XCTAssertEqual(search.value as? String, "fictivol")
        assertCatalogueFilterSelected(app, dimension: "strength", value: "10 mg/5 ml")
        XCTAssertTrue(product.waitForExistence(timeout: 5))
        assertNoFalseCatalogueStateWithSnapshot(app)
        favorites.tap()
        XCTAssertTrue(favorite.wait(for: \.isHittable, toEqual: true, timeout: 5))
        favorite.tap()
        XCTAssertTrue(title.wait(for: \.label, toEqual: "Fictivol Recovery", timeout: 5))
        verifyStatus(missing, failed: true)
        verifyPublication(version: "cache-recovery", published: "2026-01-01T00:00:00Z")

        settings.tap()
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        check.tap()
        XCTAssertTrue(refreshedVersion.waitForExistence(timeout: 10))
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        XCTAssertFalse(failure.exists)
        XCTAssertTrue(app.staticTexts[updated].waitForExistence(timeout: 5))
        favorites.tap()
        XCTAssertTrue(title.wait(for: \.label, toEqual: "Fictivol Recovery V2", timeout: 5))
        XCTAssertTrue(toggle.wait(for: \.label, toEqual: "Elimină din Favorite", timeout: 5))
        verifyStatus(updated)
        verifyPublication(version: "cache-recovery-refresh", published: "2026-01-02T00:00:00Z")
        app.tabBars.buttons["Catalog"].tap()
        verifyStatus(updated)
        XCTAssertEqual(search.value as? String, "fictivol")
        XCTAssertTrue(app.staticTexts["Rezultate (1)"].waitForExistence(timeout: 5))
        assertCatalogueFilterSelected(app, dimension: "strength", value: "10 mg/5 ml")
        XCTAssertTrue(app.buttons["catalogue-product-mp\u{1f}fictional\u{1f}cache-recovery"].exists)
        let refreshedProduct = app.buttons.matching(
            NSPredicate(format: "identifier == %@ AND label CONTAINS %@", "catalogue-product-" + id, "Fictivol Recovery V2")
        ).firstMatch
        XCTAssertTrue(refreshedProduct.waitForExistence(timeout: 5))

        app.terminate()
        app.launchEnvironment["INTERMED_TEST_DAMAGE_REFRESH_SLOT"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()
        verifyStatus(missing, fallback: true, timeout: 10)
        verifyPublication(version: "cache-recovery", published: "2026-01-01T00:00:00Z")
        assertNoFalseCatalogueStateWithSnapshot(app)
        favorites.tap()
        XCTAssertTrue(favorite.wait(for: \.isHittable, toEqual: true, timeout: 5))
        favorite.tap()
        XCTAssertTrue(title.wait(for: \.label, toEqual: "Fictivol Recovery", timeout: 5))
        verifyStatus(missing, fallback: true)

        // The demo replaces lookup only. Settings still manages the recovered official copy.
        settings.tap()
        openDemoCatalogueFromSettings(app)
        let hideDemo = app.buttons["hide-demo-catalogue"]
        XCTAssertTrue(hideDemo.waitForExistence(timeout: 5))
        XCTAssertTrue(check.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        check.tap()
        XCTAssertTrue(failure.waitForExistence(timeout: 10))
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        catalog.tap()
        let warning = app.descendants(matching: .any)["catalogue-development-warning"].firstMatch
        XCTAssertTrue(warning.wait(for: \.label, toEqual: "Date demonstrative. Nu pentru uz clinic.", timeout: 5))
        XCTAssertFalse(status.exists)
        for text in ["Data publicării la sursă", "Publicat de InterMED", retained, recovered] {
            XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch.exists)
        }
        settings.tap()
        XCTAssertTrue(failure.waitForExistence(timeout: 5))
        XCTAssertTrue(check.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        check.tap()
        XCTAssertTrue(failure.waitForNonExistence(timeout: 10))
        XCTAssertTrue(check.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        XCTAssertTrue(hideDemo.wait(for: \.isHittable, toEqual: true, timeout: 5))
        hideDemo.tap()
        XCTAssertTrue(refreshedVersion.waitForExistence(timeout: 5))
        XCTAssertFalse(failure.exists)
        catalog.tap()
        verifyStatus(updated)
    }

    @MainActor
    func testHighCardinalityCatalogueFiltersReachDimensionsDirectlyAndClearAcrossDimensions() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launchEnvironment["INTERMED_TEST_FILTER_SCALE_CATALOGUE"] = "1"
        app.launch()

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let substanceRow = app.buttons["catalogue-filter-open-activeSubstance"]
        let strengthRow = app.buttons["catalogue-filter-open-strength"]
        let formRow = app.buttons["catalogue-filter-open-form"]
        XCTAssertTrue(substanceRow.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(strengthRow.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(formRow.wait(for: \.isHittable, toEqual: true, timeout: 5))

        selectCatalogueFilter(app, dimension: "strength", value: "10 mg/5 ml", pickerQuery: "10 mg/5 ml")
        selectCatalogueFilter(app, dimension: "form", value: "Sirop demonstrativ")
        selectCatalogueFilter(app, dimension: "activeSubstance", value: "Șirexină compusă", pickerQuery: "sirex")

        let compound = app.buttons["catalogue-product-demo-scale-compound"]
        XCTAssertTrue(app.staticTexts["Rezultate (1)"].waitForExistence(timeout: 5))
        XCTAssertTrue(compound.exists)
        XCTAssertFalse(app.buttons["catalogue-product-demo-scale-000"].exists)
        assertCatalogueFilterSelected(app, dimension: "activeSubstance", value: "Șirexină compusă")
        assertCatalogueFilterSelected(app, dimension: "strength", value: "10 mg/5 ml")
        assertCatalogueFilterSelected(app, dimension: "form", value: "Sirop demonstrativ")

        XCTAssertTrue(strengthRow.wait(for: \.isHittable, toEqual: true, timeout: 5))
        strengthRow.tap()
        let pickerSearch = app.searchFields["Caută valori de filtru"]
        XCTAssertTrue(pickerSearch.wait(for: \.isHittable, toEqual: true, timeout: 5))
        pickerSearch.tap()
        pickerSearch.typeText("10 mg/5 ml")
        let selectedStrength = app.buttons["catalogue-filter-strength-10 mg/5 ml"]
        XCTAssertTrue(selectedStrength.waitForExistence(timeout: 5))
        XCTAssertTrue(selectedStrength.isSelected)
        selectedStrength.tap()
        XCTAssertTrue(strengthRow.waitForExistence(timeout: 5))
        XCTAssertEqual(strengthRow.value as? String, "Nicio valoare selectată")
        assertCatalogueFilterSelected(app, dimension: "activeSubstance", value: "Șirexină compusă")
        assertCatalogueFilterSelected(app, dimension: "form", value: "Sirop demonstrativ")

        selectCatalogueFilter(app, dimension: "strength", value: "10 mg/5 ml", pickerQuery: "10 mg/5 ml")
        assertCatalogueFilterSelected(app, dimension: "strength", value: "10 mg/5 ml")
        let clearStrength = app.buttons["catalogue-filter-clear-strength"]
        XCTAssertTrue(clearStrength.wait(for: \.isHittable, toEqual: true, timeout: 5))
        clearStrength.tap()
        XCTAssertEqual(strengthRow.value as? String, "Nicio valoare selectată")
        assertCatalogueFilterSelected(app, dimension: "activeSubstance", value: "Șirexină compusă")
        assertCatalogueFilterSelected(app, dimension: "form", value: "Sirop demonstrativ")

        let clearAll = app.buttons["clear-catalogue-filters"]
        XCTAssertTrue(clearAll.wait(for: \.isHittable, toEqual: true, timeout: 5))
        clearAll.tap()
        assertCatalogueFiltersCleared(app)
        XCTAssertFalse(compound.exists)
    }

    @MainActor
    func testCatalogueFiltersPreserveExactProductAndClearWithoutReplacingRows() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        let openDemo = app.buttons["open-demo-catalogue"]
        for _ in 0..<4 where !openDemo.isHittable { app.swipeUp() }
        XCTAssertTrue(openDemo.wait(for: \.isHittable, toEqual: true, timeout: 5))
        openDemo.tap()
        let confirmDemo = app.buttons["Deschide datele fictive"]
        XCTAssertTrue(confirmDemo.waitForExistence(timeout: 5))
        confirmDemo.tap()
        app.tabBars.buttons["Catalog"].tap()

        let search = app.textFields["catalogue-search"]
        let smallProduct = app.buttons["catalogue-product-demo-sirex-20"]
        let largeProduct = app.buttons["catalogue-product-demo-sirex-40"]
        let otherProduct = app.buttons["catalogue-product-demo-fictivol-50"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        selectCatalogueFilter(app, dimension: "activeSubstance", value: "Șirexină")
        XCTAssertTrue(app.staticTexts["Rezultate (2)"].waitForExistence(timeout: 5))
        XCTAssertTrue(smallProduct.exists)
        XCTAssertTrue(largeProduct.exists)
        XCTAssertFalse(otherProduct.exists)
        assertCatalogueFilterSelected(app, dimension: "activeSubstance", value: "Șirexină")

        selectCatalogueFilter(app, dimension: "strength", value: "40 unități fictive")
        selectCatalogueFilter(app, dimension: "form", value: "Capsulă demonstrativă")
        XCTAssertTrue(app.staticTexts["Rezultate (1)"].waitForExistence(timeout: 5))
        XCTAssertFalse(smallProduct.exists)
        XCTAssertTrue(largeProduct.exists)

        search.tap()
        search.typeText("sirex")
        XCTAssertTrue(largeProduct.waitForExistence(timeout: 5))
        largeProduct.tap()
        let title = app.staticTexts["medication-detail-name"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Șirex 40")
        let favoriteToggle = app.buttons["toggle-medication-favorite"]
        XCTAssertTrue(favoriteToggle.waitForExistence(timeout: 5))
        favoriteToggle.tap()
        XCTAssertEqual(favoriteToggle.label, "Elimină din Favorite")
        let back = app.navigationBars.buttons.matching(
            NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
        ).firstMatch
        XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
        back.tap()
        XCTAssertTrue(largeProduct.waitForExistence(timeout: 5))
        XCTAssertFalse(smallProduct.exists)
        XCTAssertEqual(search.value as? String, "sirex")
        assertCatalogueFilterSelected(app, dimension: "strength", value: "40 unități fictive")
        assertCatalogueFilterSelected(app, dimension: "form", value: "Capsulă demonstrativă")

        app.tabBars.buttons["Favorite"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["favorite-demo-sirex-40"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertFalse(app.descendants(matching: .any)["favorite-demo-sirex-20"].firstMatch.exists)
        app.tabBars.buttons["Catalog"].tap()

        let clearFilters = app.buttons["clear-catalogue-filters"]
        XCTAssertTrue(clearFilters.wait(for: \.isHittable, toEqual: true, timeout: 5))
        clearFilters.tap()
        XCTAssertTrue(app.staticTexts["Rezultate (2)"].waitForExistence(timeout: 5))
        XCTAssertTrue(smallProduct.exists)
        XCTAssertTrue(largeProduct.exists)

        let clearSearch = app.buttons["Șterge căutarea"]
        XCTAssertTrue(clearSearch.wait(for: \.isHittable, toEqual: true, timeout: 5))
        clearSearch.tap()
        selectCatalogueFilter(app, dimension: "strength", value: "50 unități fictive")
        assertCatalogueFilterSelected(app, dimension: "strength", value: "50 unități fictive")
        search.tap()
        search.typeText("sirex\n")
        XCTAssertTrue(app.staticTexts["catalogue-filtered-empty"].waitForExistence(timeout: 5))
        XCTAssertFalse(smallProduct.exists)
        XCTAssertFalse(largeProduct.exists)
        let clearEmpty = app.buttons["clear-catalogue-filters-empty"]
        XCTAssertTrue(clearEmpty.wait(for: \.isHittable, toEqual: true, timeout: 5))
        clearEmpty.tap()
        XCTAssertTrue(app.staticTexts["Rezultate (2)"].waitForExistence(timeout: 5))
        XCTAssertTrue(smallProduct.exists)
        XCTAssertTrue(largeProduct.exists)
    }

    @MainActor
    func testFictionalCataloguePreservesSearchWhenGoingBackAtAccessibilityXXXL() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()
        defer { app.terminate() }

        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.wait(for: \.isHittable, toEqual: true, timeout: 10))
        settings.tap()

        let openDemo = app.buttons["open-demo-catalogue"]
        for _ in 0..<6 where !openDemo.isHittable { app.swipeUp() }
        XCTAssertTrue(openDemo.wait(for: \.isHittable, toEqual: true, timeout: 5))
        openDemo.tap()
        let confirmDemo = app.buttons["Deschide datele fictive"]
        XCTAssertTrue(confirmDemo.wait(for: \.isHittable, toEqual: true, timeout: 5))
        confirmDemo.tap()
        app.tabBars.buttons["Catalog"].tap()

        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        let query = "fictivol"
        search.typeText(query + "\n")

        let result = app.buttons["catalogue-product-demo-fictivol-50"]
        assertFirstResultUsableInInitialViewport(result, app: app)
        for _ in 0..<4 where !result.isHittable { scrollCatalogueResultsWithinContent(app: app) }
        XCTAssertTrue(result.wait(for: \.isHittable, toEqual: true, timeout: 5))
        assertPersistentAccessibilityWarning(app)
        tapVisibleArea(of: result, app: app)

        let title = app.staticTexts["medication-detail-name"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Fictivol 50")

        let back = app.navigationBars.buttons.matching(
            NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
        ).firstMatch
        XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
        back.tap()
        assertPersistentAccessibilityWarning(app)

        XCTAssertTrue(search.waitForExistence(timeout: 5))
        XCTAssertEqual(search.value as? String, query)
        XCTAssertTrue(result.wait(for: \.isHittable, toEqual: true, timeout: 5))

        // Establish both strengths before filtering so an absent sibling is meaningful.
        let clear = app.buttons["Șterge căutarea"]
        XCTAssertTrue(clear.wait(for: \.isHittable, toEqual: true, timeout: 5))
        clear.tap()
        search.tap()
        search.typeText("zero-match-query\n")
        assertNoFalseCatalogueStateWithSnapshot(app)
        let emptyState = app.staticTexts.matching(
            NSPredicate(format: "label BEGINSWITH %@ OR label BEGINSWITH %@ OR label BEGINSWITH %@", "Niciun rezultat", "No Results", "Fără rezultate")
        ).firstMatch
        XCTAssertTrue(emptyState.waitForExistence(timeout: 5))
        XCTAssertFalse(result.exists)
        assertPersistentAccessibilityWarning(app)
        assertSingleVisibleNonclinicalWarning(app)
        XCTAssertTrue(clear.wait(for: \.isHittable, toEqual: true, timeout: 5))
        clear.tap()
        search.tap()
        search.typeText("fictivol\n")
        XCTAssertTrue(result.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(result.label.contains("FICT-CIM-001"), result.label)
        assertNoFalseCatalogueStateWithSnapshot(app)
        XCTAssertTrue(clear.wait(for: \.isHittable, toEqual: true, timeout: 5))
        clear.tap()
        search.tap()
        search.typeText("sirex\n")
        let sibling = app.buttons["catalogue-product-demo-sirex-20"]
        let selected = app.buttons["catalogue-product-demo-sirex-40"]
        XCTAssertTrue(result.waitForNonExistence(timeout: 5))
        for _ in 0..<4 where !sibling.isHittable { scrollCatalogueResultsWithinContent(app: app) }
        XCTAssertTrue(sibling.wait(for: \.isHittable, toEqual: true, timeout: 5))
        for _ in 0..<4 where !selected.isHittable { scrollCatalogueResultsWithinContent(app: app) }
        XCTAssertTrue(selected.wait(for: \.isHittable, toEqual: true, timeout: 5))

        let strength = "40 unități fictive"
        let form = "Capsulă demonstrativă"
        for (dimension, value) in [("strength", strength), ("form", form)] {
            selectCatalogueFilter(app, dimension: dimension, value: value, pickerQuery: value)
            assertCatalogueFilterSelected(app, dimension: dimension, value: value)
        }
        let filtersToggle = app.buttons["catalogue-filters-toggle"]
        // Navigation only: the header scrolls above the list while later chips are chosen.
        for _ in 0..<6 where !filtersToggle.isHittable {
            scrollTowardCatalogueElement(filtersToggle, app: app)
        }
        XCTAssertTrue(filtersToggle.waitForExistence(timeout: 5))
        XCTAssertEqual(filtersToggle.value as? String, "2 filtre active")
        for identifier in ["clear-catalogue-filters", "catalogue-filter-clear-strength", "catalogue-filter-clear-form"] {
            let control = app.buttons[identifier]
            for _ in 0..<6 where !control.exists {
                scrollTowardCatalogueElement(control, app: app, revealLaterWhenAbsent: true)
            }
        }
        XCTAssertTrue(app.buttons["clear-catalogue-filters"].exists)
        XCTAssertTrue(app.buttons["catalogue-filter-clear-strength"].exists)
        XCTAssertTrue(app.buttons["catalogue-filter-clear-form"].exists)
        assertSingleVisibleNonclinicalWarning(app)
        // Closing keeps the selections; reopening shows the same exact values.
        for _ in 0..<6 where !filtersToggle.isHittable {
            scrollTowardCatalogueElement(filtersToggle, app: app)
        }
        XCTAssertTrue(filtersToggle.wait(for: \.isHittable, toEqual: true, timeout: 5))
        filtersToggle.tap()
        XCTAssertTrue(app.buttons["catalogue-filter-open-strength"].waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.buttons["clear-catalogue-filters"].exists)
        XCTAssertEqual(filtersToggle.value as? String, "2 filtre active")
        filtersToggle.tap()
        assertCatalogueFilterSelected(app, dimension: "strength", value: strength)
        assertCatalogueFilterSelected(app, dimension: "form", value: form)

        func assertFilteredSelection(checkCount: Bool, rowShouldAlreadyBeVisible: Bool = false) {
            let catalog = app.tabBars.buttons["Catalog"]
            XCTAssertTrue(catalog.wait(for: \.isSelected, toEqual: true, timeout: 5))
            XCTAssertTrue(search.waitForExistence(timeout: 5))
            XCTAssertEqual(search.value as? String, "sirex")

            func scrollTowardResults() {
                scrollCatalogueResultsWithinContent(app: app)
            }

            func assertSelectedRow() {
                XCTAssertFalse(sibling.exists)
                for field in ["Șirex 40", strength, form, "FICT-CIM-003"] {
                    XCTAssertTrue(selected.label.contains(field), selected.label)
                }
            }

            if rowShouldAlreadyBeVisible {
                XCTAssertTrue(selected.wait(for: \.isHittable, toEqual: true, timeout: 5))
                assertSelectedRow()
                let strengthChip = app.buttons["catalogue-filter-open-strength"]
                for _ in 0..<6 where !strengthChip.exists {
                    scrollCatalogueResultsWithinContent(app: app, up: false)
                }
                assertCatalogueFilterSelected(app, dimension: "strength", value: strength)
                assertCatalogueFilterSelected(app, dimension: "form", value: form)
                return
            }

            assertCatalogueFilterSelected(app, dimension: "strength", value: strength)
            assertCatalogueFilterSelected(app, dimension: "form", value: form)
            if checkCount {
                let count = app.staticTexts["Rezultate (1)"]
                for _ in 0..<6 where !count.exists { scrollTowardResults() }
                XCTAssertTrue(count.waitForExistence(timeout: 5))
            }
            for _ in 0..<4 where !selected.exists || !selected.isHittable { scrollTowardResults() }
            XCTAssertTrue(selected.wait(for: \.isHittable, toEqual: true, timeout: 5))
            assertSelectedRow()
        }

        assertFilteredSelection(checkCount: true)
        tapVisibleArea(of: selected, app: app)
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Șirex 40")
        let identity = app.staticTexts["anmdmr-reference-product-identity"]
        for _ in 0..<8 where !identity.exists { app.swipeUp() }
        XCTAssertTrue(identity.waitForExistence(timeout: 5))
        XCTAssertEqual(identity.label, "Produs selectat: Șirex 40 · \(strength) · \(form) · CIM FICT-CIM-003")

        let toggle = app.buttons["toggle-medication-favorite"]
        XCTAssertTrue(toggle.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertEqual(toggle.label, "Adaugă la Favorite")
        toggle.tap()
        XCTAssertTrue(toggle.wait(for: \.label, toEqual: "Elimină din Favorite", timeout: 5))
        XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
        back.tap()
        assertFilteredSelection(checkCount: false, rowShouldAlreadyBeVisible: true)

        // The demo closes on relaunch. The exact saved ID must survive independently.
        app.terminate()
        app.launch()
        let favorites = app.tabBars.buttons["Favorite"]
        XCTAssertTrue(favorites.wait(for: \.isHittable, toEqual: true, timeout: 10))
        favorites.tap()
        let saved = app.descendants(matching: .any)["favorite-demo-sirex-40"].firstMatch
        XCTAssertTrue(saved.waitForExistence(timeout: 5))
        XCTAssertTrue(saved.label.contains("Șirex 40"), saved.label)
        XCTAssertFalse(app.descendants(matching: .any)["favorite-demo-sirex-20"].firstMatch.exists)
    }

    @MainActor
    func testIdenticalCatalogueRowsOpenAndSaveDistinctProducts() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_TWIN_CATALOGUE"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        let openDemo = app.buttons["open-demo-catalogue"]
        XCTAssertTrue(openDemo.waitForExistence(timeout: 5))
        openDemo.tap()
        let confirmDemo = app.buttons["Deschide datele fictive"]
        XCTAssertTrue(confirmDemo.waitForExistence(timeout: 5))
        confirmDemo.tap()
        app.tabBars.buttons["Catalog"].tap()

        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5),
                      "Search must be usable on the ready Catalog screen without a swipe.")
        search.tap()
        search.typeText("dublivol")
        let toggle = app.buttons["toggle-medication-favorite"]
        for suffix in ["A", "B"] {
            let row = app.buttons["catalogue-product-test-twin-" + suffix]
            XCTAssertTrue(row.waitForExistence(timeout: 5))
            XCTAssertTrue(row.label.contains("FICT-" + suffix), row.label)
            row.tap()
            let detail = app.staticTexts["medication-detail-name"]
            XCTAssertTrue(detail.waitForExistence(timeout: 5))
            XCTAssertEqual(detail.label, "Dublivol")
            let manufacturer = app.staticTexts.containing(
                NSPredicate(format: "label CONTAINS %@", "Producător fictiv " + suffix)
            ).firstMatch
            for _ in 0..<3 where !manufacturer.exists { app.swipeUp() }
            XCTAssertTrue(manufacturer.exists, "The selected row must open its own product.")
            if suffix == "A" {
                let document = app.descendants(matching: .any)["regulatory-document-test-document-A"].firstMatch
                for _ in 0..<5 where !document.exists { app.swipeUp() }
                XCTAssertTrue(document.exists)
                XCTAssertTrue(document.label.contains("Prospect fictiv"), document.label)
                XCTAssertTrue(document.label.contains("Deschiderea linkului nu este activată"), document.label)
                XCTAssertFalse(app.links["regulatory-document-test-document-A"].exists)

                let composition = app.descendants(matching: .any)["composition-test-composition-A"].firstMatch
                for _ in 0..<4 where !composition.isHittable { app.swipeUp() }
                XCTAssertTrue(composition.exists)
                XCTAssertTrue(composition.label.contains("1,000 mg"), composition.label)
                XCTAssertTrue(composition.label.contains("Asociere neconfirmată"), composition.label)
                XCTAssertFalse(composition.label.contains("DCI candidat nesigur"), composition.label)
            } else {
                let rcp = app.descendants(matching: .any)["official-document-rcp"].firstMatch
                let pil = app.descendants(matching: .any)["official-document-pil"].firstMatch
                for _ in 0..<5 where !pil.exists { app.swipeUp() }
                XCTAssertTrue(rcp.exists)
                XCTAssertTrue(rcp.label.contains("nu oferă"), rcp.label)
                XCTAssertTrue(pil.exists)
                XCTAssertTrue(pil.label.contains("nu oferă"), pil.label)
                XCTAssertTrue(app.descendants(matching: .any)["generic-anmdmr-reference"].firstMatch.exists)
                let unavailableCIM = app.staticTexts["copy-medication-cim-unavailable"]
                for _ in 0..<4 where !unavailableCIM.exists { app.swipeUp() }
                XCTAssertTrue(unavailableCIM.exists)
                XCTAssertFalse(app.buttons["copy-medication-cim"].exists)
            }
            XCTAssertTrue(toggle.waitForExistence(timeout: 5))
            XCTAssertEqual(toggle.label, "Adaugă la Favorite")
            toggle.tap()
            XCTAssertEqual(toggle.label, "Elimină din Favorite")
            let back = app.navigationBars.buttons.matching(
                NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
            ).firstMatch
            XCTAssertTrue(back.exists)
            back.tap()
        }

        let favorites = app.tabBars.buttons["Favorite"]
        XCTAssertEqual(search.value as? String, "dublivol")
        XCTAssertTrue(favorites.wait(for: \.isHittable, toEqual: true, timeout: 10),
                      "Favorites must be reachable after opening both search results.")
        favorites.tap()
        var removalLabels: [String: String] = [:]
        for suffix in ["A", "B"] {
            let row = app.descendants(matching: .any)["favorite-test-twin-" + suffix].firstMatch
            XCTAssertTrue(row.waitForExistence(timeout: 5))
            XCTAssertTrue(row.label.contains("FICT-" + suffix), row.label)
            let remove = app.buttons["remove-favorite-test-twin-" + suffix]
            XCTAssertTrue(remove.waitForExistence(timeout: 5))
            for expected in ["Dublivol", "10 unități fictive", "Comprimat demonstrativ", "FICT-" + suffix] {
                XCTAssertTrue(remove.label.contains(expected), remove.label)
            }
            removalLabels[suffix] = remove.label
        }
        XCTAssertNotEqual(removalLabels["A"], removalLabels["B"])
        XCTAssertFalse(removalLabels["A"]?.contains("FICT-B") ?? true, removalLabels["A"] ?? "")
        XCTAssertFalse(removalLabels["B"]?.contains("FICT-A") ?? true, removalLabels["B"] ?? "")
    }

    @MainActor
    func testFavoriteRemovalLabelsDistinguishIdenticalPresentationsByOriginalDCI() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_TWIN_CATALOGUE"] = "1"
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        openDemoCatalogue(app)
        app.tabBars.buttons["Catalog"].tap()
        let search = app.textFields["catalogue-search"]
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
        search.tap()
        search.typeText("colizivol")
        let toggle = app.buttons["toggle-medication-favorite"]
        for suffix in ["A", "B"] {
            let row = app.buttons["catalogue-product-test-dci-twin-" + suffix]
            XCTAssertTrue(row.waitForExistence(timeout: 5))
            row.tap()
            XCTAssertTrue(app.staticTexts["medication-detail-name"].waitForExistence(timeout: 5))
            XCTAssertTrue(toggle.waitForExistence(timeout: 5))
            toggle.tap()
            let back = app.navigationBars.buttons.matching(
                NSPredicate(format: "identifier != %@", "toggle-medication-favorite")
            ).firstMatch
            XCTAssertTrue(back.exists)
            back.tap()
        }

        app.tabBars.buttons["Favorite"].tap()
        var removalLabels: [String: String] = [:]
        for suffix in ["A", "B"] {
            let remove = app.buttons["remove-favorite-test-dci-twin-" + suffix]
            XCTAssertTrue(remove.waitForExistence(timeout: 5))
            removalLabels[suffix] = remove.label
        }
        XCTAssertNotEqual(removalLabels["A"], removalLabels["B"])
        for (suffix, ingredient) in ["A": "Alfabolina", "B": "Betabolina"] {
            let label = removalLabels[suffix] ?? ""
            for expected in ["Colizivol", ingredient, "5 unități fictive", "Comprimat demonstrativ", "FICT-DCI"] {
                XCTAssertTrue(label.contains(expected), label)
            }
        }
        XCTAssertFalse(removalLabels["A"]?.contains("Betabolina") ?? true, removalLabels["A"] ?? "")
        XCTAssertFalse(removalLabels["B"]?.contains("Alfabolina") ?? true, removalLabels["B"] ?? "")
    }

    @MainActor
    func testFavoritesBackupNeedsConfirmationAndPersistsOnlyApprovedEntries() throws {
        continueAfterFailure = false
        let date = "2026-01-02T12:00:00.000Z"
        let productID = "mp\u{1f}fictional\u{1f}backup-favorite"
        let recoveryProductID = "mp\u{1f}fictional\u{1f}cache-recovery"
        let row: [String: Any] = [
            "productId": productID, "createdAt": date,
            "lastKnownDisplayName": "Do not import this display name",
            "lastKnownDatasetVersionId": NSNull(), "status": "available"
        ]
        var recoveryRow = row
        recoveryRow["productId"] = recoveryProductID
        let data = try JSONSerialization.data(withJSONObject: [
            "format": "intermed-preferences", "version": 1, "exportedAt": date,
            "favorites": [row, row, recoveryRow], "recentSearches": [["query": "Do not import this search"]]
        ])
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_BACKUP"] = data.base64EncodedString()
        app.launchEnvironment["INTERMED_TEST_CATALOGUE_RECOVERY"] = "online"
        app.launch()

        let settings = app.tabBars.buttons["Stare și setări"]
        let favorites = app.tabBars.buttons["Favorite"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        let open = app.buttons["import-favorites-backup"]
        let cancel = app.buttons["cancel-favorites-restore"]
        let confirm = app.buttons["confirm-favorites-restore"]
        let empty = app.staticTexts["Niciun favorit"]
        let restored = app.descendants(matching: .any)["favorite-" + productID].firstMatch
        let restoredRecovery = app.descendants(matching: .any)["favorite-" + recoveryProductID].firstMatch
        let catalogueSearch = app.textFields["catalogue-search"]
        XCTAssertTrue(catalogueSearch.wait(for: \.isHittable, toEqual: true, timeout: 10))
        for shouldConfirm in [false, true] {
            settings.tap()
            for _ in 0..<4 where !open.isHittable { app.swipeUp() }
            XCTAssertTrue(open.isHittable)
            open.tap()
            XCTAssertTrue(confirm.waitForExistence(timeout: 5))
            XCTAssertTrue(confirm.isEnabled)
            let filename = app.staticTexts["favorites-restore-filename"]
            let exported = app.staticTexts["favorites-restore-exported-date"]
            XCTAssertTrue(filename.exists)
            XCTAssertTrue(filename.label.contains("intermed-test-backup.json"), filename.label)
            XCTAssertTrue(exported.exists)
            XCTAssertTrue(exported.label.contains("2026"), exported.label)
            if shouldConfirm {
                confirm.tap()
            } else {
                XCTAssertTrue(cancel.exists)
                cancel.tap()
            }
            // The tab bar can be present in the accessibility tree while the
            // restore sheet still blocks touch during its dismissal animation.
            XCTAssertTrue(confirm.waitForNonExistence(timeout: 10),
                          "The restore sheet should dismiss after Confirm or Cancel.")
            if shouldConfirm {
                let result = app.descendants(matching: .any)["favorites-restore-result"].firstMatch
                for _ in 0..<3 where !result.isHittable { app.swipeUp() }
                XCTAssertTrue(result.exists)
                XCTAssertTrue(result.label.contains("Favorite adăugate: 2"), result.label)
            }
            XCTAssertTrue(favorites.wait(for: \.isHittable, toEqual: true, timeout: 10),
                          "Favorites must be tappable after dismissing the restore sheet.")
            favorites.tap()
            if shouldConfirm {
                XCTAssertTrue(restored.waitForExistence(timeout: 5))
                XCTAssertTrue(restored.label.contains("Medicament din backup"), restored.label)
                XCTAssertFalse(restored.label.contains("Do not import this display name"))
                let removeBackup = app.buttons["remove-favorite-" + productID]
                XCTAssertTrue(removeBackup.waitForExistence(timeout: 5))
                XCTAssertTrue(removeBackup.label.contains("Elimină medicamentul din backup"), removeBackup.label)
                XCTAssertTrue(removeBackup.label.contains("backup-favorite"), removeBackup.label)
                XCTAssertFalse(removeBackup.label.contains("Do not import this display name"), removeBackup.label)

                XCTAssertTrue(restoredRecovery.waitForExistence(timeout: 5))
                XCTAssertTrue(restoredRecovery.label.contains("Fictivol Recovery"), restoredRecovery.label)
                XCTAssertFalse(restoredRecovery.label.contains("Medicament din backup"), restoredRecovery.label)
                let removeRecovery = app.buttons["remove-favorite-" + recoveryProductID]
                XCTAssertTrue(removeRecovery.waitForExistence(timeout: 5))
                for expected in ["Fictivol Recovery", "10 mg/5 ml", "Sirop fictiv de recuperare"] {
                    XCTAssertTrue(removeRecovery.label.contains(expected), removeRecovery.label)
                }
                XCTAssertFalse(removeRecovery.label.contains("medicamentul din backup"), removeRecovery.label)
            } else {
                XCTAssertTrue(empty.waitForExistence(timeout: 5))
                XCTAssertFalse(restored.exists)
            }
        }

        app.terminate()
        app.launch()
        favorites.tap()
        XCTAssertTrue(restored.waitForExistence(timeout: 5))
        settings.tap()
        for _ in 0..<4 where !open.isHittable { app.swipeUp() }
        XCTAssertTrue(open.isHittable)
        open.tap()
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        XCTAssertFalse(confirm.isEnabled, "An already saved favorite must not get added twice.")

        let emptyData = try JSONSerialization.data(withJSONObject: [
            "format": "intermed-preferences", "version": 1, "exportedAt": date,
            "favorites": [], "recentSearches": [["query": "Still not imported"]]
        ])
        app.terminate()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_BACKUP"] = emptyData.base64EncodedString()
        app.launch()
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        for _ in 0..<4 where !open.isHittable { app.swipeUp() }
        XCTAssertTrue(open.isHittable)
        open.tap()
        let noChange = app.staticTexts["favorites-restore-empty-backup"]
        for _ in 0..<3 where !noChange.isHittable { app.swipeUp() }
        XCTAssertTrue(noChange.exists)
        XCTAssertFalse(confirm.exists, "An empty backup should not open a confirmation.")
        favorites.tap()
        XCTAssertTrue(restored.waitForExistence(timeout: 5))
    }

    @MainActor
    func testDevelopmentCalculatorRejectsEmptyInputAndClearsStaleBMI() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launch()

        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        let open = app.descendants(matching: .any)["open-development-calculators"].firstMatch
        XCTAssertTrue(open.wait(for: \.isHittable, toEqual: true, timeout: 10),
                      "Debug calculator entry must be reachable on Settings without swiping.")
        open.tap()
        XCTAssertTrue(app.navigationBars["Calculatoare de test"].waitForExistence(timeout: 10))

        let submit = app.buttons["calculator-submit"]
        for _ in 0..<4 where !submit.isHittable { app.swipeUp() }
        XCTAssertTrue(submit.isHittable)
        submit.tap()
        let error = app.staticTexts["calculator-validation"]
        let value = app.staticTexts["calculator-result-value"]
        for _ in 0..<2 where !error.isHittable { app.swipeUp() }
        XCTAssertTrue(error.exists)
        XCTAssertTrue(error.label.contains("vârsta"))
        XCTAssertFalse(value.exists)

        for (field, sample) in [("age", "45"), ("weight", "70"), ("height", "175")] {
            let input = app.textFields["calculator-input-" + field]
            for _ in 0..<3 where !input.isHittable { app.swipeDown() }
            XCTAssertTrue(input.isHittable)
            input.tap()
            input.typeText(sample)
        }
        for _ in 0..<4 where !submit.isHittable { app.swipeUp() }
        XCTAssertTrue(submit.isHittable)
        submit.tap()
        for _ in 0..<4 where !value.isHittable { app.swipeUp() }
        XCTAssertTrue(value.exists)
        XCTAssertTrue(value.label.contains("22.9") || value.label.contains("22,9"))
        XCTAssertTrue(value.label.contains("kg/m²"))
        XCTAssertFalse(error.exists)

        let height = app.textFields["calculator-input-height"]
        for _ in 0..<4 where !height.isHittable { app.swipeDown() }
        XCTAssertTrue(height.isHittable)
        height.tap()
        height.typeText(XCUIKeyboardKey.delete.rawValue)
        for _ in 0..<3 { app.swipeUp() }
        XCTAssertFalse(value.exists)
    }

    @MainActor
    func testDevelopmentBSAUsesMostellerFixture() {
        let app = openDevelopmentCalculator("bsa-mosteller")
        enterCalculatorFields([("age", "52"), ("weight", "70"), ("height", "175")], app: app)
        assertCalculatorResult(["1.84 m²", "1,84 m²"], app: app)
    }

    @MainActor
    func testDevelopmentEGFRUsesSelectedCoefficientAndIndexedUnit() {
        let app = openDevelopmentCalculator("egfr-ckd-epi-2021-cr")
        chooseCalculatorOption("calculator-coefficient-picker", option: "calculator-coefficient-female", app: app)
        for _ in 0..<4 { app.swipeDown() }
        enterCalculatorFields([("age", "52"), ("creatinine", "1.2")], app: app)
        assertCalculatorResult(["54 mL/min/1.73 m²"], app: app)
    }

    @MainActor
    func testDevelopmentClearanceUsesExplicitWeightConventionAndUnindexedUnit() {
        let app = openDevelopmentCalculator("crcl-cockcroft-gault")
        chooseCalculatorOption("calculator-coefficient-picker", option: "calculator-coefficient-male", app: app)
        chooseCalculatorOption("calculator-weight-convention-picker", option: "calculator-weight-actual", app: app)
        for _ in 0..<4 { app.swipeDown() }
        enterCalculatorFields([("age", "52"), ("weight", "70"), ("creatinine", "1.2")], app: app)
        assertCalculatorResult(["71 mL/min"], app: app)
    }

    @MainActor
    private func openDevelopmentCalculator(_ formula: String) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launch()
        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        let open = app.descendants(matching: .any)["open-development-calculators"].firstMatch
        XCTAssertTrue(open.wait(for: \.isHittable, toEqual: true, timeout: 10),
                      "Debug calculator entry must be reachable on Settings without swiping.")
        open.tap()
        XCTAssertTrue(app.navigationBars["Calculatoare de test"].waitForExistence(timeout: 10))
        chooseCalculatorOption("calculator-formula-picker", option: "calculator-formula-" + formula, app: app)
        return app
    }

    @MainActor
    private func chooseCalculatorOption(_ picker: String, option: String, app: XCUIApplication) {
        let form = app.navigationBars["Calculatoare de test"]
        XCTAssertTrue(form.waitForExistence(timeout: 10), "Return to the calculator form before opening " + picker)
        let element = app.buttons[picker]
        for _ in 0..<4 where !element.isHittable { app.swipeUp() }
        XCTAssertTrue(element.wait(for: \.isHittable, toEqual: true, timeout: 10),
                      "Calculator picker not tappable: " + picker)
        element.tap()
        let choice = app.buttons.matching(NSPredicate(format: "identifier == %@", option)).firstMatch
        XCTAssertTrue(choice.wait(for: \.isHittable, toEqual: true, timeout: 10),
                      "Calculator option not tappable: " + option)
        choice.tap()
        // The covered form can reappear in the accessibility tree before the
        // picker destination has popped. Wait for navigation before interacting again.
        XCTAssertTrue(choice.waitForNonExistence(timeout: 10),
                      "Calculator options did not dismiss after selecting " + option)
        XCTAssertTrue(form.waitForExistence(timeout: 10),
                      "Calculator form not restored after selecting " + option)
    }

    @MainActor
    private func enterCalculatorFields(_ values: [(String, String)], app: XCUIApplication) {
        for (field, sample) in values {
            let input = app.textFields["calculator-input-" + field]
            for _ in 0..<4 where !input.isHittable { app.swipeUp() }
            XCTAssertTrue(input.wait(for: \.isHittable, toEqual: true, timeout: 10),
                          "Missing calculator input: " + field)
            input.tap()
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5),
                          "Calculator keyboard did not open: " + field)
            input.typeText(sample)
            XCTAssertEqual(input.value as? String, sample)
        }
    }

    @MainActor
    private func assertCalculatorResult(_ expected: [String], app: XCUIApplication) {
        let submit = app.buttons["calculator-submit"]
        for _ in 0..<4 where !submit.isHittable { app.swipeUp() }
        XCTAssertTrue(submit.isHittable)
        submit.tap()
        let value = app.staticTexts["calculator-result-value"]
        for _ in 0..<4 where !value.isHittable { app.swipeUp() }
        XCTAssertTrue(value.exists)
        XCTAssertTrue(expected.contains(value.label), "Unexpected calculator result: " + value.label)
        XCTAssertFalse(app.staticTexts["calculator-validation"].exists)
    }

    @MainActor
    func testInteractionPreviewRequiresOptInAndDisplaysFictionalRecord() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["INTERMED_TEST_PREFERENCES_ID"] = UUID().uuidString
        app.launchEnvironment["INTERMED_TEST_ENABLE_FIXTURES"] = "1"
        app.launch()

        let settings = app.tabBars.buttons["Stare și setări"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        let open = app.descendants(matching: .any)["open-interaction-preview"].firstMatch
        for _ in 0..<3 where !open.isHittable { app.swipeUp() }
        XCTAssertTrue(open.isHittable)
        open.tap()

        let optIn = app.buttons["interaction-preview-opt-in"]
        XCTAssertTrue(optIn.waitForExistence(timeout: 5))
        let first = app.buttons["interaction-product-Fictivol"]
        XCTAssertFalse(first.exists)
        optIn.tap()
        XCTAssertTrue(first.waitForExistence(timeout: 5))
        first.tap()
        assertInteractionSelection(first, selected: true)
        let second = app.buttons["interaction-product-Placebex"]
        XCTAssertTrue(second.exists)
        second.tap()
        assertInteractionSelection(second, selected: true)
        let comparison = app.buttons["interaction-preview-comparison"]
        for _ in 0..<4 where !comparison.isHittable { app.swipeUp() }
        XCTAssertTrue(comparison.isHittable)
        comparison.tap()
        assertInteractionSelection(comparison, selected: true)
        let check = app.buttons["check-fictional-interactions"]
        for _ in 0..<3 where !check.isHittable { app.swipeUp() }
        XCTAssertTrue(check.isHittable)
        check.tap()
        let report = app.descendants(matching: .any)["synthetic-interaction-reported"].firstMatch
        for _ in 0..<6 where !report.exists { app.swipeUp() }
        XCTAssertTrue(report.exists)
        let discrepancy = app.descendants(matching: .any)["synthetic-interaction-comparison"].firstMatch
        for _ in 0..<2 where !discrepancy.exists { app.swipeUp() }
        XCTAssertTrue(discrepancy.exists)

        let differingMode = app.buttons["interaction-scenario-differing-bands"]
        revealInteractionControlAbove(differingMode, app: app)
        differingMode.tap()
        assertInteractionSelection(differingMode, selected: true)
        for _ in 0..<3 where !check.isHittable { app.swipeUp() }
        XCTAssertTrue(check.isHittable)
        check.tap()
        let differingBands = app.descendants(matching: .any)["synthetic-interaction-differing-bands"].firstMatch
        for _ in 0..<6 where !differingBands.exists { app.swipeUp() }
        XCTAssertTrue(differingBands.exists)
        XCTAssertFalse(discrepancy.exists)

        let replace = app.buttons["replace-fictional-Placebex-with-Mapare neconfirmată (exemplu fictiv)"]
        revealInteractionControlAbove(replace, app: app)
        replace.tap()
        let replacementSelected = app.buttons["interaction-product-Mapare neconfirmată (exemplu fictiv)"]
        for _ in 0..<4 where !replacementSelected.isHittable { app.swipeDown() }
        XCTAssertTrue(replacementSelected.isHittable)
        assertInteractionSelection(replacementSelected, selected: true)
        for _ in 0..<4 where !second.isHittable { app.swipeDown() }
        XCTAssertTrue(second.isHittable)
        assertInteractionSelection(second, selected: false)
        // The previous two-source evidence must disappear before any re-check.
        XCTAssertFalse(differingBands.exists)
        for _ in 0..<4 where !check.isHittable { app.swipeUp() }
        XCTAssertTrue(check.isHittable)
        check.tap()
        let noDistinctPair = app.staticTexts["Nu există nicio pereche distinctă de substanțe care să poată fi evaluată."]
        for _ in 0..<6 where !noDistinctPair.exists { app.swipeUp() }
        XCTAssertTrue(noDistinctPair.exists)
        XCTAssertFalse(report.exists)

        let clear = app.buttons["interaction-clear-selection"]
        // Selection is below the result, so reveal the lazy Form row by
        // scrolling toward the bottom before making its whole target visible.
        for _ in 0..<4 where !clear.exists { app.swipeUp() }
        XCTAssertTrue(clear.exists)
        revealInteractionControlAbove(clear, app: app)
        clear.tap()
        XCTAssertFalse(clear.exists)
        XCTAssertFalse(noDistinctPair.exists)
        for _ in 0..<4 where !check.exists { app.swipeDown() }
        XCTAssertTrue(check.exists)
        XCTAssertFalse(check.isEnabled)

        let search = app.textFields["interaction-product-search"]
        revealInteractionControlAbove(search, app: app)
        search.tap()
        search.typeText("Placebex")
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        XCTAssertFalse(first.exists)
        second.tap()
        assertInteractionSelection(second, selected: true)

    }
    @MainActor
    private func revealInteractionControlAbove(_ control: XCUIElement, app: XCUIApplication,
                                               file: StaticString = #filePath, line: UInt = #line) {
        let view = app.frame
        let minY = view.minY + view.height * 0.18
        let maxY = view.minY + view.height * 0.81
        func correctlyInView() -> Bool {
            guard control.exists else { return false }
            let frame = control.frame
            return frame.minY >= minY && frame.maxY <= maxY && control.isHittable
        }
        // XCUI can report a partially clipped Form row hittable through the
        // navigation overlay. Reveal the entire row before tapping its center.
        let upper = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.37))
        let lower = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.61))
        for _ in 0..<8 {
            if correctlyInView() { return }
            if control.exists && control.frame.midY.isFinite && control.frame.maxY > maxY {
                lower.press(forDuration: 0.08, thenDragTo: upper)
            } else {
                upper.press(forDuration: 0.08, thenDragTo: lower)
            }
        }
        XCTAssertTrue(correctlyInView(), "Control not fully in the scroll viewport: \(control.identifier), \(control.frame)",
                      file: file, line: line)
    }

    @MainActor
    private func assertInteractionSelection(_ element: XCUIElement, selected: Bool,
                                            file: StaticString = #filePath, line: UInt = #line) {
        let expected = selected ? "Selectat" : "Neselectat"
        let state = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", expected), object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [state], timeout: 5), .completed,
                       "Expected selection \(expected) on \(element.identifier), got \(String(describing: element.value))",
                       file: file, line: line)
    }

}
