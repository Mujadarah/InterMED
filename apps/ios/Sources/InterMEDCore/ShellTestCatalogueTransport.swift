import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum CatalogueTransportError: Error, Equatable, Sendable {
    case responseTooLarge, invalidResponse, noPublishedVersion, noBundle,
         incompatibleClient, mismatchedVersion, unsupportedContent, invalidFileID
}

public struct NativeCatalogueManifest: Codable, Equatable, Sendable {
    public let dataset: String
    public let schemaVersion: String
    public let minimumClientVersion: String
    public let identity: String
    public let version: String
    public let sourceIDs: [String]
    public let publicationDate: String?
    public let upstreamPublicationDate: String?
    public let importedAt: String
    public let checksum: String
    public let recordCounts: [String: Int]
    public let coverage: String
    public let rightsApprovalReference: String
    public let clinicalReviewReference: String

    fileprivate init(row: VersionRow, counts: [String: Int]) {
        dataset = row.dataset
        schemaVersion = row.schemaVersion
        minimumClientVersion = row.minimumClientVersion
        identity = row.datasetVersionId ?? row.id
        version = row.version
        sourceIDs = row.sourceIds
        publicationDate = row.publishedAt
        upstreamPublicationDate = row.upstreamPublishedAt
        importedAt = row.importedAt
        checksum = row.checksum
        recordCounts = counts
        coverage = row.coverage
        rightsApprovalReference = row.rightsApprovalReference
        clinicalReviewReference = row.clinicalReviewReference
    }
}

public struct NativeCatalogueDescriptor: Sendable {
    public let versionID: String
    public let contentType: String
    public let byteSize: Int
    public let checksum: String
    fileprivate let fileID: String

    fileprivate init(row: BundleRow) {
        versionID = row.datasetVersionId
        contentType = row.contentType
        byteSize = row.byteSize.value
        checksum = row.checksum
        fileID = row.fileId
    }
}

/// Read-only transport contract for the existing Shell Test publication only.
/// No key, authentication session, secrets, write routes or arbitrary host.
public struct ShellTestCatalogueTransport: Sendable {
    public static let maxMetadataBytes = 1_048_576
    public static let maxCompressedBytes = 8 * 1_048_576
    public static let maxCatalogueBytes = 64 * 1_048_576
    public static let catalogueSchema = "medication-catalogue-1"
    private static let endpoint = "https://fra.cloud.appwrite.io/v1"
    private static let project = "6ac4b25b0012379cf3d0"
    private static let dataset = "anmdmr"
    private static let allowedCounts: Set<String> = [
        "dataSources", "datasetVersions", "products", "activeIngredients",
        "medicationIngredients", "atcCodes", "dosageForms", "manufacturers",
        "marketingAuthorizationHolders", "regulatoryDocuments"
    ]

    public init() {}

    public func manifestRequest(identities: [String]) throws -> URLRequest {
        guard !identities.isEmpty, identities.count <= 4, identities.allSatisfy(Self.validVersionID)
        else { throw CatalogueTransportError.invalidResponse }
        return try rowsRequest("dataset-versions", [
            .init(method: "equal", attribute: "dataset", values: [Self.dataset]),
            .init(method: "equal", attribute: "status", values: ["published"]),
            .init(method: "equal", attribute: "datasetVersionId", values: identities),
            .init(method: "orderDesc", attribute: "publishedAt"),
            .init(method: "limit", integerValues: [1])
        ])
    }

    public func descriptorRequest(for manifest: NativeCatalogueManifest) throws -> URLRequest {
        try rowsRequest("dataset-bundles", [
            .init(method: "equal", attribute: "datasetVersionId", values: [manifest.identity]),
            .init(method: "limit", integerValues: [1])
        ])
    }

    public func bundleRequest(for descriptor: NativeCatalogueDescriptor) throws -> URLRequest {
        guard Self.validResourceID(descriptor.fileID) else { throw CatalogueTransportError.invalidFileID }
        return try request(path: "/storage/buckets/published-datasets/files/" + descriptor.fileID + "/view",
                           encodedQuery: "project=" + Self.project)
    }

    public func decodeManifest(_ data: Data) throws -> NativeCatalogueManifest {
        let listing: Listing<VersionRow> = try decodeMetadata(data)
        guard listing.rows.count <= 1 else { throw CatalogueTransportError.invalidResponse }
        guard let row = listing.rows.first else { throw CatalogueTransportError.noPublishedVersion }
        guard row.dataset == Self.dataset, row.status == "published",
              Self.validVersionID(row.datasetVersionId ?? row.id), Self.provided(row.version),
              Self.provided(row.importedAt), Self.validChecksum(row.checksum),
              !row.sourceIds.isEmpty, row.sourceIds.allSatisfy(Self.provided),
              Self.provided(row.coverage), Self.provided(row.rightsApprovalReference),
              Self.provided(row.clinicalReviewReference) else { throw CatalogueTransportError.invalidResponse }

        // Match the web client's currently supported v1 bundle and client gate.
        guard row.schemaVersion == Self.catalogueSchema,
              Self.supportsMinimum(row.minimumClientVersion) else { throw CatalogueTransportError.incompatibleClient }

        guard let counts = try? JSONDecoder().decode([String: Int].self, from: Data(row.recordCounts.utf8)),
              let products = counts["products"], products > 0,
              counts.allSatisfy({ Self.allowedCounts.contains($0.key) && $0.value >= 0 })
        else { throw CatalogueTransportError.invalidResponse }
        return NativeCatalogueManifest(row: row, counts: counts)
    }

    public func decodeDescriptor(_ data: Data, manifest: NativeCatalogueManifest) throws -> NativeCatalogueDescriptor {
        let listing: Listing<BundleRow> = try decodeMetadata(data)
        guard listing.rows.count <= 1 else { throw CatalogueTransportError.invalidResponse }
        guard let row = listing.rows.first else { throw CatalogueTransportError.noBundle }
        guard row.datasetVersionId == manifest.identity else { throw CatalogueTransportError.mismatchedVersion }
        guard Self.validResourceID(row.fileId) else { throw CatalogueTransportError.invalidFileID }
        let maxBytes: Int
        switch row.contentType {
        case "application/gzip": maxBytes = Self.maxCompressedBytes
        case "application/json": maxBytes = Self.maxCatalogueBytes
        default: throw CatalogueTransportError.unsupportedContent
        }
        guard row.byteSize.value > 0, row.byteSize.value <= maxBytes else { throw CatalogueTransportError.responseTooLarge }
        guard Self.provided(row.id), Self.provided(row.fileName), Self.validChecksum(row.checksum)
        else { throw CatalogueTransportError.invalidResponse }
        if row.contentType == "application/json", row.checksum != manifest.checksum {
            throw CatalogueTransportError.invalidResponse
        }
        return NativeCatalogueDescriptor(row: row)
    }

    private func decodeMetadata<T: Decodable>(_ data: Data) throws -> T {
        guard data.count <= Self.maxMetadataBytes else { throw CatalogueTransportError.responseTooLarge }
        guard let parsed = try? JSONDecoder().decode(T.self, from: data) else { throw CatalogueTransportError.invalidResponse }
        return parsed
    }

    private func rowsRequest(_ table: String, _ queries: [ServerQuery]) throws -> URLRequest {
        let pairs = try queries.enumerated().map { index, query in
            let json = String(decoding: try JSONEncoder().encode(query), as: UTF8.self)
            let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZ" + "abcdefghijklmnopqrstuvwxyz" + "0123456789-._~")
            guard let value = json.addingPercentEncoding(withAllowedCharacters: allowed)
            else { throw CatalogueTransportError.invalidResponse }
            return "queries%5B" + String(index) + "%5D=" + value
        }
        return try request(path: "/tablesdb/intermed-datasets/tables/" + table + "/rows",
                           encodedQuery: pairs.joined(separator: "&"))
    }

    private func request(path: String, encodedQuery: String) throws -> URLRequest {
        guard let url = URL(string: Self.endpoint + path + "?" + encodedQuery) else {
            throw CatalogueTransportError.invalidResponse
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue(Self.project, forHTTPHeaderField: "X-Appwrite-Project")
        return request
    }

    private static func provided(_ value: String) -> Bool {
        !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    static func validChecksum(_ checksum: String) -> Bool {
        checksum.hasPrefix("sha256:") && checksum.utf8.count == 71 &&
            checksum.utf8.dropFirst(7).allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    private static func validResourceID(_ id: String) -> Bool {
        func alphaNumeric(_ byte: UInt8) -> Bool {
            (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte)
        }
        guard let first = id.utf8.first, alphaNumeric(first), id.utf8.count <= 36,
              !id.contains("..") else { return false }
        return id.utf8.dropFirst().allSatisfy { alphaNumeric($0) || [45, 46, 95].contains($0) }
    }

    private static func validVersionID(_ value: String) -> Bool {
        let pieces = value.split(separator: "\u{1f}", omittingEmptySubsequences: false)
        return value.utf16.count <= 512 && pieces.count == 3 && pieces[0] == "dv" &&
            pieces.dropFirst().allSatisfy { piece in
                !piece.isEmpty && piece.trimmingCharacters(in: .whitespacesAndNewlines) == piece
                    && piece.unicodeScalars.allSatisfy { $0.value > 0x1f && $0.value != 0x7f }
            }
    }

    private static func supportsMinimum(_ version: String) -> Bool {
        let parts = version.split(separator: ".", omittingEmptySubsequences: false)
        return parts.count == 3 && parts.allSatisfy { !$0.isEmpty && $0.utf8.allSatisfy { $0 == 48 } }
    }
}

private struct Listing<Row: Decodable>: Decodable {
    let rows: [Row]
}

private struct ServerQuery: Encodable {
    let method: String
    var attribute: String? = nil
    var values: [String]? = nil
    var integerValues: [Int]? = nil

    enum CodingKeys: String, CodingKey { case method, attribute, values }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(method, forKey: .method)
        try container.encodeIfPresent(attribute, forKey: .attribute)
        if let integerValues { try container.encode(integerValues, forKey: .values) }
        else { try container.encodeIfPresent(values, forKey: .values) }
    }
}

fileprivate struct VersionRow: Decodable {
    let id: String
    let datasetVersionId: String?
    let dataset, version: String
    let sourceIds: [String]
    let publishedAt, upstreamPublishedAt: String?
    let importedAt, checksum, schemaVersion, minimumClientVersion, recordCounts, status: String
    let coverage, rightsApprovalReference, clinicalReviewReference: String

    enum CodingKeys: String, CodingKey {
        case id = "$id"
        case datasetVersionId, dataset, version, sourceIds, publishedAt, upstreamPublishedAt,
             importedAt, checksum, schemaVersion, minimumClientVersion, recordCounts, status,
             coverage, rightsApprovalReference, clinicalReviewReference
    }
}

fileprivate struct BundleRow: Decodable {
    let id, datasetVersionId, fileId, fileName, contentType, checksum: String
    let byteSize: ByteSize

    enum CodingKeys: String, CodingKey {
        case id = "$id"
        case datasetVersionId, fileId, fileName, contentType, checksum, byteSize
    }

    struct ByteSize: Decodable {
        let value: Int

        init(from decoder: Decoder) throws {
            let item = try decoder.singleValueContainer()
            if let number = try? item.decode(Int.self) { value = number; return }
            if let string = try? item.decode(String.self),
               !string.isEmpty, string.utf8.allSatisfy({ (48...57).contains($0) }),
               let number = Int(string) { value = number; return }
            throw CatalogueTransportError.invalidResponse
        }
    }
}
