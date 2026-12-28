import CoreFoundation
import Foundation

/// Strict record rules corresponding to packages/domain/src/serialize.ts.
/// A separate graph pass validates links after this has established shape.
struct CatalogueSnapshotShape {
    struct InvalidRecord: Error, Equatable {
        let collection: String
        let index: Int
    }

    private indirect enum Rule: Sendable {
        case text, nonblankText, searchableProductName, utc, count, trueOnly, unit
        case id(String), oneOf(Set<String>), list(Rule), field(Rule), object([String: Rule])
        case objectWithOptional([String: Rule], [String: Rule])

        func accepts(_ value: Any) -> Bool {
            switch self {
            case .text: return (value as? String).map { !$0.isEmpty } == true
            case .nonblankText:
                return (value as? String).map {
                    !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                } == true
            case .searchableProductName:
                return (value as? String).map { !CatalogueSearchIndex.normalize($0).isEmpty } == true
            case .utc:
                guard let raw = value as? String, raw.utf8.count == 20 else { return false }
                return CatalogueSnapshotShape.validUTC(raw)
            case .count:
                guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return false }
                return n.doubleValue >= 0 && n.doubleValue <= 9_007_199_254_740_991 &&
                    n.doubleValue.rounded(.towardZero) == n.doubleValue
            case .trueOnly:
                guard let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return false }
                return n.boolValue
            case .id(let prefix):
                return (value as? String).map { CatalogueSnapshotReferences.validID($0, prefix: prefix) } == true
            case .oneOf(let choices): return (value as? String).map(choices.contains) == true
            case .list(let rule):
                return (value as? [Any])?.allSatisfy { rule.accepts($0) } == true
            case .object(let schema):
                guard let record = value as? [String: Any], record.count == schema.count else { return false }
                return schema.allSatisfy { key, rule in
                    record[key].map { rule.accepts($0) } == true
                }
            case .objectWithOptional(let required, let optional):
                guard let record = value as? [String: Any] else { return false }
                let allowed = Set(required.keys).union(optional.keys)
                guard Set(record.keys).isSubset(of: allowed),
                      required.keys.allSatisfy({ record.keys.contains($0) }) else { return false }
                return record.allSatisfy { key, entry in
                    guard let rule = required[key] ?? optional[key] else { return false }
                    return rule.accepts(entry)
                }
            case .field(let rule):
                guard let field = value as? [String: Any], let status = field["status"] as? String else { return false }
                switch status {
                case "missing": return field.count == 1
                case "unknown": return field.count == 2 && Self.knownUnknown(field["reason"])
                case "present": return field.count == 2 && field["value"].map { rule.accepts($0) } == true
                default: return false
                }
            case .unit:
                guard let field = value as? [String: Any], let status = field["status"] as? String else { return false }
                switch status {
                case "missing": return field.count == 1
                case "unknown": return field.count == 2 && Self.knownUnknown(field["reason"])
                case "present":
                    return field.count == 2 && (field["sourceText"] as? String).map { !$0.isEmpty } == true
                case "invalid":
                    return field.count == 3 && field["sourceText"] is String &&
                        ["not-a-unit-token", "unrecognized-unit"].contains(field["reason"] as? String ?? "")
                default: return false
                }
            }
        }

        private static func knownUnknown(_ value: Any?) -> Bool {
            guard let reason = value as? String else { return false }
            return [
                "source-marked-unknown", "ambiguous-decimal", "not-a-decimal", "unrecognized-unit",
                "conflicting-values", "not-determinable"
            ].contains(reason)
        }
    }

    /// Equivalent to the strict zero-padded UTC round trip, without lenient date normalization.
    static func validUTC(_ raw: String) -> Bool {
        let bytes = Array(raw.utf8)
        guard bytes.count == 20, bytes[4] == 45, bytes[7] == 45, bytes[10] == 84,
              bytes[13] == 58, bytes[16] == 58, bytes[19] == 90 else { return false }
        func digit(_ byte: UInt8) -> Int? {
            guard byte >= 48, byte <= 57 else { return nil }
            return Int(byte - 48)
        }
        func number(_ positions: ClosedRange<Int>) -> Int? {
            var value = 0
            for position in positions {
                guard let digit = digit(bytes[position]) else { return nil }
                value = value * 10 + digit
            }
            return value
        }
        guard let year = number(0...3), year >= 1,
              let month = number(5...6), (1...12).contains(month),
              let day = number(8...9), day >= 1,
              let hour = number(11...12), hour <= 23,
              let minute = number(14...15), minute <= 59,
              let second = number(17...18), second <= 59 else { return false }
        let leap = year.isMultiple(of: 4) && (!year.isMultiple(of: 100) || year.isMultiple(of: 400))
        let days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
        return day <= days[month - 1]
    }

    private static let textField = Rule.field(.text)
    private static let nonblankTextField = Rule.field(.nonblankText)
    private static let sourceUse = Rule.oneOf([
        "retrieval", "server-storage", "transformation", "display", "redistribution",
        "offline-cache", "commercial-use", "automated-test"
    ])
    private static let mapping = Rule.object([
        "sourceId": .id("ds"), "sourceIngredientId": .text, "mappingVersion": .text,
        "reviewStatus": .oneOf(["unreviewed", "reviewed", "rejected"])
    ])
    private static let directLink = Rule.object([
        "matcherVersion": .text,
        "targetKind": .oneOf(["direct-document", "register-search", "other-destination"]),
        "productScope": .oneOf(["single-product", "explicit-shared-authorizations", "explicit-multi-product-subdocument"]),
        "documentType": nonblankTextField, "language": nonblankTextField,
        "documentVersion": nonblankTextField, "url": nonblankTextField,
        "documentId": nonblankTextField, "documentSourceId": nonblankTextField,
        "documentSourceRecordKey": nonblankTextField, "documentSourceVersion": nonblankTextField,
        "subdocumentReference": textField,
        "cim": nonblankTextField, "authorizationNumber": nonblankTextField,
        "commercialName": nonblankTextField, "strength": nonblankTextField,
        "dosageForm": nonblankTextField, "route": nonblankTextField,
        "approvalReference": nonblankTextField, "approvalScope": nonblankTextField,
        "approvedAt": nonblankTextField, "approvalExpiresAt": nonblankTextField,
        "verifiedAt": nonblankTextField, "freshnessExpiresAt": nonblankTextField
    ])

    private static func party(_ prefix: String) -> Rule {
        .object([
            "id": .id(prefix), "name": .text, "country": textField,
            "sourceId": .id("ds"), "sourceEntityId": textField,
            "datasetVersionId": .id("dv"), "sourceRecordKey": .text
        ])
    }

    private static let schema: [String: Rule] = [
        "products": .object([
            "id": .id("mp"), "sourceId": .id("ds"), "sourceProductId": .text,
            "cim": textField, "commercialName": .searchableProductName, "originalDciText": textField,
            "strengthText": textField, "dosageFormId": .field(.id("df")), "route": textField,
            "atcCodeIds": .list(.id("atc")), "manufacturerIds": .list(.id("mf")),
            "marketingAuthorizationHolderId": .field(.id("mah")), "authorizationNumber": textField,
            "authorizationDate": textField, "authorizationStatus": textField, "presentationOrPackDescription": textField,
            "regulatoryDocumentIds": .list(.id("rd")), "sourceVersion": .text, "datasetVersionId": .id("dv"),
            "firstSeenAt": .utc, "lastSeenAt": .utc, "status": .oneOf(["active", "removed", "unresolved"])
        ]),
        "activeIngredients": .object([
            "id": .id("ai"), "preferredName": .text, "originalNames": .list(.text), "dci": textField,
            "saltOrForm": textField, "synonyms": .list(.text), "externalMappings": .list(mapping),
            "sourceId": .id("ds"), "sourceVersion": .text, "datasetVersionId": .id("dv"), "sourceRecordKey": .text
        ]),
        "medicationIngredients": .object([
            "id": .id("mi"), "productId": .id("mp"), "ingredientId": .field(.id("ai")), "sourceIngredientText": .text,
            "strengthValue": textField, "strengthValueNormalized": textField, "strengthUnit": .unit,
            "denominatorValue": textField, "denominatorValueNormalized": textField, "denominatorUnit": .unit,
            "strengthOriginalText": textField, "mappingStatus": .oneOf(["confirmed", "unresolved"]),
            "mappingVersion": .text, "sourceId": .id("ds"), "datasetVersionId": .id("dv"), "sourceRecordKey": .text
        ]),
        "atcCodes": .object([
            "id": .id("atc"), "code": .text, "codeSystem": .oneOf(["synthetic-illustrative"]),
            "illustrative": .trueOnly, "displayName": textField, "classificationVersion": textField,
            "sourceId": .id("ds"), "datasetVersionId": .id("dv"), "sourceRecordKey": .text
        ]),
        "dosageForms": .object([
            "id": .id("df"), "displayName": .text, "originalSourceText": .text, "externalCode": textField,
            "sourceId": .id("ds"), "datasetVersionId": .id("dv"), "sourceRecordKey": .text
        ]),
        "manufacturers": party("mf"),
        "marketingAuthorizationHolders": party("mah"),
        "regulatoryDocuments": .objectWithOptional([
            "id": .id("rd"), "productId": .id("mp"), "type": .oneOf(["RCP", "SmPC", "PIL", "other"]),
            "title": textField, "url": .text, "language": textField, "documentVersion": textField,
            "publishedAt": textField, "retrievedAt": textField, "lastCheckedAt": .utc,
            "sourceId": .id("ds"), "sourceVersion": .text, "datasetVersionId": .id("dv"),
            "cachedContentReference": textField, "cacheRightsStatus": .oneOf(["not-assessed", "prohibited", "permitted"]),
            "checksum": textField, "sourceRecordKey": .text
        ], [
            "directLink": directLink
        ]),
        "dataSources": .object([
            "id": .id("ds"), "sourceKey": .text, "name": .text, "authority": .text, "jurisdiction": textField,
            "url": .text, "licenseOrPermissionReference": textField, "rightsStatus": .oneOf(["unresolved", "granted", "denied", "expired"]),
            "allowedUses": .list(sourceUse), "prohibitedUses": .list(sourceUse), "permissionExpiresAt": textField,
            "attributionRequirements": textField, "expectedUpdateCadence": textField, "importMethod": .text,
            "coverageDescription": .text, "reviewOwner": .text, "reviewedAt": .utc
        ]),
        "datasetVersions": .object([
            "id": .id("dv"), "dataset": .text, "sourceIds": .list(.id("ds")), "upstreamVersion": textField, "version": .text,
            "publishedAt": textField, "upstreamPublishedAt": textField, "importedAt": .utc, "checksum": .text,
            "schemaVersion": .text, "minimumClientVersion": .text,
            "recordCounts": .object(Dictionary(uniqueKeysWithValues: CatalogueSnapshotEnvelope.collections.map { ($0, .count) })),
            "coverage": .text, "rightsApprovalReference": .text, "clinicalReviewReference": .text,
            "previousVersionId": .field(.id("dv")), "status": .oneOf(["staging", "validated", "published", "rejected", "withdrawn"])
        ])
    ]

    static func verify(_ snapshot: [String: [[String: Any]]]) throws {
        // Verify all required keys even if a collection is empty or absent.
        guard Set(snapshot.keys) == Set(schema.keys) else {
            throw InvalidRecord(collection: "catalogue", index: -1)
        }
        for (collection, records) in snapshot {
            guard let rule = schema[collection] else { throw InvalidRecord(collection: "catalogue", index: -1) }
            for (index, record) in records.enumerated() where !rule.accepts(record) {
                throw InvalidRecord(collection: collection, index: index)
            }
        }
    }
}
