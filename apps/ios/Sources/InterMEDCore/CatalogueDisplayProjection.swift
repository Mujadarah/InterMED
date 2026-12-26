import Foundation

/// Source states remain distinct in the app. In particular, "unknown" is not
/// rewritten as a value and "missing" is not recovered from another source.
public enum CatalogueDisplayField: Equatable, Sendable {
    case present(String)
    case missing
    case unknown(reason: String)

    public var value: String? {
        if case .present(let value) = self { return value }
        return nil
    }
}

public struct CatalogueIngredientDetail: Equatable, Sendable {
    public enum Mapping: String, Equatable, Sendable { case confirmed, unresolved }
    public enum QualityNote: Equatable, Sendable { case invalidUnit, ambiguousDecimal }
    public let id: String
    public let sourceText: String
    public let mapping: Mapping
    public let preferredName: String?
    public let dci: CatalogueDisplayField
    public let strength: CatalogueDisplayField
    public let qualityNotes: [QualityNote]

    public var identity: CatalogueProductIdentity { .init(id) }

    public init(id: String, sourceText: String, mapping: Mapping, preferredName: String?,
                dci: CatalogueDisplayField, strength: CatalogueDisplayField, qualityNotes: [QualityNote] = []) {
        self.id = id
        self.sourceText = sourceText
        self.mapping = mapping
        self.preferredName = preferredName
        self.dci = mapping == .confirmed ? dci : .missing
        self.strength = strength
        self.qualityNotes = qualityNotes
    }
}

public struct CatalogueRegulatoryDocumentDetail: Equatable, Sendable {
    public enum LinkState: Equatable, Sendable { case missing, invalid, notEnabled }
    public let id: String
    public let type: String
    public let title: CatalogueDisplayField
    public let language: CatalogueDisplayField
    public let version: CatalogueDisplayField
    public let publishedAt: CatalogueDisplayField
    public let retrievedAt: CatalogueDisplayField
    public let lastCheckedAt: String
    public let sourceName: String
    public let sourceVersion: String
    public let cacheRightsStatus: String
    public let hasCachedReference: Bool
    public let linkState: LinkState
    public var identity: CatalogueProductIdentity { .init(id) }

    public init(id: String, type: String, title: CatalogueDisplayField, language: CatalogueDisplayField,
                version: CatalogueDisplayField, publishedAt: CatalogueDisplayField, retrievedAt: CatalogueDisplayField,
                lastCheckedAt: String, sourceName: String, sourceVersion: String,
                cacheRightsStatus: String, hasCachedReference: Bool, linkState: LinkState) {
        self.id = id
        self.type = type
        self.title = title
        self.language = language
        self.version = version
        self.publishedAt = publishedAt
        self.retrievedAt = retrievedAt
        self.lastCheckedAt = lastCheckedAt
        self.sourceName = sourceName
        self.sourceVersion = sourceVersion
        self.cacheRightsStatus = cacheRightsStatus
        self.hasCachedReference = hasCachedReference
        self.linkState = linkState
    }
}

public struct CatalogueDisplayRecord: Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let originalDCI: CatalogueDisplayField
    public let strength: CatalogueDisplayField
    public let form: CatalogueDisplayField
    public let cim: CatalogueDisplayField
    public let route: CatalogueDisplayField
    public let pack: CatalogueDisplayField
    public let authorizationNumber: CatalogueDisplayField
    public let authorizationDate: CatalogueDisplayField
    public let authorizationStatus: CatalogueDisplayField
    public let authorizationHolder: CatalogueDisplayField
    public let ingredientNames: [String]
    public let linkedIngredients: [CatalogueIngredientDetail]
    public let atcCodes: [String]
    public let manufacturers: [String]
    public let regulatoryDocuments: [CatalogueRegulatoryDocumentDetail]
    public let sourceName: String
    public let sourceVersion: String
    public let sourceRecordKey: String
    public let datasetVersionID: String
    public let status: String

    var searchRecord: CatalogueSearchRecord {
        .init(productID: id, commercialName: name,
              searchText: [originalDCI.value].compactMap { $0 } + ingredientNames + manufacturers,
              searchCodes: [cim.value].compactMap { $0 } + atcCodes,
              substanceText: [originalDCI.value].compactMap { $0 } + ingredientNames,
              activeSubstance: originalDCI.value, strength: strength.value, form: form.value)
    }
}

/// Projection requires the same checked shape and relationships used in the
/// downloader. It does not grant stored or shown use of the catalogue.
struct CatalogueDisplayProjection: Sendable {
    let catalogueIndex: CatalogueSearchIndex
    private let recordsByID: [Data: CatalogueDisplayRecord]

    init(validatedSnapshot snapshot: [String: [[String: Any]]]) throws {
        var rows: [CatalogueDisplayRecord] = []
        let sources = Self.keyed(snapshot["dataSources", default: []], "name")
        let forms = Self.keyed(snapshot["dosageForms", default: []], "originalSourceText")
        let atc = Self.keyed(snapshot["atcCodes", default: []], "code")
        let manufacturers = Self.keyed(snapshot["manufacturers", default: []], "name")
        let holders = Self.keyed(snapshot["marketingAuthorizationHolders", default: []], "name")
        let ingredients = Self.keyed(snapshot["activeIngredients", default: []], "preferredName")
        var ingredientDCI: [Data: CatalogueDisplayField] = [:]
        for ingredient in snapshot["activeIngredients", default: []] {
            if let id = ingredient["id"] as? String {
                ingredientDCI[Data(id.utf8)] = try Self.field(ingredient["dci"])
            }
        }
        var productIngredients: [Data: [String]] = [:]
        var linkedIngredients: [Data: [CatalogueIngredientDetail]] = [:]
        for link in snapshot["medicationIngredients", default: []] {
            guard let productID = link["productId"] as? String,
                  let sourceText = link["sourceIngredientText"] as? String,
                  let id = link["id"] as? String,
                  let mappingValue = link["mappingStatus"] as? String,
                  let mapping = CatalogueIngredientDetail.Mapping(rawValue: mappingValue)
            else { throw CatalogueSnapshotReferences.Failure.missingReference }
            let productKey = Data(productID.utf8)
            if !sourceText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                productIngredients[productKey, default: []].append(sourceText)
            }
            var preferredName: String?
            var dci: CatalogueDisplayField = .missing
            if let ingredientID = try Self.field(link["ingredientId"]).value {
                let key = Data(ingredientID.utf8)
                guard let preferred = ingredients[key] else { throw CatalogueSnapshotReferences.Failure.missingReference }
                productIngredients[productKey, default: []].append(preferred)
                preferredName = preferred
                dci = ingredientDCI[key] ?? .missing
                if let name = dci.value { productIngredients[productKey, default: []].append(name) }
            }
            var notes: [CatalogueIngredientDetail.QualityNote] = []
            if ["strengthUnit", "denominatorUnit"].contains(where: {
                (link[$0] as? [String: Any])?["status"] as? String == "invalid"
            }) { notes.append(.invalidUnit) }
            let normalizations = try ["strengthValueNormalized", "denominatorValueNormalized"].map { try Self.field(link[$0]) }
            if normalizations.contains(.unknown(reason: "ambiguous-decimal")) { notes.append(.ambiguousDecimal) }
            linkedIngredients[productKey, default: []].append(.init(
                id: id, sourceText: sourceText, mapping: mapping, preferredName: preferredName,
                dci: dci, strength: try Self.field(link["strengthOriginalText"]), qualityNotes: notes
            ))
        }
        var documents: [Data: (owner: Data, detail: CatalogueRegulatoryDocumentDetail)] = [:]
        for document in snapshot["regulatoryDocuments", default: []] {
            guard let id = document["id"] as? String, let owner = document["productId"] as? String,
                  let type = document["type"] as? String, let url = document["url"] as? String,
                  let checked = document["lastCheckedAt"] as? String,
                  let sourceID = document["sourceId"] as? String, let source = sources[Data(sourceID.utf8)],
                  let sourceVersion = document["sourceVersion"] as? String,
                  let cacheRights = document["cacheRightsStatus"] as? String else {
                throw CatalogueSnapshotReferences.Failure.malformedIdentity
            }
            let cachedReference = try Self.field(document["cachedContentReference"]).value
            let detail = CatalogueRegulatoryDocumentDetail(
                id: id, type: type, title: try Self.field(document["title"]),
                language: try Self.field(document["language"]),
                version: try Self.field(document["documentVersion"]),
                publishedAt: try Self.field(document["publishedAt"]),
                retrievedAt: try Self.field(document["retrievedAt"]), lastCheckedAt: checked,
                sourceName: source, sourceVersion: sourceVersion, cacheRightsStatus: cacheRights,
                hasCachedReference: cachedReference?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false,
                linkState: Self.documentLinkState(url)
            )
            guard documents.updateValue((Data(owner.utf8), detail), forKey: Data(id.utf8)) == nil else {
                throw CatalogueSnapshotReferences.Failure.duplicateIdentity
            }
        }
        for record in snapshot["products", default: []] {
            guard let id = record["id"] as? String,
                  let name = record["commercialName"] as? String,
                  let sourceID = record["sourceId"] as? String,
                  let sourceName = sources[Data(sourceID.utf8)],
                  let sourceVersion = record["sourceVersion"] as? String,
                  let sourceRecordKey = record["sourceProductId"] as? String,
                  let version = record["datasetVersionId"] as? String,
                  let status = record["status"] as? String else {
                throw CatalogueSnapshotReferences.Failure.missingReference
            }
            let form = try Self.referenceLabel(record["dosageFormId"], in: forms)
            let holder = try Self.referenceLabel(record["marketingAuthorizationHolderId"], in: holders)

            guard let documentIDs = record["regulatoryDocumentIds"] as? [String] else {
                throw CatalogueSnapshotReferences.Failure.missingReference
            }
            let productDocuments = try documentIDs.map { documentID in
                guard let document = documents[Data(documentID.utf8)] else {
                    throw CatalogueSnapshotReferences.Failure.missingReference
                }
                guard document.owner == Data(id.utf8) else {
                    throw CatalogueSnapshotReferences.Failure.wrongDocumentOwner
                }
                return document.detail
            }
            let result = try CatalogueDisplayRecord(
                id: id, name: name, originalDCI: Self.field(record["originalDciText"]),
                strength: Self.field(record["strengthText"]), form: form, cim: Self.field(record["cim"]),
                route: Self.field(record["route"]), pack: Self.field(record["presentationOrPackDescription"]),
                authorizationNumber: Self.field(record["authorizationNumber"]),
                authorizationDate: Self.field(record["authorizationDate"]),
                authorizationStatus: Self.field(record["authorizationStatus"]), authorizationHolder: holder,
                ingredientNames: productIngredients[Data(id.utf8), default: []],
                linkedIngredients: linkedIngredients[Data(id.utf8), default: []],
                atcCodes: Self.labels(record["atcCodeIds"], in: atc),
                manufacturers: Self.labels(record["manufacturerIds"], in: manufacturers),
                regulatoryDocuments: productDocuments,
                sourceName: sourceName, sourceVersion: sourceVersion, sourceRecordKey: sourceRecordKey,
                datasetVersionID: version, status: status
            )
            rows.append(result)
        }
        catalogueIndex = try CatalogueSearchIndex(rows.map(\.searchRecord))
        var byID: [Data: CatalogueDisplayRecord] = [:]
        for record in rows {
            guard byID.updateValue(record, forKey: Data(record.id.utf8)) == nil else {
                throw CatalogueSnapshotReferences.Failure.duplicateIdentity
            }
        }
        recordsByID = byID
    }

    /// Return the verbatim record and status; status is not inferred from search.
    func record(id: String) -> CatalogueDisplayRecord? { recordsByID[Data(id.utf8)] }

    private static func keyed(_ rows: [[String: Any]], _ label: String) -> [Data: String] {
        var result: [Data: String] = [:]
        for row in rows {
            if let id = row["id"] as? String, let value = row[label] as? String {
                result[Data(id.utf8)] = value
            }
        }
        return result
    }

    private static func labels(_ links: Any?, in lookup: [Data: String]) throws -> [String] {
        guard let ids = links as? [String] else { throw CatalogueSnapshotReferences.Failure.missingReference }
        return try ids.map { id in
            guard let value = lookup[Data(id.utf8)] else { throw CatalogueSnapshotReferences.Failure.missingReference }
            return value
        }
    }

    private static func referenceLabel(_ object: Any?, in lookup: [Data: String]) throws -> CatalogueDisplayField {
        let field = try field(object)
        if case .present(let id) = field {
            guard let label = lookup[Data(id.utf8)] else { throw CatalogueSnapshotReferences.Failure.missingReference }
            return .present(label)
        }
        return field
    }

    private static func documentLinkState(_ source: String) -> CatalogueRegulatoryDocumentDetail.LinkState {
        let trimmed = source.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return .missing }
        guard !trimmed.unicodeScalars.contains(where: CharacterSet.whitespacesAndNewlines.union(.controlCharacters).contains),
              let parts = URLComponents(string: trimmed), let scheme = parts.scheme?.lowercased(),
              ["http", "https"].contains(scheme), let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.url != nil else { return .invalid }
        return .notEnabled // Syntax cannot establish rights; never hand a URL to the UI.
    }

    private static func field(_ object: Any?) throws -> CatalogueDisplayField {
        if let row = object as? [String: Any], let status = row["status"] as? String {
            switch status {
            case "present":
                if let value = row["value"] as? String { return .present(value) }
            case "unknown":
                if let reason = row["reason"] as? String { return .unknown(reason: reason) }
            case "missing": return .missing
            default: break
            }
        }
        throw CatalogueSnapshotReferences.Failure.malformedIdentity
    }
}
