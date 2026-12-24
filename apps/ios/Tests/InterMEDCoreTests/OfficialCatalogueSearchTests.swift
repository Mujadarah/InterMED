import Foundation
import XCTest
@testable import InterMEDCore

final class OfficialCatalogueSearchTests: XCTestCase {
    func testRejectsMissingEmptyAndUnsafeCIMNavigationShapes() {
        let rejected: [String?] = [
            nil,
            "",
            "W12345678 ",
            " W12345678",
            "W1234 5678",
            "W1234567\n8",
            "W1234567\u{0007}8",
            "W1234567",
            "w12345678",
            "W1234567a",
            "W1234Ă5678",
            "-W12345678",
            "W12345678-",
            "W1234--678"
        ]
        for value in rejected {
            XCTAssertNil(OfficialCatalogueSearch.anmdmrCIMSearchURL(cim: value), value ?? "nil")
        }

        for punctuation in ["+", "%", "&", "=", "?", "#", "/", "*", "_", ".", ":", ";", "@", ","] {
            let value = "W1234" + punctuation + "678"
            XCTAssertNil(OfficialCatalogueSearch.anmdmrCIMSearchURL(cim: value), value)
        }
    }

    func testBuildsOnlyExactSingleParameterHTTPSURLsForSupportedShapes() throws {
        let base = "https://nomenclator.anm.ro/medicamente"
        for cim in ["W12345678", "W98765432", "FICT-CIM-003"] {
            let url = try XCTUnwrap(OfficialCatalogueSearch.anmdmrCIMSearchURL(cim: cim), cim)
            XCTAssertEqual(url.absoluteString, base + "?cim=" + cim)
            XCTAssertEqual(Array(url.absoluteString.utf8), Array((base + "?cim=" + cim).utf8))
            let components = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false), cim)
            XCTAssertEqual(components.scheme, "https")
            XCTAssertEqual(components.host, "nomenclator.anm.ro")
            XCTAssertEqual(components.path, "/medicamente")
            XCTAssertNil(components.user)
            XCTAssertNil(components.password)
            let queryItems = try XCTUnwrap(components.queryItems, cim)
            XCTAssertEqual(queryItems.count, 1)
            XCTAssertEqual(queryItems[0].name, "cim")
            XCTAssertEqual(queryItems[0].value, cim)
        }
    }
}
