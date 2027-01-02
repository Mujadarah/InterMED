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

public enum DocumentLinkUnavailableReason: String, Equatable, Sendable {
    case missingEvidence = "missing-evidence"
    case unsupportedVersion = "unsupported-version"
    case unsupportedTarget = "unsupported-target"
    case malformedURL = "malformed-url"
    case unsafeURL = "unsafe-url"
    case documentMismatch = "document-mismatch"
    case missingProductIdentity = "missing-product-identity"
    case productIdentityMismatch = "product-identity-mismatch"
    case duplicateProductIdentity = "duplicate-product-identity"
    case approvalMissing = "approval-missing"
    case approvalMalformed = "approval-malformed"
    case approvalScopeMismatch = "approval-scope-mismatch"
    case approvalNotActive = "approval-not-active"
    case approvalExpired = "approval-expired"
    case verificationMissing = "verification-missing"
    case verificationMalformed = "verification-malformed"
    case verificationStale = "verification-stale"
    case invalidClock = "invalid-clock"
    case ambiguousDocument = "ambiguous-document"
}

public enum CatalogueDocumentDirectLinkResolution: Equatable, Sendable {
    case verifiedAuthorized(url: URL, approvalReference: String, approvalScope: String,
                            approvalExpiresAt: Date, freshnessExpiresAt: Date)
    case unavailable(reason: DocumentLinkUnavailableReason)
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
    public let directLinkResolution: CatalogueDocumentDirectLinkResolution
    public var identity: CatalogueProductIdentity { .init(id) }

    public init(id: String, type: String, title: CatalogueDisplayField, language: CatalogueDisplayField,
                version: CatalogueDisplayField, publishedAt: CatalogueDisplayField, retrievedAt: CatalogueDisplayField,
                lastCheckedAt: String, sourceName: String, sourceVersion: String,
                cacheRightsStatus: String, hasCachedReference: Bool, linkState: LinkState,
                directLinkResolution: CatalogueDocumentDirectLinkResolution = .unavailable(reason: .missingEvidence)) {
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
        self.directLinkResolution = directLinkResolution
    }

    func resolvingDirectLink(_ resolution: CatalogueDocumentDirectLinkResolution) -> Self {
        .init(id: id, type: type, title: title, language: language, version: version,
              publishedAt: publishedAt, retrievedAt: retrievedAt, lastCheckedAt: lastCheckedAt,
              sourceName: sourceName, sourceVersion: sourceVersion, cacheRightsStatus: cacheRightsStatus,
              hasCachedReference: hasCachedReference, linkState: linkState, directLinkResolution: resolution)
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

    func replacingRegulatoryDocuments(_ documents: [CatalogueRegulatoryDocumentDetail]) -> Self {
        .init(id: id, name: name, originalDCI: originalDCI, strength: strength, form: form,
              cim: cim, route: route, pack: pack, authorizationNumber: authorizationNumber,
              authorizationDate: authorizationDate, authorizationStatus: authorizationStatus,
              authorizationHolder: authorizationHolder, ingredientNames: ingredientNames,
              linkedIngredients: linkedIngredients, atcCodes: atcCodes, manufacturers: manufacturers,
              regulatoryDocuments: documents, sourceName: sourceName, sourceVersion: sourceVersion,
              sourceRecordKey: sourceRecordKey, datasetVersionID: datasetVersionID, status: status)
    }

    var searchRecord: CatalogueSearchRecord {
        .init(productID: id, commercialName: name,
              searchText: [originalDCI.value].compactMap { $0 } + ingredientNames + manufacturers,
              searchCodes: [cim.value].compactMap { $0 } + atcCodes,
              substanceText: [originalDCI.value].compactMap { $0 } + ingredientNames,
              activeSubstance: originalDCI.value, strength: strength.value, form: form.value)
    }
}

/// Publication evidence belongs to the checked payload, independently of transport timestamps.
public struct CataloguePublicationEvidence: Equatable, Sendable {
    public let publishedAt: CatalogueDisplayField
    public let upstreamPublishedAt: CatalogueDisplayField

    init(validatedSnapshot snapshot: [String: [[String: Any]]]) throws {
        guard let versions = snapshot["datasetVersions"], versions.count == 1, let version = versions.first else {
            throw CatalogueSnapshotReferences.Failure.malformedIdentity
        }
        publishedAt = try CatalogueDisplayProjection.field(version["publishedAt"])
        upstreamPublishedAt = try CatalogueDisplayProjection.field(version["upstreamPublishedAt"])
    }
}

/// Projection requires the same checked shape and relationships used in the
/// downloader. It does not grant stored or shown use of the catalogue.
struct CatalogueDisplayProjection: Sendable {
    private struct ProjectedDocument: @unchecked Sendable {
        let owner: Data
        let detail: CatalogueRegulatoryDocumentDetail
        let record: [String: Any]
    }

    private struct ProjectedProductInput: @unchecked Sendable {
        let record: [String: Any]
        let form: CatalogueDisplayField
        let documents: [ProjectedDocument]
    }

    private struct ExactProductIdentityKey: Hashable {
        let cim: Data
        let authorization: Data
    }

    private struct DestinationKey: Hashable {
        let url: Data
    }

    private struct DestinationParticipantKey: Hashable {
        let kind: String
        let first: Data
        let second: Data

        static func exact(cim: String, authorization: String) -> Self {
            .init(kind: "exact-product-participant", first: Data(cim.utf8), second: Data(authorization.utf8))
        }

        static func unknownProduct(id: String) -> Self {
            .init(kind: "unknown-product-participant", first: Data(id.utf8), second: Data())
        }

        static func missingOwner(productID: String) -> Self {
            .init(kind: "missing-product-owner", first: Data(productID.utf8), second: Data())
        }
    }

    private struct DestinationParticipant {
        let exactBinding: ExactBinding?
    }

    private struct DestinationUse {
        var productKeys: Set<DestinationParticipantKey> = []
        var productScopes: Set<String> = []
        var participants: [DestinationParticipant] = []
    }

    private struct DirectLinkResolutionContext {
        let duplicateProductIdentityKeys: Set<ExactProductIdentityKey>
        let destinationUses: [DestinationKey: DestinationUse]
        let now: Date
    }

    let catalogueIndex: CatalogueSearchIndex
    private let recordsByID: [Data: CatalogueDisplayRecord]
    private let projectionInputs: [Data: ProjectedProductInput]
    private let duplicateProductIdentityKeys: Set<ExactProductIdentityKey>
    private let destinationUses: [DestinationKey: DestinationUse]
    private let initialNow: Date

    init(validatedSnapshot snapshot: [String: [[String: Any]]], now: Date = Date()) throws {
        initialNow = now
        var rows: [CatalogueDisplayRecord] = []
        let sources = Self.keyed(snapshot["dataSources", default: []], "name")
        let forms = Self.keyed(snapshot["dosageForms", default: []], "originalSourceText")
        let atc = Self.keyed(snapshot["atcCodes", default: []], "code")
        let manufacturers = Self.keyed(snapshot["manufacturers", default: []], "name")
        let holders = Self.keyed(snapshot["marketingAuthorizationHolders", default: []], "name")
        let ingredients = Self.keyed(snapshot["activeIngredients", default: []], "preferredName")
        var productsByID: [Data: [String: Any]] = [:]
        var exactProductIdentityCounts: [ExactProductIdentityKey: Int] = [:]
        for product in snapshot["products", default: []] {
            if let id = product["id"] as? String {
                guard productsByID.updateValue(product, forKey: Data(id.utf8)) == nil else {
                    throw CatalogueSnapshotReferences.Failure.duplicateIdentity
                }
            }
            if let key = Self.exactProductIdentityKey(for: product) {
                exactProductIdentityCounts[key, default: 0] += 1
            }
        }
        let duplicateKeys = Set(exactProductIdentityCounts.compactMap { key, count in
            count > 1 ? key : nil
        })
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
        var documents: [Data: ProjectedDocument] = [:]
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
            guard documents.updateValue(ProjectedDocument(owner: Data(owner.utf8), detail: detail, record: document),
                                        forKey: Data(id.utf8)) == nil else {
                throw CatalogueSnapshotReferences.Failure.duplicateIdentity
            }
        }
        var computedDestinationUses: [DestinationKey: DestinationUse] = [:]
        for documentRow in snapshot["regulatoryDocuments", default: []] {
            guard let documentID = documentRow["id"] as? String,
                  let ownerID = documentRow["productId"] as? String,
                  let projected = documents[Data(documentID.utf8)],
                  let destination = Self.destinationKey(for: projected) else { continue }
            let owner = productsByID[Data(ownerID.utf8)]
            let participantKey = owner.map(Self.destinationParticipantKey(for:)) ??
                .missingOwner(productID: ownerID)
            var exactBinding: ExactBinding?
            if let owner {
                let ownerForm = try Self.referenceLabel(owner["dosageFormId"], in: forms)
                if case .valid(let binding) = Self.analyzeExactBinding(product: owner, form: ownerForm, document: projected) {
                    exactBinding = binding
                }
            }
            let scope = (documentRow["directLink"] as? [String: Any])?["productScope"] as? String ?? ""
            computedDestinationUses[destination, default: DestinationUse()].productKeys.insert(participantKey)
            computedDestinationUses[destination, default: DestinationUse()].productScopes.insert(scope)
            computedDestinationUses[destination, default: DestinationUse()].participants.append(
                DestinationParticipant(exactBinding: exactBinding)
            )
        }


        var inputs: [Data: ProjectedProductInput] = [:]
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
            var entries: [ProjectedDocument] = []
            var seenDocumentIDs = Set<Data>()
            for documentID in documentIDs {
                guard seenDocumentIDs.insert(Data(documentID.utf8)).inserted else { continue }
                guard let document = documents[Data(documentID.utf8)] else {
                    throw CatalogueSnapshotReferences.Failure.missingReference
                }
                guard document.owner == Data(id.utf8) else {
                    throw CatalogueSnapshotReferences.Failure.wrongDocumentOwner
                }
                entries.append(document)
            }
            let directResolutions = Self.resolveDirectLinkResolutions(
                product: record, form: form, documents: entries,
                context: DirectLinkResolutionContext(
                    duplicateProductIdentityKeys: duplicateKeys,
                    destinationUses: computedDestinationUses,
                    now: now
                )
            )
            if !entries.isEmpty {
                inputs[Data(id.utf8)] = ProjectedProductInput(record: record, form: form, documents: entries)
            }
            let productDocuments = entries.map { entry in
                entry.detail.resolvingDirectLink(
                    directResolutions[Data(entry.detail.id.utf8)] ?? .unavailable(reason: .missingEvidence)
                )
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
        projectionInputs = inputs
        duplicateProductIdentityKeys = duplicateKeys
        destinationUses = computedDestinationUses
    }

    /// Return the verbatim record and status; status is not inferred from search.
    func record(id: String) -> CatalogueDisplayRecord? {
        record(id: id, now: initialNow)
    }

    /// Return the same sealed record with time-limited document authorization evaluated at the supplied instant.
    func record(id: String, now: Date) -> CatalogueDisplayRecord? {
        guard let staticRecord = recordsByID[Data(id.utf8)] else { return nil }
        // Inputs are sparse only where the exact static record has no documents.
        guard let input = projectionInputs[Data(id.utf8)] else { return staticRecord }
        let resolutions = Self.resolveDirectLinkResolutions(
            product: input.record, form: input.form, documents: input.documents,
            context: DirectLinkResolutionContext(
                duplicateProductIdentityKeys: duplicateProductIdentityKeys,
                destinationUses: destinationUses,
                now: now
            )
        )
        return staticRecord.replacingRegulatoryDocuments(input.documents.map { entry in
            entry.detail.resolvingDirectLink(
                resolutions[Data(entry.detail.id.utf8)] ?? .unavailable(reason: .missingEvidence)
            )
        })
    }

    /// Reauthorize a deliberate open against the current clock and every candidate for the product.
    func directLinkResolution(productID: String, documentID: String, now: Date) -> CatalogueDocumentDirectLinkResolution {
        guard let input = projectionInputs[Data(productID.utf8)] else { return .unavailable(reason: .missingEvidence) }
        let resolutions = Self.resolveDirectLinkResolutions(
            product: input.record, form: input.form, documents: input.documents,
            context: DirectLinkResolutionContext(
                duplicateProductIdentityKeys: duplicateProductIdentityKeys,
                destinationUses: destinationUses,
                now: now
            )
        )
        return resolutions[Data(documentID.utf8)] ?? .unavailable(reason: .missingEvidence)
    }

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

    private struct ExactBinding {
        let productKey: ExactProductIdentityKey
        let productScope: String
        let expectedURL: String
        let approvalReference: String
        let approvalScope: String
        let approvedAtText: String
        let approvalExpiresAtText: String
        let verifiedAtText: String
        let freshnessExpiresAtText: String
    }

    private enum BindingAnalysis {
        case valid(ExactBinding)
        case invalid(DocumentLinkUnavailableReason)
    }

    private static func exactProductIdentityKey(for product: [String: Any]) -> ExactProductIdentityKey? {
        guard let cim = meaningfulFieldValue(product["cim"]),
              let authorization = meaningfulFieldValue(product["authorizationNumber"]) else { return nil }
        return ExactProductIdentityKey(cim: Data(cim.utf8), authorization: Data(authorization.utf8))
    }

    private static func destinationParticipantKey(for product: [String: Any]) -> DestinationParticipantKey {
        if let cim = meaningfulFieldValue(product["cim"]),
           let authorization = meaningfulFieldValue(product["authorizationNumber"]) {
            return .exact(cim: cim, authorization: authorization)
        }
        return .unknownProduct(id: product["id"] as? String ?? "")
    }

    private static func destinationKey(for document: ProjectedDocument) -> DestinationKey? {
        guard let url = document.record["url"] as? String else { return nil }
        return DestinationKey(url: Data(url.utf8))
    }

    private static func resolveDirectLinkResolutions(
        product: [String: Any],
        form: CatalogueDisplayField,
        documents: [ProjectedDocument],
        context: DirectLinkResolutionContext
    ) -> [Data: CatalogueDocumentDirectLinkResolution] {
        var resolutions: [Data: CatalogueDocumentDirectLinkResolution] = [:]
        var verifiedTypes: [String: Int] = [:]
        for document in documents {
            let resolution = resolveOneDirectLink(
                product: product, form: form, document: document, context: context
            )
            resolutions[Data(document.detail.id.utf8)] = resolution
            if case .verifiedAuthorized = resolution {
                verifiedTypes[document.detail.type, default: 0] += 1
            }
        }
        for document in documents {
            let key = Data(document.detail.id.utf8)
            if case .verifiedAuthorized = resolutions[key],
               (verifiedTypes[document.detail.type] ?? 0) > 1 {
                resolutions[key] = .unavailable(reason: .ambiguousDocument)
            }
        }
        return resolutions
    }

    private static func analyzeExactBinding(
        product: [String: Any],
        form: CatalogueDisplayField,
        document: ProjectedDocument
    ) -> BindingAnalysis {
        func invalid(_ reason: DocumentLinkUnavailableReason) -> BindingAnalysis { .invalid(reason) }
        guard let link = document.record["directLink"] as? [String: Any] else { return invalid(.missingEvidence) }
        guard link["matcherVersion"] as? String == "product-document-link-resolver-1" else { return invalid(.unsupportedVersion) }
        guard link["targetKind"] as? String == "direct-document" else { return invalid(.unsupportedTarget) }
        guard let productScope = link["productScope"] as? String else { return invalid(.missingEvidence) }
        guard let expectedType = evidenceValue(link["documentType"]),
              let expectedLanguage = evidenceValue(link["language"]),
              let expectedVersion = evidenceValue(link["documentVersion"]),
              let expectedURL = evidenceValue(link["url"]),
              let expectedDocumentID = evidenceValue(link["documentId"]),
              let expectedDocumentSourceID = evidenceValue(link["documentSourceId"]),
              let expectedDocumentRecord = evidenceValue(link["documentSourceRecordKey"]),
              let expectedDocumentVersion = evidenceValue(link["documentSourceVersion"]),
              let expectedCIM = evidenceValue(link["cim"]),
              let expectedAuthorization = evidenceValue(link["authorizationNumber"]),
              let expectedName = evidenceValue(link["commercialName"]),
              let expectedStrength = evidenceValue(link["strength"]),
              let expectedForm = evidenceValue(link["dosageForm"]),
              let expectedRoute = evidenceValue(link["route"]) else { return invalid(.missingEvidence) }
        if productScope == "explicit-multi-product-subdocument",
           evidenceValue(link["subdocumentReference"]) == nil {
            return invalid(.missingEvidence)
        }

        switch classifyOfficialDocumentURL(expectedURL, documentType: document.detail.type, productScope: productScope) {
        case .malformed: return invalid(.malformedURL)
        case .unsafe: return invalid(.unsafeURL)
        case .ok: break
        }
        guard utf8Equal(document.record["url"] as? String, expectedURL),
              utf8Equal(document.detail.type, expectedType),
              utf8Equal(document.detail.language.value, expectedLanguage),
              utf8Equal(document.detail.version.value, expectedVersion),
              utf8Equal(document.detail.id, expectedDocumentID),
              utf8Equal(document.record["sourceId"] as? String, expectedDocumentSourceID),
              utf8Equal(document.record["sourceRecordKey"] as? String, expectedDocumentRecord),
              utf8Equal(document.record["sourceVersion"] as? String, expectedDocumentVersion),
              utf8Equal(document.record["productId"] as? String, product["id"] as? String)
        else { return invalid(.documentMismatch) }

        guard let actualCIM = meaningfulFieldValue(product["cim"]),
              let actualAuthorization = meaningfulFieldValue(product["authorizationNumber"]),
              let actualName = (product["commercialName"] as? String).flatMap(meaningfulText),
              let actualStrength = meaningfulFieldValue(product["strengthText"]),
              let actualForm = form.value.flatMap(meaningfulText),
              let actualRoute = meaningfulFieldValue(product["route"])
        else { return invalid(.missingProductIdentity) }
        guard utf8Equal(actualCIM, expectedCIM),
              utf8Equal(actualAuthorization, expectedAuthorization),
              utf8Equal(actualName, expectedName),
              utf8Equal(actualStrength, expectedStrength),
              utf8Equal(actualForm, expectedForm),
              utf8Equal(actualRoute, expectedRoute)
        else { return invalid(.productIdentityMismatch) }
        guard let productKey = exactProductIdentityKey(for: product) else { return invalid(.missingProductIdentity) }

        return .valid(ExactBinding(
            productKey: productKey,
            productScope: productScope,
            expectedURL: expectedURL,
            approvalReference: evidenceValue(link["approvalReference"]) ?? "",
            approvalScope: evidenceValue(link["approvalScope"]) ?? "",
            approvedAtText: evidenceValue(link["approvedAt"]) ?? "",
            approvalExpiresAtText: evidenceValue(link["approvalExpiresAt"]) ?? "",
            verifiedAtText: evidenceValue(link["verifiedAt"]) ?? "",
            freshnessExpiresAtText: evidenceValue(link["freshnessExpiresAt"]) ?? ""
        ))
    }

    private static func temporalUnavailableReason(
        binding: ExactBinding,
        instant: TimeInterval
    ) -> DocumentLinkUnavailableReason? {
        guard !binding.approvalReference.isEmpty, !binding.approvalScope.isEmpty,
              !binding.approvedAtText.isEmpty, !binding.approvalExpiresAtText.isEmpty else {
            return .approvalMissing
        }
        guard let approvedAt = utcMillis(binding.approvedAtText),
              let approvalExpiresAt = utcMillis(binding.approvalExpiresAtText),
              approvedAt < approvalExpiresAt else { return .approvalMalformed }
        guard utf8Equal(binding.approvalScope, expectedApprovalScope(binding.productScope)) else {
            return .approvalScopeMismatch
        }
        guard instant >= approvedAt else { return .approvalNotActive }
        guard instant < approvalExpiresAt else { return .approvalExpired }

        guard !binding.verifiedAtText.isEmpty, !binding.freshnessExpiresAtText.isEmpty else {
            return .verificationMissing
        }
        guard let verifiedAt = utcMillis(binding.verifiedAtText),
              let freshnessExpiresAt = utcMillis(binding.freshnessExpiresAtText),
              verifiedAt < freshnessExpiresAt,
              verifiedAt <= instant else { return .verificationMalformed }
        guard instant < freshnessExpiresAt else { return .verificationStale }
        return nil
    }

    private static func resolveOneDirectLink(
        product: [String: Any],
        form: CatalogueDisplayField,
        document: ProjectedDocument,
        context: DirectLinkResolutionContext
    ) -> CatalogueDocumentDirectLinkResolution {
        func unavailable(_ reason: DocumentLinkUnavailableReason) -> CatalogueDocumentDirectLinkResolution {
            .unavailable(reason: reason)
        }
        let analysis = analyzeExactBinding(product: product, form: form, document: document)
        guard case .valid(let binding) = analysis else {
            if case .invalid(let reason) = analysis { return unavailable(reason) }
            return unavailable(.missingEvidence)
        }
        guard !context.duplicateProductIdentityKeys.contains(binding.productKey) else { return unavailable(.duplicateProductIdentity) }

        let instant = context.now.timeIntervalSince1970
        guard instant.isFinite else { return unavailable(.invalidClock) }

        if let temporalReason = temporalUnavailableReason(binding: binding, instant: instant) {
            return unavailable(temporalReason)
        }
        guard sharedScopeIsValid(document: document, binding: binding, context: context, instant: instant) else {
            return unavailable(.approvalScopeMismatch)
        }
        let sharedBounds = earliestSharedTemporalBounds(document: document, context: context)
        guard let selectedApprovalExpiresAt = utcMillis(binding.approvalExpiresAtText),
              let selectedFreshnessExpiresAt = utcMillis(binding.freshnessExpiresAtText),
              let url = URL(string: binding.expectedURL) else { return unavailable(.malformedURL) }
        return .verifiedAuthorized(
            url: url,
            approvalReference: binding.approvalReference,
            approvalScope: binding.approvalScope,
            approvalExpiresAt: Date(timeIntervalSince1970: sharedBounds?.approval ?? selectedApprovalExpiresAt),
            freshnessExpiresAt: Date(timeIntervalSince1970: sharedBounds?.freshness ?? selectedFreshnessExpiresAt)
        )
    }

    private static func sharedScopeIsValid(
        document: ProjectedDocument,
        binding: ExactBinding,
        context: DirectLinkResolutionContext,
        instant: TimeInterval
    ) -> Bool {
        guard let destination = destinationKey(for: document),
              let use = context.destinationUses[destination], use.productKeys.count > 1 else { return true }
        guard case .parts(let parts) = parseStrictURL(document.record["url"] as? String ?? "") else { return false }
        let required = parts.host == "www.ema.europa.eu" ?
            "explicit-multi-product-subdocument" : "explicit-shared-authorizations"
        guard use.productScopes.count == 1,
              use.productScopes.contains(required),
              binding.productScope == required else { return false }
        return use.participants.allSatisfy { participant in
            guard let participantBinding = participant.exactBinding,
                  !context.duplicateProductIdentityKeys.contains(participantBinding.productKey) else { return false }
            return temporalUnavailableReason(binding: participantBinding, instant: instant) == nil
        }
    }

    private static func earliestSharedTemporalBounds(
        document: ProjectedDocument,
        context: DirectLinkResolutionContext
    ) -> (approval: TimeInterval, freshness: TimeInterval)? {
        guard let destination = destinationKey(for: document),
              let use = context.destinationUses[destination], use.productKeys.count > 1 else { return nil }
        var earliestApproval: TimeInterval?
        var earliestFreshness: TimeInterval?
        for participant in use.participants {
            guard let binding = participant.exactBinding,
                  let approval = utcMillis(binding.approvalExpiresAtText),
                  let freshness = utcMillis(binding.freshnessExpiresAtText) else { continue }
            earliestApproval = min(earliestApproval ?? approval, approval)
            earliestFreshness = min(earliestFreshness ?? freshness, freshness)
        }
        guard let earliestApproval, let earliestFreshness else { return nil }
        return (approval: earliestApproval, freshness: earliestFreshness)
    }

    private static func meaningfulText(_ value: String) -> String? {
        value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : value
    }

    private static func meaningfulFieldValue(_ object: Any?) -> String? {
        fieldNoThrow(object).flatMap(meaningfulText)
    }

    private static func utf8Equal(_ left: String?, _ right: String?) -> Bool {
        guard let left, let right else { return false }
        return left.utf8.elementsEqual(right.utf8)
    }

    private static func evidenceValue(_ object: Any?) -> String? {
        guard let row = object as? [String: Any], row["status"] as? String == "present",
              let value = row["value"] as? String else { return nil }
        return meaningfulText(value)
    }

    private static func fieldNoThrow(_ object: Any?) -> String? {
        (try? field(object))?.value
    }

    private static func expectedApprovalScope(_ productScope: String?) -> String? {
        switch productScope {
        case "single-product": return "exact-product-direct-link"
        case "explicit-shared-authorizations": return "explicit-shared-authorization-direct-link"
        case "explicit-multi-product-subdocument": return "explicit-multi-product-subdocument-direct-link"
        default: return nil
        }
    }

    private enum OfficialDocumentURLClass { case ok, malformed, unsafe }
    private struct StrictURLParts {
        let host: String
        let path: String
    }

    private enum StrictURLParse {
        case parts(StrictURLParts)
        case malformed
        case unsafe
    }

    private static func parseStrictURL(_ raw: String) -> StrictURLParse {
        guard !raw.isEmpty, raw.trimmingCharacters(in: .whitespacesAndNewlines) == raw,
              !raw.unicodeScalars.contains(where: CharacterSet.whitespacesAndNewlines.union(.controlCharacters).contains)
        else { return .malformed }
        if raw.unicodeScalars.contains(where: { $0.value > 126 }) { return .unsafe }
        guard !raw.contains("?"), !raw.contains("#") else { return .unsafe }
        guard let separator = raw.range(of: "://") else { return .malformed }
        let scheme = String(raw[..<separator.lowerBound])
        guard isValidURLScheme(scheme) else { return .malformed }
        guard scheme == "https" else { return .unsafe }
        let rest = String(raw[separator.upperBound...])
        let slash = rest.firstIndex(of: "/")
        let authority = slash.map { String(rest[..<$0]) } ?? rest
        let path = slash.map { String(rest[$0...]) } ?? ""
        guard !authority.isEmpty, path.count > 1 else { return .malformed }
        guard !authority.contains("@"), !authority.contains(":"), authority == authority.lowercased(),
              !raw.contains("%"), !raw.contains("\\"), !path.contains("//") else { return .unsafe }
        let segments = path.split(separator: "/", omittingEmptySubsequences: true)
        guard !segments.contains(where: { $0 == "." || $0 == ".." }) else { return .unsafe }
        return .parts(StrictURLParts(host: authority, path: path))
    }

    private static func classifyOfficialDocumentURL(
        _ raw: String,
        documentType: String,
        productScope: String
    ) -> OfficialDocumentURLClass {
        guard case .parts(let parts) = parseStrictURL(raw) else {
            if case .malformed = parseStrictURL(raw) { return .malformed }
            return .unsafe
        }
        if parts.host == "www.anm.ro" {
            if documentType == "RCP" && approvedDocumentFilename(parts.path, prefix: "/_/_RCP/") { return .ok }
            if documentType == "PIL" && approvedDocumentFilename(parts.path, prefix: "/_/_PRO/") { return .ok }
            return .unsafe
        }
        if parts.host == "www.ema.europa.eu" {
            if productScope == "explicit-multi-product-subdocument",
               ["RCP", "SmPC", "PIL"].contains(documentType),
               approvedDocumentFilename(parts.path, prefix: "/en/documents/product-information/") { return .ok }
            return .unsafe
        }
        return .unsafe
    }

    private static func approvedDocumentFilename(_ path: String, prefix: String) -> Bool {
        guard path.hasPrefix(prefix) else { return false }
        let filename = String(path.dropFirst(prefix.count))
        guard filename.hasSuffix(".pdf"), !filename.contains(".."), filename.count > 4,
              let first = filename.utf8.first,
              (48...57).contains(first) || (65...90).contains(first) || (97...122).contains(first)
        else { return false }
        return filename.utf8.allSatisfy { byte in
            (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte) ||
                byte == 45 || byte == 46 || byte == 95
        }
    }

    private static func isValidURLScheme(_ scheme: String) -> Bool {
        guard let first = scheme.unicodeScalars.first, CharacterSet.letters.contains(first) else { return false }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "+-."))
        return scheme.unicodeScalars.allSatisfy(allowed.contains)
    }

    private static func utcMillis(_ raw: String) -> TimeInterval? {
        let bytes = Array(raw.utf8)
        let fractional: Bool
        if bytes.count == 20, bytes[19] == 90 {
            fractional = false
        } else if bytes.count == 24, bytes[19] == 46, bytes[23] == 90 {
            fractional = true
        } else {
            return nil
        }
        let base = String(raw.prefix(19)) + "Z"
        guard CatalogueSnapshotShape.validUTC(base) else { return nil }
        func number(_ positions: ClosedRange<Int>) -> Int? {
            var value = 0
            for position in positions {
                let byte = bytes[position]
                guard byte >= 48, byte <= 57 else { return nil }
                value = value * 10 + Int(byte - 48)
            }
            return value
        }
        var millisecond = 0
        if fractional {
            guard let parsed = number(20...22) else { return nil }
            millisecond = parsed
        }
        guard let year = number(0...3), let month = number(5...6), let day = number(8...9),
              let hour = number(11...12), let minute = number(14...15), let second = number(17...18) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .gmt
        let components = DateComponents(calendar: calendar, timeZone: calendar.timeZone,
                                        year: year, month: month, day: day,
                                        hour: hour, minute: minute, second: second)
        guard let date = components.date else { return nil }
        return date.timeIntervalSince1970 + TimeInterval(millisecond) / 1000
    }

    fileprivate static func field(_ object: Any?) throws -> CatalogueDisplayField {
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
