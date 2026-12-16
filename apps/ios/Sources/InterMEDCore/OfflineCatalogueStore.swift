import Foundation

/// A generation reference bound to exact bytes by the caller's verifier.
/// The store does not decide which source or use is authorized.
struct OfflineCatalogueStamp: Codable, Equatable, Sendable {
    let identity: String
    let checksum: String
    let publishedAt: Date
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
        case staleGeneration, conflictingGeneration, invalidPointer, cannotRecover
    }

    private enum Slot: String, Codable {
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
    private var pointerURL: URL { directory.appendingPathComponent("active-v1.json") }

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
    func activate(_ candidate: OfflineCatalogueGeneration) throws -> Bool {
        guard candidate.bytes.count <= ShellTestCatalogueTransport.maxCatalogueBytes else {
            throw CatalogueTransportError.responseTooLarge
        }
        try validate(candidate)

        let pointer = try readPointer()
        let current = try pointer.map(readBest)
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

        let slot = current?.entry.slot.other ?? .a
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        #if os(iOS)
        var location = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try location.setResourceValues(values)
        #endif
        try candidate.bytes.write(to: slotURL(slot), options: .atomic)
        let next = Entry(slot: slot, stamp: candidate.stamp)
        _ = try read(next)
        let newPointer = Pointer(active: next, previous: current?.entry)
        try JSONEncoder().encode(newPointer).write(to: pointerURL, options: .atomic)
        return true
    }

    private func readPointer() throws -> Pointer? {
        let data: Data
        do {
            data = try readBounded(pointerURL, maximum: ShellTestCatalogueTransport.maxMetadataBytes)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
            // FileHandle uses the generic Cocoa missing-file code on Darwin
            // and the read-specific code in swift-corelibs-foundation.
            return nil
        }
        guard let pointer = try? JSONDecoder().decode(Pointer.self, from: data),
              pointer.active.slot != pointer.previous?.slot,
              pointer.previous.map({ $0.stamp.publishedAt < pointer.active.stamp.publishedAt }) != false
        else { throw Failure.invalidPointer }
        return pointer
    }

    private func readBest(_ pointer: Pointer) throws -> (entry: Entry, generation: OfflineCatalogueGeneration) {
        if let active = try? read(pointer.active) { return (pointer.active, active) }
        if let previous = pointer.previous, let generation = try? read(previous) { return (previous, generation) }
        throw Failure.cannotRecover
    }

    private func read(_ entry: Entry) throws -> OfflineCatalogueGeneration {
        let bytes = try readBounded(slotURL(entry.slot), maximum: ShellTestCatalogueTransport.maxCatalogueBytes)
        let stored = OfflineCatalogueGeneration(stamp: entry.stamp, bytes: bytes)
        try validate(stored)
        return stored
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
