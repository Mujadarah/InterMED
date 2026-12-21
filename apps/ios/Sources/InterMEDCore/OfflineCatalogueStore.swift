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

    private enum Slot: String, Codable, CaseIterable {
        case a, b
        var other: Self { self == .a ? .b : .a }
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

    init(directory: URL, validate: @escaping @Sendable (OfflineCatalogueGeneration) throws -> Void) {
        self.directory = directory
        self.validate = validate
    }

    func current() throws -> OfflineCatalogueRead? {
        let validate = self.validate
        guard let result = try current(validating: { generation in
            try validate(generation)
            return generation
        }) else { return nil }
        return .init(generation: result.value, recoveredPrevious: result.recoveredPrevious)
    }

    /// The caller supplies its complete verifier and gets its typed result,
    /// not raw bytes that it would need to validate a second time.
    func current<Value: Sendable>(
        validating verify: @Sendable (OfflineCatalogueGeneration) throws -> Value
    ) throws -> (value: Value, recoveredPrevious: Bool)? {
        guard let pointer = try readPointer() else { return nil }
        let best = try readBest(pointer, validating: verify)
        return (best.value, best.entry.slot != pointer.active.slot)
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

        let pointer = try readPointer()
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

        let slot = (current?.entry.slot ?? pointer?.active.slot)?.other ?? .a
        let target = slotURL(slot)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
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
            for slot in Slot.allCases {
                do { _ = try FileManager.default.attributesOfItem(atPath: slotURL(slot).path) }
                catch let error as CocoaError where isMissing(error) { continue }
                throw Failure.invalidPointer
            }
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
        let best = try readBest(pointer, validating: { generation in
            try validate(generation)
            return generation
        })
        return (best.entry, best.value)
    }

    private func readBest<Value>(_ pointer: Pointer, validating verify: (OfflineCatalogueGeneration) throws -> Value)
        throws -> (entry: Entry, value: Value) {
        if let active = try readUsable(pointer.active, validating: verify) { return (pointer.active, active) }
        if let previous = pointer.previous, let value = try readUsable(previous, validating: verify) {
            return (previous, value)
        }
        throw Failure.cannotRecover
    }

    private func readUsable<Value>(_ entry: Entry, validating verify: (OfflineCatalogueGeneration) throws -> Value)
        throws -> Value? {
        let stored: OfflineCatalogueGeneration
        do { stored = try read(entry) }
        catch let error as CocoaError where isMissing(error) { return nil }
        catch CatalogueTransportError.responseTooLarge { return nil }
        do { return try verify(stored) }
        catch { return nil }
    }

    private func read(_ entry: Entry) throws -> OfflineCatalogueGeneration {
        let bytes = try readBounded(slotURL(entry.slot), maximum: ShellTestCatalogueTransport.maxCatalogueBytes)
        return .init(stamp: entry.stamp, bytes: bytes)
    }

    private func slotURL(_ slot: Slot) -> URL {
        directory.appendingPathComponent("catalogue-v1-" + slot.rawValue + ".json")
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
