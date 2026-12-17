import Foundation

/// Source identity is literal UTF-8, not Swift String's canonical equivalence.
public struct CatalogueProductIdentity: Hashable, Sendable {
    public let rawValue: String

    public init(_ rawValue: String) { self.rawValue = rawValue }

    public static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.rawValue.utf8.elementsEqual(rhs.rawValue.utf8)
    }

    public func hash(into hasher: inout Hasher) {
        for byte in rawValue.utf8 { hasher.combine(byte) }
    }
}

/// A display-safe search projection. Never send queries or source records to a server.
public struct CatalogueSearchRecord: Sendable {
    public let productID: String
    public let commercialName: String
    public let searchText: [String]
    public let searchCodes: [String]

    public init(productID: String, commercialName: String, searchText: [String] = [], searchCodes: [String] = []) {
        self.productID = productID
        self.commercialName = commercialName
        self.searchText = searchText
        self.searchCodes = searchCodes
    }
}

public enum CatalogueMatchRank: Int, Sendable {
    case exact, prefix, partial
}

public struct CatalogueSearchMatch: Sendable {
    public let productID: String
    public let commercialName: String
    public let rank: CatalogueMatchRank
    public var identity: CatalogueProductIdentity { .init(productID) }
}

public struct CatalogueSearchResults: Sendable {
    public let matches: [CatalogueSearchMatch]
    public let total: Int
    public var truncated: Bool { matches.count < total }
}

public enum CatalogueSearchError: Error, Equatable {
    case invalidIdentity, duplicateIdentity
}

public struct CatalogueSearchIndex: Sendable {
    private struct Entry: Sendable {
        let id: String
        let name: String
        let sortKey: String
        let text: [String]
        let codes: [String]

        func rank(for query: String) -> CatalogueMatchRank? {
            var rank: CatalogueMatchRank?
            for term in text {
                guard let match = term.range(of: query, options: .literal) else { continue }
                if term.utf16.elementsEqual(query.utf16) { return .exact }
                if match.lowerBound == term.startIndex { rank = .prefix }
                else if rank == nil { rank = .partial }
            }
            for code in codes where code.utf16.starts(with: query.utf16) {
                if code.utf16.elementsEqual(query.utf16) { return .exact }
                rank = .prefix
            }
            return rank
        }
    }

    private let entries: [Entry]

    public init(_ records: [CatalogueSearchRecord]) throws {
        var ids = Set<CatalogueProductIdentity>()
        let records = try records.map { record in
            guard !record.productID.isEmpty, !Self.normalize(record.commercialName).isEmpty else {
                throw CatalogueSearchError.invalidIdentity
            }
            guard ids.insert(.init(record.productID)).inserted else { throw CatalogueSearchError.duplicateIdentity }
            return Entry(
                id: record.productID,
                name: record.commercialName,
                sortKey: Self.normalize(record.commercialName),
                text: Self.uniqueTerms([record.commercialName] + record.searchText),
                codes: Self.uniqueTerms(record.searchCodes)
            )
        }
        // Match the web client's JavaScript lexicographic UTF-16 ordering.
        entries = records.sorted {
            if !$0.sortKey.utf16.elementsEqual($1.sortKey.utf16) {
                return $0.sortKey.utf16.lexicographicallyPrecedes($1.sortKey.utf16)
            }
            return $0.id.utf16.lexicographicallyPrecedes($1.id.utf16)
        }
    }

    /// Keep a bounded visible list while counting every matching candidate.
    public func search(_ query: String, limit: Int = 50) -> CatalogueSearchResults {
        let query = Self.normalize(query)
        guard !query.isEmpty else { return CatalogueSearchResults(matches: [], total: 0) }
        let limit = min(50, max(0, limit))
        var buckets: [[CatalogueSearchMatch]] = [[], [], []]
        var total = 0
        for (index, entry) in entries.enumerated() {
            if index.isMultiple(of: 64), Task.isCancelled {
                return CatalogueSearchResults(matches: [], total: 0)
            }
            guard let rank = entry.rank(for: query) else { continue }
            total += 1
            if buckets[rank.rawValue].count < limit {
                buckets[rank.rawValue].append(.init(productID: entry.id, commercialName: entry.name, rank: rank))
            }
        }
        return CatalogueSearchResults(matches: Array(buckets.joined().prefix(limit)), total: total)
    }

    /// Same Romanian folding as the web contract. Never use as display text.
    public static func normalize(_ value: String) -> String {
        let scalars = value.decomposedStringWithCanonicalMapping.unicodeScalars
        let folded = String(String.UnicodeScalarView(scalars.filter { !(0x0300...0x036f).contains($0.value) }))
        return folded.lowercased().unicodeScalars
            .split(whereSeparator: { scalar in
                switch scalar.value {
                case 0x0009...0x000d, 0x0020, 0x00a0, 0x1680, 0x2000...0x200a,
                    0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff: true
                default: false
                }
            })
            .map { String(String.UnicodeScalarView($0)) }
            .joined(separator: " ")
    }

    private static func uniqueTerms(_ values: [String]) -> [String] {
        var seen = Set<String>()
        return values.map(normalize).filter { !$0.isEmpty && seen.insert($0).inserted }
    }
}

public enum CatalogueRowReferences {
    public struct Row: Sendable {
        public let productID: String
        public let visibleText: [String]
        public let sourceReference: String?

        public init(productID: String, visibleText: [String], sourceReference: String?) {
            self.productID = productID
            self.visibleText = visibleText
            self.sourceReference = sourceReference
        }
    }

    public struct Label: Equatable, Sendable {
        public let source: String?
        public let exact: String?
    }

    public static func labels(_ rows: [Row]) -> [Label] {
        struct VisibleKey: Hashable {
            let text: [String]
            let source: String?
        }
        let visibleCounts = Dictionary(grouping: rows, by: \.visibleText).mapValues(\.count)
        let keys = rows.map { row in
            let reference = row.sourceReference.flatMap {
                $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0
            }
            return VisibleKey(text: row.visibleText,
                              source: visibleCounts[row.visibleText, default: 0] > 1 ? reference : nil)
        }
        let referenceCounts = Dictionary(grouping: keys, by: { $0 }).mapValues(\.count)
        return zip(rows, keys).map { row, key in
            guard visibleCounts[key.text, default: 0] > 1 else { return Label(source: nil, exact: nil) }
            let needsExact = key.source == nil || referenceCounts[key, default: 0] > 1
            return Label(source: key.source, exact: needsExact ? readableID(row.productID) : nil)
        }
    }

    private static func readableID(_ id: String) -> String {
        id.unicodeScalars.map { scalar in
            switch scalar.value {
            case 0x20...0x7e where scalar.value != 0x5c: return String(scalar)
            case 0x5c: return "\\\\"
            default: return "\\u{" + String(scalar.value, radix: 16, uppercase: true) + "}"
            }
        }.joined()
    }
}
