import XCTest
@testable import InterMEDCore

final class CatalogueSignInTests: XCTestCase {
    private let first = "First@example.invalid"
    private let second = "second@example.invalid"

    func testPartialPublicAddressCannotReserveDelivery() throws {
        var form = CatalogueSignIn()
        form.email = "first@ex"
        XCTAssertFalse(form.canBegin(.send))
        XCTAssertNil(form.begin(.send))
        XCTAssertNil(form.action)
        XCTAssertNil(form.sentAddress)
        form.email += "ample.invalid"
        XCTAssertTrue(form.canBegin(.send))
        let request = try XCTUnwrap(form.begin(.send))
        XCTAssertEqual(request.address, "first@example.invalid")
        XCTAssertNil(form.begin(.send))
    }

    func testAddressReadinessPreservesCompleteCandidates() {
        for candidate in [first, "First+Tag@Sub.Example.INVALID", "ana@clinică.рф", "a@例子.测试",
                          "\"first@work\"@example.invalid", "\"a\\\"@work\"@example.invalid"] {
            XCTAssertEqual(CatalogueSignIn.address(" \n\(candidate)\t"), candidate)
        }
        let limit = "a@" + String(repeating: "é", count: 124) + ".org"
        XCTAssertEqual(limit.utf8.count, 254)
        XCTAssertEqual(CatalogueSignIn.address(limit), limit)
        XCTAssertNil(CatalogueSignIn.address("x" + limit))
    }

    func testRejectsIncompletePublicAddresses() {
        for bad in ["", "@", "missing", "@example.invalid", "a@", "first@ex", "a@.org", "a@ex.",
                    "a@ex.c", "a@ex..org", "a@-ex.org", "a@ex-.org", "a@sub.-ex.org", "a@ex.org-",
                    "a@@ex.org", "a@b@ex.org", "\"a@b@ex.org", "a b@ex.org", "a\n@ex.org", "a\u{0}@ex.org"] {
            XCTAssertNil(CatalogueSignIn.address(bad))
        }
    }

    func testOnlySixASCIIDigits() {
        XCTAssertTrue(CatalogueSignIn.validCode("012345"))
        for bad in ["12345", "1234567", "12a456", "12345 ", "😃12", "ééé", "１２３４５６", "١٢٣٤٥٦"] {
            XCTAssertFalse(CatalogueSignIn.validCode(bad))
        }
    }

    // Hold each completion to model a delayed response. Both tabs write to this same state.
    func testDelayedRequestsLockBothEntryPointsAndIgnoreStaleCompletions() throws {
        var form = CatalogueSignIn()
        form.email = "missing"
        XCTAssertNil(form.begin(.send))
        form.email = " \(first) "
        let send = try XCTUnwrap(form.begin(.send))
        XCTAssertEqual(send.address, first)
        XCTAssertEqual(form.action, .send)
        form.email = second
        XCTAssertEqual(form.email, " \(first) ")
        XCTAssertNil(form.begin(.send))
        XCTAssertNil(form.begin(.changeEmail))
        XCTAssertTrue(form.finish(send, .sent(first)))
        form.email = second
        XCTAssertEqual(form.email, first)
        form.code = "1234567"
        XCTAssertEqual(form.code, "1234567")
        XCTAssertNil(form.begin(.verify))
        form.code = "012345"
        XCTAssertNil(form.action)
        let verify = try XCTUnwrap(form.begin(.verify))
        XCTAssertEqual(verify.code, "012345")
        XCTAssertEqual(form.action, .verify)
        form.code = "111111"
        XCTAssertTrue(form.code.isEmpty)
        XCTAssertNil(form.begin(.verify))
        XCTAssertNil(form.begin(.resend))
        XCTAssertFalse(form.finish(send, .requestFailed))
        XCTAssertEqual(form.action, .verify)
        XCTAssertTrue(form.finish(verify, .verificationFailed(.pending)))
        XCTAssertFalse(form.needsFreshCode)
        XCTAssertEqual(form.sentAddress, first)
        XCTAssertTrue(form.code.isEmpty)
        form.code = "654321"
        let retry = try XCTUnwrap(form.begin(.verify))
        XCTAssertFalse(form.finish(verify, .verificationFailed(.absent)))
        XCTAssertTrue(form.finish(retry, .verificationFailed(.absent)))
        XCTAssertTrue(form.needsFreshCode)
        XCTAssertNil(form.sentAddress)
        XCTAssertEqual(form.email, first)
        XCTAssertNil(form.begin(.resend))
        XCTAssertNil(form.begin(.verify))
        XCTAssertNil(form.action)
        let fresh = try XCTUnwrap(form.begin(.send))
        XCTAssertFalse(form.needsFreshCode)
        XCTAssertEqual(fresh.address, first)
        XCTAssertTrue(form.finish(fresh, .sent(first)))
        XCTAssertTrue(form.code.isEmpty)
        XCTAssertNil(form.begin(.verify))
    }

    func testResendReplacesTheChallengeEvenAtTheSameAddress() throws {
        var form = CatalogueSignIn()
        form.email = first
        let send = try XCTUnwrap(form.begin(.send))
        XCTAssertTrue(form.finish(send, .sent(first)))
        form.code = "012345"
        let resend = try XCTUnwrap(form.begin(.resend))
        XCTAssertTrue(resend.code.isEmpty)
        XCTAssertNil(form.begin(.resend))
        form.code = "123456"
        XCTAssertTrue(form.finish(resend, .sent(first)))
        XCTAssertTrue(form.code.isEmpty)
        XCTAssertNil(form.begin(.verify))
        XCTAssertFalse(form.finish(send, .requestFailed))
        XCTAssertEqual(form.sentAddress, first)
    }

    func testFailedResendRequiresExplicitFreshRequestAndCorrectionRestoresSnapshot() throws {
        var form = CatalogueSignIn()
        form.email = first
        let send = try XCTUnwrap(form.begin(.send))
        XCTAssertTrue(form.finish(send, .sent(first)))
        form.code = "123456"
        let resend = try XCTUnwrap(form.begin(.resend))
        XCTAssertEqual(form.action, .resend)
        XCTAssertEqual(resend.address, first)
        XCTAssertTrue(form.code.isEmpty)
        XCTAssertTrue(form.finish(resend, .requestFailed))
        XCTAssertNil(form.sentAddress)
        XCTAssertEqual(form.email, first)
        let fresh = try XCTUnwrap(form.begin(.send))
        XCTAssertFalse(form.finish(resend, .sent(first)))
        XCTAssertTrue(form.finish(fresh, .sent(first)))
        XCTAssertNil(form.begin(.verify))
        form.code = "012345"
        let change = try XCTUnwrap(form.begin(.changeEmail))
        XCTAssertEqual(form.action, .changeEmail)
        XCTAssertNil(form.begin(.resend))
        XCTAssertTrue(form.finish(change, .changed))
        XCTAssertEqual(form.email, first)
        XCTAssertTrue(form.code.isEmpty)
        form.email = second
        XCTAssertEqual(form.begin(.send)?.address, second)
    }
}
