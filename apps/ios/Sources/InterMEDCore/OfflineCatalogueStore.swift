import Foundation

/// A generation reference bound to exact bytes by the caller's verifier.
/// The store does not decide which source or use is authorized.
struct OfflineCatalogueStamp: Codable, Equatable, Sendable {
    let identity: String
    let checksum: String
    let publishedAt: Date
    let manifest: NativeCatalogueManifest?

    init(identity: String, checksum: String, publishedAt: Date, manifest: NativeCatalogueManifest? = nil) {
        self.identity = identity
        self.checksum = checksum
        self.publishedAt = publishedAt
        self.manifest = manifest
    }
}

struct OfflineCatalogueGeneration: Equatable, Sendable {
    let stamp: OfflineCatalogueStamp
    let bytes: Data
}

struct OfflineCatalogueRead: Equatable, Sendable {
    let generation: OfflineCatalogueGeneration
    let recoveredPrevious: Bool
}

/// One active generation and one recovery generation. The pointer is the sole
/// visibility boundary; incomplete slot writes never change what opens offline.
actor OfflineCatalogueStore {
    enum Failure: Error, Equatable {
        case staleGeneration, conflictingGeneration, invalidPointer, cannotRecover, clearedDuringUpdate
    }

    private struct Slot: RawRepresentable, Codable, Equatable {
        static let a = Self("a")
        static let b = Self("b")
        static func recovery() -> Self { Self(UUID().uuidString) }

        let rawValue: String
        var isRecovery: Bool { self != .a && self != .b }
        var other: Self { self == .a ? .b : .a }

        private init(_ rawValue: String) { self.rawValue = rawValue }

        init?(rawValue: String) {
            guard rawValue == "a" || rawValue == "b" || UUID(uuidString: rawValue)?.uuidString == rawValue
            else { return nil }
            self.init(rawValue)
        }
    }

    private struct Entry: Codable {
        let slot: Slot
        let stamp: OfflineCatalogueStamp
    }

    private struct Pointer: Codable {
        let active: Entry
        let previous: Entry?
    }

    private let directory: URL
    private let validate: @Sendable (OfflineCatalogueGeneration) throws -> Void
    private(set) var accessEpoch: UInt64 = 0
    private var pointerURL: URL { directory.appendingPathComponent("active-v1.json") }
    private var recoveryDirectory: URL { directory.appendingPathComponent("recovery-v1", isDirectory: true) }

    init(directory: URL, validate: @escaping @Sendable (OfflineCatalogueGeneration) throws -> Void) {
        self.directory = directory
        self.validate = validate
    }

    func current() throws -> OfflineCatalogueRead? {
        guard let pointer = try readPointer() else { return nil }
        let best = try readBest(pointer)
        return .init(generation: best.generation, recoveredPrevious: best.entry.slot != pointer.active.slot)
    }

    /// The public result is read back from disk and revalidated before the
    /// atomic pointer is written. Each actor serializes its activation calls;
    /// create only one store instance per application directory.
    @discardableResult
    func activate(_ candidate: OfflineCatalogueGeneration, ifEpoch expected: UInt64? = nil) throws -> Bool {
        if let expected, expected != accessEpoch { throw Failure.clearedDuringUpdate }
        guard candidate.bytes.count <= ShellTestCatalogueTransport.maxCatalogueBytes else {
            throw CatalogueTransportError.responseTooLarge
        }
        try validate(candidate)

        let pointer: Pointer?
        do { pointer = try readPointer() }
        catch Failure.invalidPointer { pointer = nil }
        let current: (entry: Entry, generation: OfflineCatalogueGeneration)?
        do { current = try pointer.map(readBest) }
        catch Failure.cannotRecover { current = nil }
        if let latest = pointer?.active.stamp {
            if latest.identity == candidate.stamp.identity {
                guard latest == candidate.stamp else { throw Failure.conflictingGeneration }
                if current?.entry.slot == pointer?.active.slot { return false }
                // Restore the exact same published contents to the damaged slot.
            } else if candidate.stamp.publishedAt <= latest.publishedAt {
                // A fallback after local corruption does not relax the high-water mark.
                throw Failure.staleGeneration
            }
        }

        let slot = try (current?.entry.slot ?? pointer?.active.slot)?.other ?? unusedSlot()
        let target = slotURL(slot)
        try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        #if os(iOS)
        var location = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try location.setResourceValues(values)
        #endif
        #if os(iOS)
        let protection: Data.WritingOptions = [.atomic, .completeFileProtection]
        #else
        let protection: Data.WritingOptions = .atomic
        #endif
        try candidate.bytes.write(to: target, options: protection)
        let next = Entry(slot: slot, stamp: candidate.stamp)
        try validate(read(next))
        let newPointer = Pointer(active: next, previous: current?.entry)
        try JSONEncoder().encode(newPointer).write(to: pointerURL, options: protection)
        if !slot.isRecovery && current?.entry.slot.isRecovery != true {
            try? removeIfPresent(recoveryDirectory)
        }
        return true
    }

    /// Revoke visibility before removing retained files. The epoch prevents
    /// a download that started before the user cleared local data from
    /// restoring those files once its network work finishes.
    func clear() throws {
        accessEpoch &+= 1
        try removeIfPresent(pointerURL)
        try removeIfPresent(slotURL(.a))
        try removeIfPresent(slotURL(.b))
        try removeIfPresent(recoveryDirectory)
    }

    private func removeIfPresent(_ url: URL) throws {
        do { try FileManager.default.removeItem(at: url) }
        catch let error as CocoaError where isMissing(error) {}
    }

    private func isMissing(_ error: CocoaError) -> Bool {
        error.code == .fileNoSuchFile || error.code == .fileReadNoSuchFile
    }

    private func readPointer() throws -> Pointer? {
        let data: Data
        do {
            data = try readBounded(pointerURL, maximum: ShellTestCatalogueTransport.maxMetadataBytes)
        } catch let error as CocoaError where isMissing(error) {
            // FileHandle uses the generic Cocoa missing-file code on Darwin
            // and the read-specific code in swift-corelibs-foundation.
            return nil
        } catch CatalogueTransportError.responseTooLarge {
            throw Failure.invalidPointer
        }
        guard let pointer = try? JSONDecoder().decode(Pointer.self, from: data),
              pointer.active.slot != pointer.previous?.slot,
              pointer.previous.map({ $0.stamp.publishedAt < pointer.active.stamp.publishedAt }) != false
        else { throw Failure.invalidPointer }
        return pointer
    }

    private func readBest(_ pointer: Pointer) throws -> (entry: Entry, generation: OfflineCatalogueGeneration) {
        if let active = try readUsable(pointer.active) { return (pointer.active, active) }
        if let previous = pointer.previous, let generation = try readUsable(previous) { return (previous, generation) }
        throw Failure.cannotRecover
    }

    private func readUsable(_ entry: Entry) throws -> OfflineCatalogueGeneration? {
        let stored: OfflineCatalogueGeneration
        do { stored = try read(entry) }
        catch let error as CocoaError where isMissing(error) { return nil }
        catch CatalogueTransportError.responseTooLarge { return nil }
        do { try validate(stored) }
        catch { return nil }
        return stored
    }

    private func read(_ entry: Entry) throws -> OfflineCatalogueGeneration {
        let bytes = try readBounded(slotURL(entry.slot), maximum: ShellTestCatalogueTransport.maxCatalogueBytes)
        return .init(stamp: entry.stamp, bytes: bytes)
    }

    private func unusedSlot() throws -> Slot {
        for slot in [Slot.a, .b] {
            do { _ = try FileManager.default.attributesOfItem(atPath: slotURL(slot).path) }
            catch let error as CocoaError where isMissing(error) { return slot }
        }
        return .recovery()
    }

    private func slotURL(_ slot: Slot) -> URL {
        let parent = slot.isRecovery ? recoveryDirectory : directory
        return parent.appendingPathComponent("catalogue-v1-" + slot.rawValue + ".json")
    }

    private func readBounded(_ url: URL, maximum: Int) throws -> Data {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        var result = Data()
        let chunk = 256 * 1024
        while let block = try file.read(upToCount: chunk), !block.isEmpty {
            guard block.count <= maximum - result.count else { throw CatalogueTransportError.responseTooLarge }
            result.append(block)
        }
        return result
    }
}
