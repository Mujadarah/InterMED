import Foundation
import XCTest
@testable import InterMEDCore

@MainActor
final class OfflineCatalogueStoreTests: XCTestCase {
    private static let stampBase: TimeInterval = 1_767_225_600

    func testReadAfterSuccessfulActivationAndIgnoreStaleOrRewrittenGeneration() async throws {
        let dir = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = storage(dir)
        let empty = try await store.current()
        XCTAssertNil(empty)

        let one = generation(1)
        let two = generation(2)
        let addedOne = try await store.activate(one)
        let unchanged = try await store.activate(one)
        let addedTwo = try await store.activate(two)
        XCTAssertTrue(addedOne)
        XCTAssertFalse(unchanged)
        XCTAssertTrue(addedTwo)
        let reopened = try await storage(dir).current()
        XCTAssertEqual(reopened?.generation, two)

        let stale = generation(1)
        await expect(.staleGeneration, from: store, candidate: stale)
        let changed = OfflineCatalogueGeneration(stamp: .init(identity: two.stamp.identity,
                                                               checksum: "synthetic-changed",
                                                               publishedAt: two.stamp.publishedAt),
                                                  bytes: Data("synthetic-changed".utf8))
        await expect(.conflictingGeneration, from: store, candidate: changed)
        let stillTwo = try await storage(dir).current()
        XCTAssertEqual(stillTwo?.generation, two)
    }

    func testBadCandidateLeavesLastKnownGoodAndDamagedActiveRecoversPrevious() async throws {
        let dir = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = storage(dir)
        let one = generation(1)
        let two = generation(2)
        _ = try await store.activate(one)
        _ = try await store.activate(two)
        do {
            _ = try await store.activate(.init(stamp: generation(3).stamp, bytes: Data("broken".utf8)))
            XCTFail("Unverified bytes activated")
        } catch { XCTAssertEqual(error as? CataloguePayloadError, .integrityMismatch) }
        let stillTwo = try await store.current()
        XCTAssertEqual(stillTwo?.generation, two)

        try Data("corrupt".utf8).write(to: dir.appendingPathComponent("catalogue-v1-b.json"), options: .atomic)
        let recovered = try await storage(dir).current()
        XCTAssertEqual(recovered?.generation, one)
        XCTAssertEqual(recovered?.recoveredPrevious, true)
        await expect(.staleGeneration, from: store, candidate: one)
        _ = try await store.activate(two)
        let repaired = try await storage(dir).current()
        XCTAssertEqual(repaired?.generation, two)
        XCTAssertEqual(repaired?.recoveredPrevious, false)
    }

    func testPreparedReadUsesOnlyTheVerifiedFallbackBytes() async throws {
        let dir = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = storage(dir)
        let one = generation(1)
        let two = generation(2)
        _ = try await store.activate(one)
        _ = try await store.activate(two)
        try Data("corrupt".utf8).write(to: dir.appendingPathComponent("catalogue-v1-b.json"), options: .atomic)

        let read = try await store.current(validating: { candidate in
            let text = String(decoding: candidate.bytes, as: UTF8.self)
            guard text == candidate.stamp.checksum else { throw CataloguePayloadError.integrityMismatch }
            return text
        })
        XCTAssertEqual(read?.value, String(decoding: one.bytes, as: UTF8.self))
        XCTAssertEqual(read?.recoveredPrevious, true)
    }

    func testUnreadableActiveSlotPropagatesIOErrorWithoutReplacingVerifiedBytes() async throws {
        let dir = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = storage(dir)
        let one = generation(1)
        _ = try await store.activate(one)
        let slot = dir.appendingPathComponent("catalogue-v1-a.json")
        let pointer = dir.appendingPathComponent("active-v1.json")
        let originalPointer = try Data(contentsOf: pointer)
        let files = FileManager.default
        do {
            try files.setAttributes([.posixPermissions: 0], ofItemAtPath: slot.path)
            defer { try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: slot.path) }
            var ioError: CocoaError.Code?
            XCTAssertThrowsError(try FileHandle(forReadingFrom: slot)) { ioError = ($0 as? CocoaError)?.code }
            let expected = try XCTUnwrap(ioError)
            do {
                _ = try await store.current()
                XCTFail("An unreadable slot must report an I/O error")
            } catch {
                XCTAssertEqual((error as? CocoaError)?.code, expected)
            }
            do {
                _ = try await store.activate(generation(2))
                XCTFail("An unreadable slot must block activation")
            } catch {
                XCTAssertEqual((error as? CocoaError)?.code, expected)
            }
            XCTAssertEqual(try Data(contentsOf: pointer), originalPointer)
        }
        XCTAssertEqual(try Data(contentsOf: slot), one.bytes)
        let reopened = try await storage(dir).current()
        XCTAssertEqual(reopened?.generation, one)
    }

    func testMalformedOrMissingPointerCannotReplaceSurvivingSlots() async throws {
        let dir = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = storage(dir)
        let one = generation(1)
        let two = generation(2)
        let three = generation(3)
        _ = try await store.activate(one)
        _ = try await store.activate(two)
        let pointer = dir.appendingPathComponent("active-v1.json")
        let damagedPointer = Data("broken pointer".utf8)
        try damagedPointer.write(to: pointer)
        let firstSlot = dir.appendingPathComponent("catalogue-v1-a.json")
        let secondSlot = dir.appendingPathComponent("catalogue-v1-b.json")

        do {
            _ = try await store.current()
            XCTFail("A malformed pointer must be detected")
        } catch {
            XCTAssertEqual(error as? OfflineCatalogueStore.Failure, .invalidPointer)
        }
        do {
            _ = try await store.activate(.init(stamp: three.stamp, bytes: Data("broken".utf8)))
            XCTFail("An invalid candidate must not repair the pointer")
        } catch {
            XCTAssertEqual(error as? CataloguePayloadError, .integrityMismatch)
        }
        XCTAssertEqual(try Data(contentsOf: pointer), damagedPointer)
        XCTAssertEqual(try Data(contentsOf: firstSlot), one.bytes)
        XCTAssertEqual(try Data(contentsOf: secondSlot), two.bytes)

        await expect(.invalidPointer, from: store, candidate: three)
        XCTAssertEqual(try Data(contentsOf: pointer), damagedPointer)
        XCTAssertEqual(try Data(contentsOf: firstSlot), one.bytes)
        XCTAssertEqual(try Data(contentsOf: secondSlot), two.bytes)
        try FileManager.default.removeItem(at: pointer)
        do {
            _ = try await store.current()
            XCTFail("A missing pointer with surviving slots must not look like an empty cache")
        } catch {
            XCTAssertEqual(error as? OfflineCatalogueStore.Failure, .invalidPointer)
        }
        await expect(.invalidPointer, from: store, candidate: one)
        XCTAssertFalse(FileManager.default.fileExists(atPath: pointer.path))
        XCTAssertEqual(try Data(contentsOf: firstSlot), one.bytes)
        XCTAssertEqual(try Data(contentsOf: secondSlot), two.bytes)
        try await store.clear()
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: dir.path), [])
    }

    func testNoUsableSlotsCanRestoreExactGenerationButCannotRollbackOrConflict() async throws {
        let dir = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = storage(dir)
        let one = generation(1)
        let two = generation(2)
        _ = try await store.activate(one)
        _ = try await store.activate(two)
        let damaged = Data("broken".utf8)
        try damaged.write(to: dir.appendingPathComponent("catalogue-v1-a.json"))
        try FileManager.default.removeItem(at: dir.appendingPathComponent("catalogue-v1-b.json"))

        do {
            _ = try await store.current()
            XCTFail("Neither slot should be usable")
        } catch {
            XCTAssertEqual(error as? OfflineCatalogueStore.Failure, .cannotRecover)
        }
        await expect(.staleGeneration, from: store, candidate: one)
        let changed = OfflineCatalogueGeneration(stamp: .init(identity: two.stamp.identity,
                                                               checksum: one.stamp.checksum,
                                                               publishedAt: two.stamp.publishedAt), bytes: one.bytes)
        await expect(.conflictingGeneration, from: store, candidate: changed)
        let repaired = try await store.activate(two)
        XCTAssertTrue(repaired)
        let reopened = try await storage(dir).current()
        XCTAssertEqual(reopened?.generation, two)
        XCTAssertEqual(reopened?.recoveredPrevious, false)
        XCTAssertEqual(try Data(contentsOf: dir.appendingPathComponent("catalogue-v1-a.json")), two.bytes)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("catalogue-v1-b.json").path))
    }

    func testInterruptedWriteNeverBecomesVisible() async throws {
        let dir = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = storage(dir)
        let one = generation(1)
        _ = try await store.activate(one)
        // Simulate process death after the inactive slot is written but
        // before publication of the active pointer.
        try generation(2).bytes.write(to: dir.appendingPathComponent("catalogue-v1-b.json"), options: .atomic)
        let reopened = try await storage(dir).current()
        XCTAssertEqual(reopened?.generation, one)
    }

    func testFailedInactiveSlotWriteDoesNotReplaceCurrentGeneration() async throws {
        let dir = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = storage(dir)
        let one = generation(1)
        _ = try await store.activate(one)
        let blockedSlot = dir.appendingPathComponent("catalogue-v1-b.json", isDirectory: true)
        try FileManager.default.createDirectory(at: blockedSlot, withIntermediateDirectories: false)
        try Data("keep".utf8).write(to: blockedSlot.appendingPathComponent("occupied"))
        do {
            _ = try await store.activate(generation(2))
            XCTFail("An unwritable slot must fail activation")
        } catch { }
        let reopened = try await storage(dir).current()
        XCTAssertEqual(reopened?.generation, one)
    }

    func testConcurrentCandidatesLeaveTheNewestGenerationActive() async throws {
        let dir = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = storage(dir)
        let older = generation(1)
        let newer = generation(2)
        async let addOlder = try? store.activate(older)
        async let addNewer = store.activate(newer)
        _ = await addOlder
        let newestAdded = try await addNewer
        XCTAssertTrue(newestAdded)
        let reopened = try await storage(dir).current()
        XCTAssertEqual(reopened?.generation, newer)
    }

    func testClearRemovesBothSlotsAndRejectsLateDownloadFromOldEpoch() async throws {
        let dir = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = storage(dir)
        let oldEpoch = await store.accessEpoch
        _ = try await store.activate(generation(1), ifEpoch: oldEpoch)
        _ = try await store.activate(generation(2), ifEpoch: oldEpoch)

        try await store.clear()
        let current = try await storage(dir).current()
        XCTAssertNil(current)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: dir.path), [])
        do {
            _ = try await store.activate(generation(3), ifEpoch: oldEpoch)
            XCTFail("An in-flight download restored locally deleted data")
        } catch let error as OfflineCatalogueStore.Failure {
            XCTAssertEqual(error, .clearedDuringUpdate)
        }
        let newEpoch = await store.accessEpoch
        let updated = try await store.activate(generation(3), ifEpoch: newEpoch)
        XCTAssertTrue(updated)
    }

    private func storage(_ directory: URL) -> OfflineCatalogueStore {
        // Test double for caller-supplied digest/shape/permission validation.
        OfflineCatalogueStore(directory: directory) {
            guard String(decoding: $0.bytes, as: UTF8.self) == $0.stamp.checksum else {
                throw CataloguePayloadError.integrityMismatch
            }
        }
    }

    private func generation(_ version: Int) -> OfflineCatalogueGeneration {
        let payload = "fictional-v\(version)"
        let stamp = OfflineCatalogueStamp(identity: "test-v\(version)", checksum: payload,
                                          publishedAt: Date(timeIntervalSince1970: Self.stampBase + Double(version)))
        return .init(stamp: stamp, bytes: Data(payload.utf8))
    }

    private func temporaryDirectory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    }

    private func expect(_ error: OfflineCatalogueStore.Failure, from store: OfflineCatalogueStore,
                        candidate: OfflineCatalogueGeneration, line: UInt = #line) async {
        do {
            _ = try await store.activate(candidate)
            XCTFail("Unexpected activation", line: line)
        } catch let actual as OfflineCatalogueStore.Failure {
            XCTAssertEqual(actual, error, line: line)
        } catch { XCTFail("Unexpected error: \(error)", line: line) }
    }
}
