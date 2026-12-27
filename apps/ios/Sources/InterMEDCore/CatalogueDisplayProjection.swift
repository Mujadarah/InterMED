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
    case verifiedAuthorized(url: URL, approvalReference: String, approvalScope: String)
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
    private struct ProjectedDocument {
        let owner: Data
        let detail: CatalogueRegulatoryDocumentDetail
        let record: [String: Any]
    }

    let catalogueIndex: CatalogueSearchIndex
    private let recordsByID: [Data: CatalogueDisplayRecord]

    init(validatedSnapshot snapshot: [String: [[String: Any]]], now: Date = Date()) throws {
        var rows: [CatalogueDisplayRecord] = []
        let sources = Self.keyed(snapshot["dataSources", default: []], "name")
        let forms = Self.keyed(snapshot["dosageForms", default: []], "originalSourceText")
        let atc = Self.keyed(snapshot["atcCodes", default: []], "code")
        let manufacturers = Self.keyed(snapshot["manufacturers", default: []], "name")
        let holders = Self.keyed(snapshot["marketingAuthorizationHolders", default: []], "name")
        let ingredients = Self.keyed(snapshot["activeIngredients", default: []], "preferredName")
        var exactProductIdentityCounts: [String: Int] = [:]
        for product in snapshot["products", default: []] {
            if let cim = try Self.field(product["cim"]).value,
               let authorization = try Self.field(product["authorizationNumber"]).value {
                exactProductIdentityCounts[cim + "\u{1f}" + authorization, default: 0] += 1
            }
        }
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
            let entries = try documentIDs.map { documentID in
                guard let document = documents[Data(documentID.utf8)] else {
                    throw CatalogueSnapshotReferences.Failure.missingReference
                }
                guard document.owner == Data(id.utf8) else {
                    throw CatalogueSnapshotReferences.Failure.wrongDocumentOwner
                }
                return document
            }
            let exactIdentityKey = try Self.field(record["cim"]).value.flatMap { cim in
                Self.fieldNoThrow(record["authorizationNumber"]).map { cim + "\u{1f}" + $0 }
            }
            let duplicateIdentity = exactIdentityKey.map { (exactProductIdentityCounts[$0] ?? 0) > 1 } ?? false
            let directResolutions = Self.resolveDirectLinkResolutions(
                product: record, form: form, documents: entries,
                duplicateProductIdentity: duplicateIdentity, now: now
            )
            let productDocuments = entries.map { entry in
                entry.detail.resolvingDirectLink(
                    directResolutions[entry.detail.id] ?? .unavailable(reason: .missingEvidence)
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

    private static func resolveDirectLinkResolutions(
        product: [String: Any],
        form: CatalogueDisplayField,
        documents: [ProjectedDocument],
        duplicateProductIdentity: Bool,
        now: Date
    ) -> [String: CatalogueDocumentDirectLinkResolution] {
        var resolutions: [String: CatalogueDocumentDirectLinkResolution] = [:]
        var verifiedTypes: [String: Int] = [:]
        for document in documents {
            let resolution = resolveOneDirectLink(
                product: product, form: form, document: document,
                duplicateProductIdentity: duplicateProductIdentity, now: now
            )
            resolutions[document.detail.id] = resolution
            if case .verifiedAuthorized = resolution {
                verifiedTypes[document.detail.type, default: 0] += 1
            }
        }
        for document in documents {
            if case .verifiedAuthorized = resolutions[document.detail.id],
               (verifiedTypes[document.detail.type] ?? 0) > 1 {
                resolutions[document.detail.id] = .unavailable(reason: .ambiguousDocument)
            }
        }
        return resolutions
    }

    private static func resolveOneDirectLink(
        product: [String: Any],
        form: CatalogueDisplayField,
        document: ProjectedDocument,
        duplicateProductIdentity: Bool,
        now: Date
    ) -> CatalogueDocumentDirectLinkResolution {
        func unavailable(_ reason: DocumentLinkUnavailableReason) -> CatalogueDocumentDirectLinkResolution {
            .unavailable(reason: reason)
        }
        guard let link = document.record["directLink"] as? [String: Any] else { return unavailable(.missingEvidence) }
        guard link["matcherVersion"] as? String == "product-document-link-resolver-1" else { return unavailable(.unsupportedVersion) }
        guard link["targetKind"] as? String == "direct-document" else { return unavailable(.unsupportedTarget) }
        let evidenceKeys = [
            "documentType", "language", "documentVersion", "url", "cim", "authorizationNumber", "commercialName",
            "strength", "dosageForm", "route"
        ]
        let evidence = evidenceKeys.map { evidenceValue(link[$0]) }
        guard evidence.allSatisfy({ $0 != nil }) else { return unavailable(.missingEvidence) }
        let expectedType = evidence[0]!
        let expectedLanguage = evidence[1]!
        let expectedVersion = evidence[2]!
        let expectedURL = evidence[3]!
        let expectedCIM = evidence[4]!
        let expectedAuthorization = evidence[5]!
        let expectedName = evidence[6]!
        let expectedStrength = evidence[7]!
        let expectedForm = evidence[8]!
        let expectedRoute = evidence[9]!

        switch classifyOfficialDocumentURL(expectedURL) {
        case .malformed: return unavailable(.malformedURL)
        case .unsafe: return unavailable(.unsafeURL)
        case .ok: break
        }
        guard document.record["url"] as? String == expectedURL,
              document.detail.type == expectedType,
              document.detail.language.value == expectedLanguage,
              document.detail.version.value == expectedVersion else { return unavailable(.documentMismatch) }

        let actual: [String?] = [
            fieldNoThrow(product["cim"]),
            fieldNoThrow(product["authorizationNumber"]),
            product["commercialName"] as? String,
            fieldNoThrow(product["strengthText"]),
            form.value,
            fieldNoThrow(product["route"])
        ]
        guard actual.allSatisfy({ $0 != nil }) else { return unavailable(.missingProductIdentity) }
        let expected = [expectedCIM, expectedAuthorization, expectedName, expectedStrength, expectedForm, expectedRoute]
        guard zip(actual, expected).allSatisfy({ $0.0 == $0.1 }) else { return unavailable(.productIdentityMismatch) }
        guard !duplicateProductIdentity else { return unavailable(.duplicateProductIdentity) }

        let instant = now.timeIntervalSince1970
        guard instant.isFinite else { return unavailable(.invalidClock) }

        guard let approvalReference = evidenceValue(link["approvalReference"]),
              let approvalScope = evidenceValue(link["approvalScope"]),
              let approvedAtText = evidenceValue(link["approvedAt"]),
              let approvalExpiresAtText = evidenceValue(link["approvalExpiresAt"]) else {
            return unavailable(.approvalMissing)
        }
        guard let approvedAt = utcMillis(approvedAtText),
              let approvalExpiresAt = utcMillis(approvalExpiresAtText),
              approvedAt < approvalExpiresAt else { return unavailable(.approvalMalformed) }
        guard approvalScope == expectedApprovalScope(link["productScope"] as? String) else {
            return unavailable(.approvalScopeMismatch)
        }
        guard instant >= approvedAt else { return unavailable(.approvalNotActive) }
        guard instant < approvalExpiresAt else { return unavailable(.approvalExpired) }

        guard let verifiedAtText = evidenceValue(link["verifiedAt"]),
              let freshnessExpiresAtText = evidenceValue(link["freshnessExpiresAt"]) else {
            return unavailable(.verificationMissing)
        }
        guard let verifiedAt = utcMillis(verifiedAtText),
              let freshnessExpiresAt = utcMillis(freshnessExpiresAtText),
              verifiedAt < freshnessExpiresAt,
              verifiedAt <= instant else { return unavailable(.verificationMalformed) }
        guard instant < freshnessExpiresAt else { return unavailable(.verificationStale) }
        guard let url = URL(string: expectedURL) else { return unavailable(.malformedURL) }
        return .verifiedAuthorized(url: url, approvalReference: approvalReference, approvalScope: approvalScope)
    }

    private static func evidenceValue(_ object: Any?) -> String? {
        guard let row = object as? [String: Any], row["status"] as? String == "present",
              let value = row["value"] as? String, !value.isEmpty else { return nil }
        return value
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

    private static func classifyOfficialDocumentURL(_ raw: String) -> OfficialDocumentURLClass {
        guard !raw.isEmpty, raw.trimmingCharacters(in: .whitespacesAndNewlines) == raw,
              !raw.unicodeScalars.contains(where: CharacterSet.whitespacesAndNewlines.union(.controlCharacters).contains)
        else { return .malformed }
        guard !raw.contains("?"), !raw.contains("#") else { return .unsafe }
        guard let separator = raw.range(of: "://") else { return .malformed }
        let scheme = String(raw[..<separator.lowerBound])
        guard isValidURLScheme(scheme) else { return .malformed }
        let rest = String(raw[separator.upperBound...])
        let slash = rest.firstIndex(of: "/")
        let authority = slash.map { String(rest[..<$0]) } ?? rest
        let path = slash.map { String(rest[$0...]) } ?? ""
        guard !authority.isEmpty, path.count > 1, !hasInvalidPercentEncoding(raw) else { return .malformed }
        let officialHosts: Set<String> = ["www.anm.ro", "nomenclator.anm.ro", "www.ema.europa.eu"]
        guard scheme == "https", !authority.contains("@"), !authority.contains(":"),
              officialHosts.contains(authority.lowercased()) else { return .unsafe }
        return .ok
    }

    private static func isValidURLScheme(_ scheme: String) -> Bool {
        guard let first = scheme.unicodeScalars.first, CharacterSet.letters.contains(first) else { return false }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "+-."))
        return scheme.unicodeScalars.allSatisfy(allowed.contains)
    }

    private static func hasInvalidPercentEncoding(_ raw: String) -> Bool {
        let bytes = Array(raw.utf8)
        func hex(_ byte: UInt8) -> Bool {
            (48...57).contains(byte) || (65...70).contains(byte) || (97...102).contains(byte)
        }
        for index in bytes.indices where bytes[index] == 37 {
            guard index + 2 < bytes.count, hex(bytes[index + 1]), hex(bytes[index + 2]) else { return true }
        }
        return false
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
