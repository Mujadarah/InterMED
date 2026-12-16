import CoreFoundation
import Foundation

/// Snapshot-level verification independent of the transport digest. A validated
/// envelope is not yet a catalogue: typed records and references must be
/// validated before it can enter the local data store.
struct CatalogueSnapshotEnvelope {
    enum Failure: Error, Equatable {
        case malformed, generationMismatch, countMismatch, fingerprintMismatch
    }

    static let collections: Set<String> = [
        "dataSources", "datasetVersions", "products", "activeIngredients",
        "medicationIngredients", "atcCodes", "dosageForms", "manufacturers",
        "marketingAuthorizationHolders", "regulatoryDocuments"
    ]

    static func verify(_ data: Data, manifest: NativeCatalogueManifest) throws -> [String: [[String: Any]]] {
        guard data.count <= ShellTestCatalogueTransport.maxCatalogueBytes,
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: [[String: Any]]],
              Set(root.keys) == collections,
              let versions = root["datasetVersions"], versions.count == 1,
              let version = versions.first else { throw Failure.malformed }

        guard let versionID = version["id"] as? String,
              versionID.utf8.elementsEqual(manifest.identity.utf8),
              version["dataset"] as? String == manifest.dataset,
              version["version"] as? String == manifest.version,
              version["schemaVersion"] as? String == manifest.schemaVersion,
              version["minimumClientVersion"] as? String == manifest.minimumClientVersion,
              let sourceIDs = version["sourceIds"] as? [String],
              let publishedSources = exactUniqueIDs(manifest.sourceIDs),
              exactUniqueIDs(sourceIDs) == publishedSources
        else { throw Failure.generationMismatch }

        let actualCounts = root.mapValues(\.count)
        guard let embedded = version["recordCounts"] as? [String: NSNumber],
              Set(embedded.keys) == collections,
              embedded.allSatisfy({ key, value in
                  CFGetTypeID(value) != CFBooleanGetTypeID()
                      && value.doubleValue == actualCounts[key].map(Double.init)
              }),
              manifest.recordCounts.allSatisfy({ actualCounts[$0.key] == $0.value })
        else { throw Failure.countMismatch }

        guard let fingerprint = version["checksum"] as? String,
              fingerprint == (try fingerprintOf(root)) else { throw Failure.fingerprintMismatch }
        return root
    }

    private static func exactUniqueIDs(_ ids: [String]) -> Set<Data>? {
        let exact = Set(ids.map { Data($0.utf8) })
        return exact.count == ids.count ? exact : nil
    }

    static func fingerprintOf(_ root: [String: [[String: Any]]]) throws -> String {
        var cleared = root
        cleared["datasetVersions"] = root["datasetVersions"]?.map { version in
            var copy = version
            copy["checksum"] = ""
            return copy
        }
        var state = CatalogueFingerprint()
        try state.write(cleared, depth: 0)
        return state.digest
    }
}

/// Matches domain/checksum.ts for the supported domain JSON (only integral,
/// non-negative record counts are numeric). Hashes Unicode scalar values,
/// not UTF-8 bytes or UTF-16 surrogate halves.
private struct CatalogueFingerprint {
    private var value: UInt64 = 0xcbf29ce484222325
    var digest: String {
        let hex = String(value, radix: 16)
        return String(repeating: "0", count: 16 - hex.count) + hex
    }

    private mutating func add(_ point: UInt32) {
        value = (value ^ UInt64(point)) &* 0x100000001b3
    }

    private mutating func text(_ text: String) {
        for scalar in text.unicodeScalars { add(scalar.value) }
    }

    private mutating func quoted(_ string: String) {
        add(0x22)
        for scalar in string.unicodeScalars {
            switch scalar.value {
            case 0x22: text("\\\"")
            case 0x5c: text("\\\\")
            case 8: text("\\b")
            case 9: text("\\t")
            case 10: text("\\n")
            case 12: text("\\f")
            case 13: text("\\r")
            case 0..<32:
                let hex = String(scalar.value, radix: 16)
                text("\\u" + String(repeating: "0", count: 4 - hex.count) + hex)
            default: add(scalar.value)
            }
        }
        add(0x22)
    }

    private func arrayIndex(_ key: String) -> UInt32? {
        guard let n = UInt32(key), n < UInt32.max, String(n) == key else { return nil }
        return n
    }

    mutating func write(_ item: Any, depth: Int) throws {
        guard depth <= 16 else { throw CatalogueSnapshotEnvelope.Failure.malformed }
        switch item {
        case let string as String: quoted(string)
        case let number as NSNumber:
            if CFGetTypeID(number) == CFBooleanGetTypeID() {
                text(number.boolValue ? "true" : "false")
            } else {
                let n = number.doubleValue
                guard n >= 0, n <= 9_007_199_254_740_991, n.rounded(.towardZero) == n
                else { throw CatalogueSnapshotEnvelope.Failure.malformed }
                text(String(UInt64(n)))
            }
        case let array as [Any]:
            add(0x5b)
            for (index, entry) in array.enumerated() {
                if index > 0 { add(0x2c) }
                try write(entry, depth: depth + 1)
            }
            add(0x5d)
        case let record as [String: Any]:
            // The web reader never allows prototype-name fields.
            guard !record.keys.contains("__proto__") else { throw CatalogueSnapshotEnvelope.Failure.malformed }
            let keys = record.keys.sorted { left, right in
                switch (arrayIndex(left), arrayIndex(right)) {
                case let (a?, b?): return a < b
                case (_?, nil): return true
                case (nil, _?): return false
                case (nil, nil): return left.utf16.lexicographicallyPrecedes(right.utf16)
                }
            }
            add(0x7b)
            for (index, key) in keys.enumerated() {
                if index > 0 { add(0x2c) }
                quoted(key)
                add(0x3a)
                guard let entry = record[key] else { throw CatalogueSnapshotEnvelope.Failure.malformed }
                try write(entry, depth: depth + 1)
            }
            add(0x7d)
        case is NSNull: text("null")
        default: throw CatalogueSnapshotEnvelope.Failure.malformed
        }
    }
}
