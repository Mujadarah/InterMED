#if canImport(CryptoKit) && canImport(Darwin)
import Foundation
import XCTest
@testable import InterMEDCore

@MainActor
final class NativeCatalogueRuntimeTests: XCTestCase {
    func testDefaultBuildCannotOpenOrDownloadAnOfficialCatalogue() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let runtime = NativeCatalogueRuntime(directory: directory)
        let authorized = await runtime.hasCurrentGrant
        XCTAssertFalse(authorized)
        let local = try await runtime.current()
        XCTAssertNil(local)
        do {
            _ = try await runtime.update()
            XCTFail("No official download can start without an independent grant")
        } catch let error as NativeCatalogueRuntime.Failure {
            XCTAssertEqual(error, .noGrant)
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.path))
    }

    func testMissingPayloadPublicationShowsValidatedManifestGenerationDateOnly() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let raw = "2025-12-31T23:00:00.121+00:00"
        let (manifest, data) = try identityFixture(publication: raw, payloadPublishedAt: ["status": "missing"])
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let grant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                              rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                              validUntil: instant.addingTimeInterval(100))
        let first = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                          loader: FirstDownload(candidate: .init(manifest: manifest, payload: data)),
                                          clock: { instant })
        let offline = NativeCatalogueRuntime(directory: directory, grants: [grant], loader: NoDownloadExpected(),
                                            clock: { instant })
        for approved in [try await first.openOrDownload(), try await offline.openOrDownload()] {
            XCTAssertEqual(approved?.publication.publishedAt, .missing)
            XCTAssertEqual(approved?.publication.upstreamPublishedAt, .missing)
            XCTAssertEqual(approved?.generationPublishedAt, .present(raw))
            XCTAssertEqual(approved?.manifest.upstreamPublicationDate, "manifest only")
        }
    }

    func testFirstLaunchDownloadsApprovedCatalogueAndColdReopenUsesOnlyCache() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (manifest, data) = try identityFixture(publication: "2025-12-31T23:00:00.121+00:00")
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let grant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                              rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                              validUntil: instant.addingTimeInterval(100))
        let first = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                          loader: FirstDownload(candidate: .init(manifest: manifest, payload: data)),
                                          clock: { instant })
        let initial = try await first.openOrDownload()
        XCTAssertEqual(initial?.manifest.identity, manifest.identity)
        XCTAssertNotEqual(initial?.manifest.publicationDate, initial?.publication.publishedAt.value)
        XCTAssertEqual(initial?.publication.publishedAt, .present("2026-01-01T00:00:00Z"))
        XCTAssertEqual(initial?.publication.upstreamPublishedAt, .missing)
        XCTAssertEqual(initial?.manifest.upstreamPublicationDate, "manifest only")
        XCTAssertEqual(initial?.search("FICT-CIM-0001").matches.count, 1)
        let offline = NativeCatalogueRuntime(directory: directory, grants: [grant], loader: NoDownloadExpected(),
                                            clock: { instant })
        let reopened = try await offline.openOrDownload()
        XCTAssertEqual(reopened?.manifest.identity, manifest.identity)
        XCTAssertNotEqual(reopened?.manifest.publicationDate, reopened?.publication.publishedAt.value)
        XCTAssertEqual(reopened?.publication.publishedAt, .present("2026-01-01T00:00:00Z"))
        XCTAssertEqual(reopened?.publication.upstreamPublishedAt, .missing)
        XCTAssertEqual(reopened?.manifest.upstreamPublicationDate, "manifest only")
        XCTAssertEqual(reopened?.search("FICT-CIM-0001").matches.count, 1)
        let disabled = NativeCatalogueRuntime(directory: directory, grants: [], loader: NoDownloadExpected(),
                                             clock: { instant })
        let disabledCatalogue = try await disabled.openOrDownload()
        XCTAssertNil(disabledCatalogue)
    }

    func testColdRestartKeepsValidatedCatalogueSearchableAfterNoNetworkRefresh() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (manifest, data) = try identityFixture()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let grant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                              rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                              validUntil: instant.addingTimeInterval(100))
        do {
            let first = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                               loader: FirstDownload(candidate: .init(manifest: manifest, payload: data)),
                                               clock: { instant })
            let saved = try await first.openOrDownload()
            XCTAssertEqual(saved?.manifest.identity, manifest.identity)
        }

        let cold = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                          loader: NoNetworkDownload(current: manifest), clock: { instant })
        let pointer = directory.appendingPathComponent("active-v1.json")
        let originalPointer = try Data(contentsOf: pointer)
        do {
            _ = try await cold.update()
            XCTFail("The offline refresh must report a network failure.")
        } catch let error as URLError {
            XCTAssertEqual(error.code, .notConnectedToInternet)
        }

        let reopened = try await cold.current()
        XCTAssertEqual(try Data(contentsOf: pointer), originalPointer)
        XCTAssertEqual(try Data(contentsOf: directory.appendingPathComponent("catalogue-v1-a.json")), data)
        let catalogue = try XCTUnwrap(reopened)
        XCTAssertEqual(catalogue.manifest.identity, manifest.identity)
        XCTAssertEqual(catalogue.manifest.checksum, manifest.checksum)
        XCTAssertEqual(catalogue.search("FICT-CIM-0001").matches.count, 1)
    }

    func testExplicitUpdateRepairsDamagedCacheAndPreservesFavorites() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (manifest, data) = try identityFixture()
        let grant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                              rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                              validUntil: instant.addingTimeInterval(100))
        for damage in ["corrupt slot", "missing slot"] {
            let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: root) }
            let directory = root.appendingPathComponent("InterMEDPrivateCatalogue")
            let preferencesStore = LocalPreferencesStore(directory: root.appendingPathComponent("InterMEDNative"))
            let runtime = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                                loader: FirstDownload(candidate: .init(manifest: manifest, payload: data)),
                                                clock: { instant })
            let initial = try await runtime.openOrDownload()
            let product = try XCTUnwrap(initial?.search("FICT-CIM-0001").matches.first)
            var preferences = LocalPreferences()
            preferences.setFavorite(productID: product.productID, commercialName: product.commercialName, saved: true, at: instant)
            try preferencesStore.save(preferences)
            let slot = directory.appendingPathComponent("catalogue-v1-a.json")
            switch damage {
            case "corrupt slot":
                try Data("broken".utf8).write(to: slot)
            default:
                try FileManager.default.removeItem(at: slot)
            }

            do {
                let repaired = try await runtime.update()
                XCTAssertEqual(repaired?.search("FICT-CIM-0001").matches.count, 1, damage)
                let cold = NativeCatalogueRuntime(directory: directory, grants: [grant], loader: NoDownloadExpected(),
                                                 clock: { instant })
                let reopened = try await cold.openOrDownload()
                XCTAssertEqual(reopened?.manifest.identity, manifest.identity, damage)
                XCTAssertEqual(reopened?.favoriteAvailability(product.productID), .available, damage)
            } catch {
                XCTFail("\(damage) blocked explicit update: \(error)")
            }
            XCTAssertEqual(try preferencesStore.load(), preferences, damage)
        }
    }

    func testRetryWithoutReadablePointerRejectsOlderEligibleCatalogueAndPreservesFavorites() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (older, olderBytes) = try identityFixture()
        let (newer, newerBytes) = try identityFixture(generation: 2, publication: "2026-01-01T00:00:00Z")
        let grants = [older, newer].map {
            ShellTestCatalogueApproval(generationID: $0.identity, checksum: $0.checksum,
                                       rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                       validUntil: instant.addingTimeInterval(100))
        }
        for malformed in [true, false] {
            let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: root) }
            let directory = root.appendingPathComponent("InterMEDPrivateCatalogue")
            let preferencesStore = LocalPreferencesStore(directory: root.appendingPathComponent("InterMEDNative"))
            let olderCandidate = NativeCatalogueCandidate(manifest: older, payload: olderBytes)
            let newerCandidate = NativeCatalogueCandidate(manifest: newer, payload: newerBytes)
            let first = NativeCatalogueRuntime(directory: directory, grants: grants,
                                               loader: FirstDownload(candidate: olderCandidate), clock: { instant })
            let initial = try await first.openOrDownload()
            XCTAssertEqual(initial?.manifest.identity, older.identity)
            let advance = NativeCatalogueRuntime(directory: directory, grants: grants,
                                                 loader: CandidateDownload(newerCandidate), clock: { instant })
            let latest = try await advance.update()
            XCTAssertEqual(latest?.manifest.identity, newer.identity)
            let product = try XCTUnwrap(latest?.search("FICT-CIM-0001").matches.first)
            var preferences = LocalPreferences()
            preferences.setFavorite(productID: product.productID, commercialName: product.commercialName, saved: true, at: instant)
            try preferencesStore.save(preferences)

            let pointer = directory.appendingPathComponent("active-v1.json")
            let expectedPointer = malformed ? Data("malformed pointer".utf8) : nil
            if let expectedPointer { try expectedPointer.write(to: pointer) }
            else { try FileManager.default.removeItem(at: pointer) }
            let loader = CandidateDownload(olderCandidate)
            let cold = NativeCatalogueRuntime(directory: directory, grants: grants, loader: loader, clock: { instant })
            do {
                let result = try await cold.update()
                XCTFail("Retry without a readable pointer unexpectedly installed a catalogue: \(result?.manifest.version ?? "none")")
            } catch {
                XCTAssertEqual(error as? OfflineCatalogueStore.Failure, .invalidPointer)
            }
            let calls = await loader.calls
            XCTAssertEqual(calls, 0, "Retry must not ask the loader without a high-water mark")
            if let expectedPointer { XCTAssertEqual(try Data(contentsOf: pointer), expectedPointer) }
            else { XCTAssertFalse(FileManager.default.fileExists(atPath: pointer.path)) }
            XCTAssertEqual(try Data(contentsOf: directory.appendingPathComponent("catalogue-v1-a.json")), olderBytes)
            XCTAssertEqual(try Data(contentsOf: directory.appendingPathComponent("catalogue-v1-b.json")), newerBytes)
            XCTAssertEqual(try preferencesStore.load(), preferences)
        }
    }

    func testRetryWithReadablePointerRejectsStaleAndConflictingCandidatesBeforeRestoringLatest() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (older, olderBytes) = try identityFixture()
        let (latest, latestBytes) = try identityFixture(generation: 2, publication: "2026-01-01T00:00:00Z")
        let grants = [older, latest].map {
            ShellTestCatalogueApproval(generationID: $0.identity, checksum: $0.checksum,
                                       rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                       validUntil: instant.addingTimeInterval(100))
        }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let candidate = NativeCatalogueCandidate(manifest: latest, payload: latestBytes)
        let first = NativeCatalogueRuntime(directory: directory, grants: grants,
                                           loader: FirstDownload(candidate: candidate), clock: { instant })
        _ = try await first.openOrDownload()
        let pointer = directory.appendingPathComponent("active-v1.json")
        let originalPointer = try Data(contentsOf: pointer)
        try FileManager.default.removeItem(at: directory.appendingPathComponent("catalogue-v1-a.json"))

        var changedFields = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(latest)) as? [String: Any])
        changedFields["publicationDate"] = "2026-01-01T00:01:00Z"
        let changed = try JSONDecoder().decode(NativeCatalogueManifest.self,
                                               from: JSONSerialization.data(withJSONObject: changedFields))
        for (unacceptable, expected) in [
            (NativeCatalogueCandidate(manifest: older, payload: olderBytes), OfflineCatalogueStore.Failure.staleGeneration),
            (NativeCatalogueCandidate(manifest: changed, payload: latestBytes), .conflictingGeneration)
        ] {
            let retry = NativeCatalogueRuntime(directory: directory, grants: grants,
                                               loader: FirstDownload(candidate: unacceptable), clock: { instant })
            do {
                _ = try await retry.update()
                XCTFail("Retry must not bypass the readable pointer's generation checks")
            } catch {
                XCTAssertEqual(error as? OfflineCatalogueStore.Failure, expected)
            }
            XCTAssertEqual(try Data(contentsOf: pointer), originalPointer)
        }
        let restored = try await first.update()
        XCTAssertEqual(restored?.manifest.identity, latest.identity)
        XCTAssertEqual(restored?.search("FICT-CIM-0001").matches.count, 1)
    }

    func testExplicitUpdatePropagatesCacheIOErrorWithoutDownloadingOrDiscardingCatalogue() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (manifest, data) = try identityFixture()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let grant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                              rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                              validUntil: instant.addingTimeInterval(100))
        let first = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                           loader: FirstDownload(candidate: .init(manifest: manifest, payload: data)),
                                           clock: { instant })
        _ = try await first.openOrDownload()

        let cold = NativeCatalogueRuntime(directory: directory, grants: [grant], loader: NoDownloadExpected(),
                                         clock: { instant })
        let slot = directory.appendingPathComponent("catalogue-v1-a.json")
        let pointer = directory.appendingPathComponent("active-v1.json")
        let originalPointer = try Data(contentsOf: pointer)
        let files = FileManager.default
        for unreadable in [slot, pointer] {
            try files.setAttributes([.posixPermissions: 0], ofItemAtPath: unreadable.path)
            defer { try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: unreadable.path) }
            var ioError: CocoaError.Code?
            XCTAssertThrowsError(try FileHandle(forReadingFrom: unreadable)) { ioError = ($0 as? CocoaError)?.code }
            let expected = try XCTUnwrap(ioError)
            do {
                _ = try await cold.update()
                XCTFail("Unreadable cache should block an update: \(unreadable.lastPathComponent)")
            } catch {
                XCTAssertEqual((error as? CocoaError)?.code, expected, unreadable.lastPathComponent)
            }
        }
        XCTAssertEqual(try Data(contentsOf: pointer), originalPointer)
        XCTAssertEqual(try Data(contentsOf: slot), data)
        let reopened = try await cold.current()
        XCTAssertEqual(reopened?.search("FICT-CIM-0001").matches.count, 1)
    }

    func testCancelledInFlightRefreshKeepsVerifiedCatalogueSearchableAfterColdRestart() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (previous, previousBytes) = try identityFixture()
        let (next, nextBytes) = try identityFixture(generation: 2, publication: "2026-01-01T00:00:00Z")
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let grants = [previous, next].map { manifest in
            ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                       rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                       validUntil: instant.addingTimeInterval(100))
        }

        do {
            let first = NativeCatalogueRuntime(directory: directory, grants: grants,
                                               loader: FirstDownload(candidate: .init(manifest: previous, payload: previousBytes)),
                                               clock: { instant })
            let saved = try await first.openOrDownload()
            XCTAssertEqual(saved?.manifest.identity, previous.identity)

            let started = expectation(description: "Refresh reached the suspended download")
            let loader = SuspendedDownload(current: previous, candidate: .init(manifest: next, payload: nextBytes),
                                           started: started)
            let runtime = NativeCatalogueRuntime(directory: directory, grants: grants, loader: loader, clock: { instant })
            let refresh = Task { try await runtime.update() }
            let signal = await XCTWaiter.fulfillment(of: [started], timeout: 5)
            XCTAssertEqual(signal, .completed)
            refresh.cancel()
            await loader.release()
            do {
                _ = try await refresh.value
                XCTFail("Cancelling the suspended refresh must report cancellation.")
            } catch is CancellationError {
            }
        }

        let cold = NativeCatalogueRuntime(directory: directory, grants: grants, loader: NoDownloadExpected(),
                                          clock: { instant })
        let reopened = try await cold.openOrDownload()
        let catalogue = try XCTUnwrap(reopened)
        XCTAssertEqual(catalogue.manifest.identity, previous.identity)
        XCTAssertEqual(catalogue.manifest.checksum, previous.checksum)
        XCTAssertFalse(catalogue.recoveredPrevious)
        XCTAssertEqual(catalogue.search("FICT-CIM-0001").matches.map(\.productID), ["mp\u{1f}source.synthetic\u{1f}SP-FICTIVOL"])
    }

    func testOfflineCatalogueRequiresPrivateSessionAndStopsAtSessionExpiry() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (manifest, data) = try identityFixture()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let grant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                              rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                              validUntil: instant.addingTimeInterval(100))
        let clock = TestClock(instant)
        let sessionExpiry = instant.addingTimeInterval(10)
        let first = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                           loader: FirstDownload(candidate: .init(manifest: manifest, payload: data)),
                                           clock: { clock.now }, privateAccessUntil: { sessionExpiry })
        let initial = try await first.openOrDownload()
        let catalogue = try XCTUnwrap(initial)
        XCTAssertEqual(catalogue.validUntil, sessionExpiry)
        XCTAssertTrue(catalogue.isCurrentlyValid)
        XCTAssertEqual(catalogue.search("FICT-CIM-0001").matches.count, 1)
        XCTAssertEqual(catalogue.availableFilterValues(for: .strength, query: "", filters: CatalogueSearchFilters()), ["500 mg"])
        let signedOut = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                               loader: NoDownloadExpected(), clock: { clock.now },
                                               privateAccessUntil: { nil })
        let unavailable = try await signedOut.openOrDownload()
        XCTAssertNil(unavailable)
        clock.advance(to: sessionExpiry)
        XCTAssertFalse(catalogue.isCurrentlyValid)
        XCTAssertTrue(catalogue.search("FICT-CIM-0001").matches.isEmpty)
        XCTAssertTrue(catalogue.availableFilterValues(for: .strength, query: "", filters: CatalogueSearchFilters()).isEmpty)
        let expired = try await first.openOrDownload()
        XCTAssertNil(expired)
    }

    func testSessionCookieMustBeSecureAndBelongToExactAppwriteProject() throws {
        let appwrite = try XCTUnwrap(URL(string: "https://fra.cloud.appwrite.io/v1/account/sessions/token"))
        let foreign = try XCTUnwrap(URL(string: "https://other.invalid/v1/account/sessions/token"))
        let key = "a_session_" + AppleCatalogueAccount.project
        let valid = key + "=synthetic_cookie; Path=/; Secure; HttpOnly"
        XCTAssertEqual(AppleCatalogueAccount.sessionCookie(from: valid, for: appwrite), key + "=synthetic_cookie")
        XCTAssertNil(AppleCatalogueAccount.sessionCookie(from: valid, for: foreign))
        XCTAssertNil(AppleCatalogueAccount.sessionCookie(from: key + "=synthetic_cookie; Path=/", for: appwrite))
        XCTAssertNil(AppleCatalogueAccount.sessionCookie(from: "a_session_other=synth; Secure", for: appwrite))
    }

    func testColdOpenNeedsIndependentExactGrantAndKeepsSourceFields() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (manifest, data) = try identityFixture()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let staging = OfflineCatalogueStore(directory: directory) { _ in }
        let publishedAt = instant.addingTimeInterval(-3600)
        _ = try await staging.activate(.init(stamp: .init(identity: manifest.identity, checksum: manifest.checksum,
                                                        publishedAt: publishedAt, manifest: manifest),
                                            bytes: data))

        let grant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                              rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                              validUntil: instant.addingTimeInterval(100))
        let clock = TestClock(instant)
        let allowed = NativeCatalogueRuntime(directory: directory, grants: [grant], loader: AppleCatalogueLoader(), clock: { clock.now })
        let opened = try await allowed.current()
        let catalogue = try XCTUnwrap(opened)
        let result = try XCTUnwrap(catalogue.search("FICT-CIM-0001").matches.first)
        let item = try XCTUnwrap(catalogue.medicine(result.productID))
        XCTAssertEqual(item.cim, .present("FICT-CIM-0001"))
        XCTAssertTrue(item.regulatoryDocuments.isEmpty)
        let reopenedItem = try XCTUnwrap(catalogue.medicine(result.productID))
        XCTAssertEqual(reopenedItem, item)
        XCTAssertFalse(catalogue.recoveredPrevious)
        XCTAssertEqual(catalogue.validUntil, grant.validUntil)
        XCTAssertEqual(catalogue.favoriteAvailability(result.productID), .available)
        XCTAssertEqual(catalogue.favoriteAvailability("absent-fixture"), .notListed)
        clock.advance(to: grant.validUntil)
        XCTAssertEqual(catalogue.favoriteAvailability(result.productID), .notCheckable)
        XCTAssertEqual(catalogue.favoriteAvailability("absent-fixture"), .notCheckable)
        XCTAssertNil(catalogue.medicine(result.productID))


        let readWithoutGrant = NativeCatalogueRuntime(directory: directory)
        let unavailable = try await readWithoutGrant.current()
        XCTAssertNil(unavailable)
        let elapsed = NativeCatalogueRuntime(directory: directory, grants: [grant], loader: AppleCatalogueLoader(),
                                            clock: { instant.addingTimeInterval(100) })
        let expired = try await elapsed.current()
        XCTAssertNil(expired)
    }

    func testColdRecoveryRevalidatesThePreviousGenerationGrant() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let previousTime = instant.addingTimeInterval(-3600)
        let activeTime = instant
        let previous = try identityFixture(sourceDate: ["status": "unknown", "reason": "source-marked-unknown"])
        let active = try identityFixture(generation: 2, publication: "2026-01-01T00:00:00Z",
                                         sourceDate: ["status": "present", "value": "31.12.2025"])
        XCTAssertNotEqual(previous.0.identity, active.0.identity)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let staging = OfflineCatalogueStore(directory: directory) { _ in }
        for (fixture, date) in [(previous, previousTime), (active, activeTime)] {
            let (manifest, data) = fixture
            _ = try await staging.activate(.init(stamp: .init(identity: manifest.identity, checksum: manifest.checksum,
                                                            publishedAt: date, manifest: manifest), bytes: data))
        }

        func grant(_ manifest: NativeCatalogueManifest) -> ShellTestCatalogueApproval {
            .init(generationID: manifest.identity, checksum: manifest.checksum,
                  rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                  validUntil: instant.addingTimeInterval(100))
        }

        let beforeCorruption = NativeCatalogueRuntime(directory: directory, grants: [grant(previous.0), grant(active.0)],
                                                     loader: AppleCatalogueLoader(), clock: { instant })
        let latest = try await beforeCorruption.current()
        XCTAssertEqual(latest?.manifest.identity, active.0.identity)
        XCTAssertEqual(latest?.recoveredPrevious, false)
        XCTAssertEqual(latest?.publication.upstreamPublishedAt, .present("31.12.2025"))

        // Recover using local bytes alone; no network or trusted build grants.
        try Data("corrupt synthetic generation".utf8)
            .write(to: directory.appendingPathComponent("catalogue-v1-b.json"), options: .atomic)
        let cold = NativeCatalogueRuntime(directory: directory, grants: [grant(previous.0), grant(active.0)],
                                         loader: AppleCatalogueLoader(), clock: { instant })
        let recovered = try await cold.current()
        XCTAssertEqual(recovered?.manifest.identity, previous.0.identity)
        XCTAssertEqual(recovered?.recoveredPrevious, true)
        XCTAssertEqual(recovered?.publication.publishedAt, .present("2026-01-01T00:00:00Z"))
        XCTAssertNotEqual(recovered?.manifest.publicationDate, recovered?.publication.publishedAt.value)
        XCTAssertEqual(recovered?.publication.upstreamPublishedAt, .unknown(reason: "source-marked-unknown"))
        XCTAssertEqual(recovered?.search("FICT-CIM-0001").matches.count, 1)

        let afterRevocation = NativeCatalogueRuntime(directory: directory, grants: [grant(active.0)],
                                                    loader: AppleCatalogueLoader(), clock: { instant })
        do {
            _ = try await afterRevocation.current()
            XCTFail("Recovery must not expose a generation after its grant was removed")
        } catch {
            XCTAssertEqual(error as? OfflineCatalogueStore.Failure, .cannotRecover)
        }
    }

    func testColdOpenRecoversPreviousWhenNewestProductNameCannotBeIndexed() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let previous = try identityFixture()
        let invalid = try identityFixture(generation: 2, publication: "2026-01-01T00:00:00Z",
                                          overrideName: " \u{00a0}")
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }

        // Emulate an older writer that accepted the signed-off but malformed candidate.
        let legacy = OfflineCatalogueStore(directory: directory) { _ in }
        for (fixture, date) in [(previous, instant.addingTimeInterval(-3600)), (invalid, instant)] {
            let (manifest, data) = fixture
            _ = try await legacy.activate(.init(stamp: .init(identity: manifest.identity, checksum: manifest.checksum,
                                                           publishedAt: date, manifest: manifest), bytes: data))
        }
        let grants = [previous.0, invalid.0].map { manifest in
            ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                       rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                       validUntil: instant.addingTimeInterval(100))
        }
        let reopened = NativeCatalogueRuntime(directory: directory, grants: grants, loader: AppleCatalogueLoader(), clock: { instant })
        let recovered = try await reopened.current()
        XCTAssertEqual(recovered?.manifest.identity, previous.0.identity)
        XCTAssertEqual(recovered?.recoveredPrevious, true)
        XCTAssertEqual(recovered?.search("FICT-CIM-0001").matches.count, 1)
    }

    func testInterruptedUpdateKeepsValidatedSavedCatalogueAcrossColdReopen() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let previous = try identityFixture()
        let next = try identityFixture(generation: 2, publication: "2026-01-01T00:00:00Z")
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let staging = OfflineCatalogueStore(directory: directory) { _ in }
        _ = try await staging.activate(.init(stamp: .init(identity: previous.0.identity,
                                                          checksum: previous.0.checksum,
                                                          publishedAt: instant.addingTimeInterval(-3600),
                                                          manifest: previous.0), bytes: previous.1))
        let grants = [previous.0, next.0].map { manifest in
            ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                       rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                       validUntil: instant.addingTimeInterval(100))
        }
        let runtime = NativeCatalogueRuntime(directory: directory, grants: grants,
                                              loader: InterruptedDownload(current: previous.0, candidate: next.0),
                                              clock: { instant })
        let before = try await runtime.current()
        XCTAssertEqual(before?.manifest.identity, previous.0.identity)

        do {
            _ = try await runtime.update()
            XCTFail("An interrupted candidate download must fail, not activate.")
        } catch let error as URLError {
            XCTAssertEqual(error.code, .networkConnectionLost)
        }

        let cold = NativeCatalogueRuntime(directory: directory, grants: grants, loader: AppleCatalogueLoader(),
                                           clock: { instant })
        let after = try await cold.current()
        XCTAssertEqual(after?.manifest.identity, previous.0.identity)
        XCTAssertEqual(after?.recoveredPrevious, false, "The interrupted candidate never became active.")
        XCTAssertEqual(after?.search("FICT-CIM-0001").matches.count, 1)
    }

    func testMeasureFullSizeOfflineCatalogueReopen() async throws {
        guard ProcessInfo.processInfo.environment["INTERMED_MEASURE_CATALOGUE"] == "1" else {
            throw XCTSkip("Opt-in release-mode catalogue benchmark")
        }
        let count = 32_873
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (manifest, data) = try identityFixture(syntheticProductCount: count)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let grant = ShellTestCatalogueApproval(
            generationID: manifest.identity, checksum: manifest.checksum,
            rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
            validUntil: instant.addingTimeInterval(100)
        )
        do {
            let installer = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                                  loader: FirstDownload(candidate: .init(manifest: manifest, payload: data)),
                                                  clock: { instant })
            let installed = try await installer.openOrDownload()
            XCTAssertEqual(installed?.manifest.identity, manifest.identity)
        }

        let clock = ContinuousClock()
        let elapsed: (ContinuousClock.Instant) -> Double = { started in
            let duration = started.duration(to: clock.now).components
            return Double(duration.seconds) + Double(duration.attoseconds) / 1e18
        }
        var samples: [Double] = []
        var querySamples: [Double] = []
        var filteredQuerySamples: [Double] = []
        let filters = CatalogueSearchFilters(activeSubstance: "Fictivolinum", strength: "500 mg", form: "fictional tablet iOS-Fixture-1")
        for _ in 0..<5 {
            let started = clock.now
            let offline = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                                 loader: NoDownloadExpected(), clock: { instant })
            let reopened = try await offline.openOrDownload()
            let snapshot = try XCTUnwrap(reopened)
            let lookup = snapshot.search("FICT-SCALE-32872")
            samples.append(elapsed(started))
            XCTAssertEqual(snapshot.manifest.identity, manifest.identity)
            XCTAssertEqual(snapshot.manifest.checksum, manifest.checksum)
            XCTAssertEqual(lookup.total, 1)
            XCTAssertEqual(lookup.matches.first?.productID, "mp\u{1f}source.synthetic\u{1f}SCALE-32872")

            let queryStarted = clock.now
            let unfiltered = snapshot.search("Fictivscale")
            querySamples.append(elapsed(queryStarted))
            XCTAssertEqual(unfiltered.total, count)
            XCTAssertEqual(unfiltered.matches.count, 50)

            let filteredStarted = clock.now
            let filtered = snapshot.search("Fictivscale", filters: filters)
            filteredQuerySamples.append(elapsed(filteredStarted))
            XCTAssertEqual(filtered.total, count)
            XCTAssertEqual(filtered.matches.count, 50)
        }
        let formatted = samples.map { String(format: "%.3f", $0) }.joined(separator: ", ")
        let median = String(format: "%.3f", samples.sorted()[samples.count / 2])
        print("CATALOGUE_REOPEN products=\(count) bytes=\(data.count) samples_s=[\(formatted)] median_s=\(median)")
        let queryFormatted = querySamples.map { String(format: "%.3f", $0) }.joined(separator: ", ")
        let queryMedian = String(format: "%.3f", querySamples.sorted()[querySamples.count / 2])
        print("CATALOGUE_QUERY products=\(count) samples_s=[\(queryFormatted)] median_s=\(queryMedian)")
        let filteredFormatted = filteredQuerySamples.map { String(format: "%.3f", $0) }.joined(separator: ", ")
        let filteredMedian = String(format: "%.3f", filteredQuerySamples.sorted()[filteredQuerySamples.count / 2])
        print("CATALOGUE_FILTERED_QUERY products=\(count) samples_s=[\(filteredFormatted)] median_s=\(filteredMedian)")
    }

    func testOfflineReopenReportsHonestLoadingStages() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (manifest, data) = try identityFixture()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let grant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                              rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                              validUntil: instant.addingTimeInterval(100))
        do {
            let installer = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                                  loader: FirstDownload(candidate: .init(manifest: manifest, payload: data)),
                                                  clock: { instant })
            _ = try await installer.openOrDownload()
        }

        let recorder = CatalogueLoadStageRecorder()
        let offline = NativeCatalogueRuntime(directory: directory, grants: [grant], loader: NoDownloadExpected(),
                                            clock: { instant })
        await offline.setProgressHandler { recorder.record($0) }
        let reopened = try await offline.openOrDownload()
        XCTAssertNotNil(reopened)
        XCTAssertEqual(recorder.events, [.openingLocalCopy, .validatingLocalCopy, .preparingSearch])
    }

    func testDirectDocumentOpenReauthorizesAtTapClockAndCurrentGeneration() async throws {
        let instant = Date(timeIntervalSince1970: 1_767_225_600)
        let (manifest, data) = try identityFixture(includeDirectLink: true)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let grant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                              rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                              validUntil: instant.addingTimeInterval(60), permitsRegulatoryDocumentDirectLinks: true)
        let controlledClock = TestClock(instant)
        let runtime = NativeCatalogueRuntime(directory: directory, grants: [grant],
                                             loader: FirstDownload(candidate: .init(manifest: manifest, payload: data)),
                                             clock: { controlledClock.now })
        let opened = try await runtime.openOrDownload()
        let catalogue = try XCTUnwrap(opened)
        let productID = "mp\u{1f}source.synthetic\u{1f}SP-FICTIVOL"
        let documentID = "rd\u{1f}source.synthetic\u{1f}RD-RUNTIME-DIRECT"
        guard case .verifiedAuthorized = catalogue.medicine(productID)?.regulatoryDocuments.first?.directLinkResolution else {
            return XCTFail("The initial controlled instant must project a verified direct link")
        }
        XCTAssertNotNil(catalogue.verifiedRegulatoryDocumentURL(productID: productID, documentID: documentID))
        controlledClock.advance(to: instant.addingTimeInterval(9))
        XCTAssertNotNil(catalogue.verifiedRegulatoryDocumentURL(productID: productID, documentID: documentID),
                        "T+9 remains inside exact approval")
        controlledClock.advance(to: instant.addingTimeInterval(10))
        XCTAssertNil(catalogue.verifiedRegulatoryDocumentURL(productID: productID, documentID: documentID),
                     "T+10 must reauthorize against the current clock")
        XCTAssertEqual(catalogue.medicine(productID)?.regulatoryDocuments.first?.directLinkResolution,
                       .unavailable(reason: .approvalExpired))
        controlledClock.advance(to: instant.addingTimeInterval(11))
        XCTAssertNil(catalogue.verifiedRegulatoryDocumentURL(productID: productID, documentID: documentID))

        let expiringDirectory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: expiringDirectory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: expiringDirectory) }
        let expiringGrant = ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                                      rightsReference: "fictional-rights-v1",
                                                      clinicalReviewReference: "fictional-review-v1",
                                                      validUntil: instant.addingTimeInterval(5), permitsRegulatoryDocumentDirectLinks: true)
        let expiringClock = TestClock(instant)
        let expiringRuntime = NativeCatalogueRuntime(
            directory: expiringDirectory, grants: [expiringGrant],
            loader: FirstDownload(candidate: .init(manifest: manifest, payload: data)),
            clock: { expiringClock.now }
        )
        let openedExpiring = try await expiringRuntime.openOrDownload()
        let expiringCatalogue = try XCTUnwrap(openedExpiring)
        expiringClock.advance(to: instant.addingTimeInterval(6))
        XCTAssertNil(expiringCatalogue.verifiedRegulatoryDocumentURL(productID: productID, documentID: documentID),
                     "A valid-looking link inside an expired generation must not open")
        XCTAssertNil(expiringCatalogue.medicine(productID))

        let (replacementManifest, replacementData) = try identityFixture(generation: 2, publication: "2026-01-01T00:00:01Z")
        let replacementDirectory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: replacementDirectory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: replacementDirectory) }
        let replacementGrants = [
            ShellTestCatalogueApproval(generationID: manifest.identity, checksum: manifest.checksum,
                                       rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                       validUntil: instant.addingTimeInterval(60), permitsRegulatoryDocumentDirectLinks: true),
            ShellTestCatalogueApproval(generationID: replacementManifest.identity, checksum: replacementManifest.checksum,
                                       rightsReference: "fictional-rights-v1", clinicalReviewReference: "fictional-review-v1",
                                       validUntil: instant.addingTimeInterval(60), permitsRegulatoryDocumentDirectLinks: true)
        ]
        let replacementClock = TestClock(instant)
        let replacementRuntime = NativeCatalogueRuntime(
            directory: replacementDirectory,
            grants: replacementGrants,
            loader: ReplacementDownload(candidates: [
                .init(manifest: manifest, payload: data),
                .init(manifest: replacementManifest, payload: replacementData)
            ]),
            clock: { replacementClock.now }
        )
        let openedInitial = try await replacementRuntime.openOrDownload()
        let initialGeneration = try XCTUnwrap(openedInitial)
        XCTAssertNotNil(initialGeneration.verifiedRegulatoryDocumentURL(productID: productID, documentID: documentID))
        let openedReplacement = try await replacementRuntime.update()
        let replacedGeneration = try XCTUnwrap(openedReplacement)
        XCTAssertNil(replacedGeneration.verifiedRegulatoryDocumentURL(productID: productID, documentID: documentID),
                     "A link in the replaced generation must not authorize an action in the current generation")
    }

    private func identityFixture(generation: Int = 1, publication: String = "2025-12-31T23:00:00Z",
                                 overrideName: String? = nil, syntheticProductCount: Int? = nil,
                                 includeDirectLink: Bool = false, sourceDate: [String: String]? = nil,
                                 payloadPublishedAt: [String: String]? = nil)
        throws -> (NativeCatalogueManifest, Data) {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "synthetic-catalogue", withExtension: "fixture",
                                                 subdirectory: "Fixtures"))
        var root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: [[String: Any]]])
        if let sourceDate { root["datasetVersions"]?[0]["upstreamPublishedAt"] = sourceDate }
        if let payloadPublishedAt { root["datasetVersions"]?[0]["publishedAt"] = payloadPublishedAt }
        let removed = ["activeIngredients", "medicationIngredients", "atcCodes", "manufacturers",
                       "marketingAuthorizationHolders", "regulatoryDocuments"]
        for key in removed { root[key] = [] }
        let missing = ["status": "missing"]
        for index in (root["products"] ?? []).indices {
            for field in ["route", "marketingAuthorizationHolderId", "authorizationNumber",
                          "authorizationDate", "authorizationStatus", "presentationOrPackDescription"] {
                root["products"]?[index][field] = missing
            }
            for field in ["atcCodeIds", "manufacturerIds", "regulatoryDocumentIds"] {
                root["products"]?[index][field] = [String]()
            }
        }
        if includeDirectLink {
            let sourceID = try XCTUnwrap(root["dataSources"]?[0]["id"] as? String)
            let formID = try XCTUnwrap((root["products"]?[0]["dosageFormId"] as? [String: Any])?["value"] as? String)
            let formOriginal = try XCTUnwrap(root["dosageForms"]?.first(where: { $0["id"] as? String == formID })?["originalSourceText"] as? String)
            let productID = try XCTUnwrap(root["products"]?[0]["id"] as? String)
            let documentID = "rd\u{1f}source.synthetic\u{1f}RD-RUNTIME-DIRECT"
            root["products"]?[0]["authorizationNumber"] = ["status": "present", "value": "AUTH-RUNTIME-DIRECT"]
            root["products"]?[0]["route"] = ["status": "present", "value": "oral-fictional"]
            root["products"]?[0]["regulatoryDocumentIds"] = [documentID]
            let commercialName = try XCTUnwrap(root["products"]?[0]["commercialName"] as? String)
            let strength = try XCTUnwrap((root["products"]?[0]["strengthText"] as? [String: Any])?["value"] as? String)
            let cim = try XCTUnwrap((root["products"]?[0]["cim"] as? [String: Any])?["value"] as? String)
            func evidence(_ value: String) -> [String: String] { ["status": "present", "value": value] }
            let direct: [String: Any] = [
                "matcherVersion": "product-document-link-resolver-1",
                "targetKind": "direct-document",
                "productScope": "single-product",
                "documentType": evidence("RCP"), "language": evidence("ro"),
                "documentVersion": evidence("runtime-rcp-2026-01"),
                "url": evidence("https://www.anm.ro/_/_RCP/FICT-RUNTIME.pdf"),
                "documentId": evidence(documentID), "documentSourceId": evidence(sourceID),
                "documentSourceRecordKey": evidence("RD-RUNTIME-DIRECT"),
                "documentSourceVersion": evidence("synthetic-1"),
                "subdocumentReference": ["status": "missing"],
                "cim": evidence(cim), "authorizationNumber": evidence("AUTH-RUNTIME-DIRECT"),
                "commercialName": evidence(commercialName), "strength": evidence(strength),
                "dosageForm": evidence(formOriginal), "route": evidence("oral-fictional"),
                "approvalReference": evidence("runtime-link-approval"),
                "approvalScope": evidence("exact-product-direct-link"),
                "approvedAt": evidence("2026-01-01T00:00:00Z"),
                "approvalExpiresAt": evidence("2026-01-01T00:00:10Z"),
                "verifiedAt": evidence("2026-01-01T00:00:00Z"),
                "freshnessExpiresAt": evidence("2026-01-01T00:00:30Z")
            ]
            root["regulatoryDocuments"] = [[
                "id": documentID, "productId": productID, "type": "RCP",
                "title": ["status": "present", "value": "RCP fictiv runtime"],
                "language": ["status": "present", "value": "ro"],
                "documentVersion": ["status": "present", "value": "runtime-rcp-2026-01"],
                "url": "https://www.anm.ro/_/_RCP/FICT-RUNTIME.pdf",
                "publishedAt": missing, "retrievedAt": missing,
                "lastCheckedAt": "2026-01-01T00:00:00Z",
                "checksum": missing, "cachedContentReference": missing,
                "cacheRightsStatus": "not-assessed", "sourceId": sourceID,
                "sourceRecordKey": "RD-RUNTIME-DIRECT", "sourceVersion": "synthetic-1",
                "datasetVersionId": try XCTUnwrap(root["datasetVersions"]?[0]["id"] as? String),
                "directLink": direct
            ]]
        }
        if let syntheticProductCount {
            let template = try XCTUnwrap(root["products"]?.first)
            root["products"] = (0..<syntheticProductCount).map { index in
                let token = String(format: "%05d", index)
                var row = template
                row["id"] = "mp\u{1f}source.synthetic\u{1f}SCALE-" + token
                row["sourceProductId"] = "SCALE-" + token
                row["commercialName"] = "Fictivscale " + token
                row["originalDciText"] = ["status": "present", "value": "Fictivolinum"]
                row["cim"] = ["status": "present", "value": "FICT-SCALE-" + token]
                return row
            }
        }
        if let overrideName { root["products"]?[0]["commercialName"] = overrideName }
        if generation != 1 {
            let original = try XCTUnwrap(root["datasetVersions"]?.first)
            let previousID = try XCTUnwrap(original["id"] as? String)
            let previousVersion = try XCTUnwrap(original["version"] as? String)
            let nextVersion = previousVersion + "-generation-" + String(generation)
            let nextID = previousID + "-generation-" + String(generation)
            root["datasetVersions"]?[0]["id"] = nextID
            root["datasetVersions"]?[0]["version"] = nextVersion
            for key in Array(root.keys) {
                for index in (root[key] ?? []).indices {
                    if root[key]?[index]["datasetVersionId"] as? String == previousID {
                        root[key]?[index]["datasetVersionId"] = nextID
                    }
                }
            }
        }
        let counts = root.mapValues(\.count)
        let rights = "fictional-rights-v1"
        let review = "fictional-review-v1"
        root["datasetVersions"]?[0]["recordCounts"] = counts
        root["datasetVersions"]?[0]["rightsApprovalReference"] = rights
        root["datasetVersions"]?[0]["clinicalReviewReference"] = review
        root["dataSources"]?[0]["sourceKey"] = "anmdmr.nomenclator"
        root["dataSources"]?[0]["importMethod"] = "xlsx-identity-only"
        root["dataSources"]?[0]["rightsStatus"] = "granted"
        root["dataSources"]?[0]["allowedUses"] = ["display", "offline-cache"]
        root["dataSources"]?[0]["prohibitedUses"] = ["commercial-use"]
        root["dataSources"]?[0]["licenseOrPermissionReference"] = ["status": "present", "value": rights]
        root["dataSources"]?[0]["attributionRequirements"] = ["status": "present", "value": "Fixture only"]
        root["dataSources"]?[0]["permissionExpiresAt"] = ["status": "present", "value": "2027-01-01T00:00:00.000Z"]
        let fingerprint = try CatalogueSnapshotEnvelope.fingerprintOf(root)
        root["datasetVersions"]?[0]["checksum"] = fingerprint

        let bytes = try JSONSerialization.data(withJSONObject: root)
        let version = try XCTUnwrap(root["datasetVersions"]?.first)
        let encodedCounts = try XCTUnwrap(String(bytes: JSONSerialization.data(withJSONObject: counts), encoding: .utf8))
        let row: [String: Any] = [
            "$id": "public-v" + String(generation), "datasetVersionId": try XCTUnwrap(version["id"]), "dataset": "anmdmr",
            "version": try XCTUnwrap(version["version"]), "sourceIds": try XCTUnwrap(version["sourceIds"]),
            "schemaVersion": "medication-catalogue-1", "minimumClientVersion": "0.0.0",
            "checksum": appleCatalogueDigest(bytes), "recordCounts": encodedCounts,
            "status": "published", "importedAt": "2026-01-01T00:00:00Z", "publishedAt": publication,
            "upstreamPublishedAt": "manifest only",
            "coverage": "Synthetic identity test", "rightsApprovalReference": rights, "clinicalReviewReference": review
        ]
        let manifest = try ShellTestCatalogueTransport().decodeManifest(JSONSerialization.data(withJSONObject: ["rows": [row]]))
        return (manifest, bytes)
    }
}

private final class CatalogueLoadStageRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var recorded: [NativeCatalogueLoadStage] = []

    var events: [NativeCatalogueLoadStage] { lock.withLock { recorded } }
    func record(_ stage: NativeCatalogueLoadStage) { lock.withLock { recorded.append(stage) } }
}

private struct FirstDownload: NativeCatalogueLoading {
    let candidate: NativeCatalogueCandidate

    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate? {
        XCTAssertNil(currentIdentity)
        XCTAssertNil(currentChecksum)
        guard permits(candidate.manifest) else { throw NativeCatalogueRuntime.Failure.noGrant }
        return candidate
    }
}

private actor ReplacementDownload: NativeCatalogueLoading {
    private var candidates: [NativeCatalogueCandidate]

    init(candidates: [NativeCatalogueCandidate]) {
        self.candidates = candidates
    }

    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate? {
        guard !candidates.isEmpty else { return nil }
        let candidate = candidates.removeFirst()
        guard permits(candidate.manifest) else { throw NativeCatalogueRuntime.Failure.noGrant }
        return candidate
    }
}

private struct NoDownloadExpected: NativeCatalogueLoading {
    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate? {
        XCTFail("Opening a cached or unauthorized catalogue must not reach the network")
        throw URLError(.notConnectedToInternet)
    }
}

private actor CandidateDownload: NativeCatalogueLoading {
    private let candidate: NativeCatalogueCandidate
    private(set) var calls = 0

    init(_ candidate: NativeCatalogueCandidate) { self.candidate = candidate }

    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate? {
        calls += 1
        guard permits(candidate.manifest) else { throw NativeCatalogueRuntime.Failure.noGrant }
        return candidate
    }
}

private struct NoNetworkDownload: NativeCatalogueLoading {
    let current: NativeCatalogueManifest

    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate? {
        XCTAssertEqual(currentIdentity, current.identity)
        XCTAssertEqual(currentChecksum, current.checksum)
        throw URLError(.notConnectedToInternet)
    }
}

private struct InterruptedDownload: NativeCatalogueLoading {
    let current: NativeCatalogueManifest
    let candidate: NativeCatalogueManifest

    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate? {
        XCTAssertEqual(currentIdentity, current.identity)
        XCTAssertEqual(currentChecksum, current.checksum)
        XCTAssertTrue(permits(candidate), "Exercise an eligible update, not a permission denial.")
        throw URLError(.networkConnectionLost)
    }
}

private actor SuspendedDownload: NativeCatalogueLoading {
    private let current: NativeCatalogueManifest
    private let candidate: NativeCatalogueCandidate
    private let started: XCTestExpectation
    private var suspended: CheckedContinuation<Void, Never>?
    private var released = false

    init(current: NativeCatalogueManifest, candidate: NativeCatalogueCandidate, started: XCTestExpectation) {
        self.current = current
        self.candidate = candidate
        self.started = started
    }

    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate? {
        XCTAssertEqual(currentIdentity, current.identity)
        XCTAssertEqual(currentChecksum, current.checksum)
        XCTAssertTrue(permits(candidate.manifest))
        if !released {
            await withCheckedContinuation {
                suspended = $0
                started.fulfill()
            }
        }
        try Task.checkCancellation()
        return candidate
    }

    func release() {
        released = true
        suspended?.resume()
        suspended = nil
    }
}

private final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Date

    init(_ value: Date) { self.value = value }
    var now: Date { lock.withLock { value } }
    func advance(to date: Date) { lock.withLock { value = date } }
}
#endif
