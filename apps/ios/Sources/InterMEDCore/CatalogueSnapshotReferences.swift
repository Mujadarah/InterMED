import Foundation

/// Cross-record rules from packages/domain/src/integrity.ts. This is separate
/// from the envelope fingerprint and exact record-shape parser. Neither a
/// valid relationship graph nor a valid digest alone permits activation.
struct CatalogueSnapshotReferences {
    enum Failure: Error, Equatable {
        case malformedIdentity, duplicateIdentity, missingReference,
             wrongDocumentOwner, missingConfirmedIngredient, selfReferencingVersion
    }

    private static let prefixes = [
        "dataSources": "ds", "datasetVersions": "dv", "products": "mp",
        "activeIngredients": "ai", "medicationIngredients": "mi", "atcCodes": "atc",
        "dosageForms": "df", "manufacturers": "mf", "marketingAuthorizationHolders": "mah",
        "regulatoryDocuments": "rd"
    ]

    static func verify(_ snapshot: [String: [[String: Any]]]) throws {
        // Swift String equality folds canonically equivalent Unicode spellings;
        // the web contract compares exact canonical-ID code units.
        var ids: [String: Set<Data>] = [:]
        for (collection, prefix) in prefixes {
            guard let records = snapshot[collection] else { throw Failure.malformedIdentity }
            var known = Set<Data>()
            known.reserveCapacity(records.count)
            for record in records {
                guard let id = record["id"] as? String, validID(id, prefix: prefix) else {
                    throw Failure.malformedIdentity
                }
                guard known.insert(Data(id.utf8)).inserted else { throw Failure.duplicateIdentity }
            }
            ids[collection] = known
        }

        func require(_ value: Any?, _ collection: String) throws {
            guard let value = value as? String, ids[collection]?.contains(Data(value.utf8)) == true else {
                throw Failure.missingReference
            }
        }

        func requireList(_ value: Any?, _ collection: String) throws {
            guard let entries = value as? [String] else { throw Failure.missingReference }
            for entry in entries { try require(entry, collection) }
        }

        func optionalRef(_ value: Any?, _ collection: String) throws {
            if let id = try presentID(value) { try require(id, collection) }
        }

        guard let version = snapshot["datasetVersions"], version.count == 1, let first = version.first else {
            throw Failure.malformedIdentity
        }
        try requireList(first["sourceIds"], "dataSources")
        if let prior = try presentID(first["previousVersionId"]) {
            guard validID(prior, prefix: "dv") else { throw Failure.malformedIdentity }
            guard let versionID = first["id"] as? String else { throw Failure.malformedIdentity }
            guard !prior.utf8.elementsEqual(versionID.utf8) else { throw Failure.selfReferencingVersion }
        }

        var documentOwners: [Data: Data] = [:]
        for document in snapshot["regulatoryDocuments", default: []] {
            try require(document["productId"], "products")
            if let documentID = document["id"] as? String, let owner = document["productId"] as? String {
                documentOwners[Data(documentID.utf8)] = Data(owner.utf8)
            }
        }

        for (collection, records) in snapshot where collection != "dataSources" && collection != "datasetVersions" {
            for record in records {
                try require(record["sourceId"], "dataSources")
                try require(record["datasetVersionId"], "datasetVersions")
                switch collection {
                case "products":
                    try optionalRef(record["dosageFormId"], "dosageForms")
                    try requireList(record["atcCodeIds"], "atcCodes")
                    try requireList(record["manufacturerIds"], "manufacturers")
                    try optionalRef(record["marketingAuthorizationHolderId"], "marketingAuthorizationHolders")
                    try requireList(record["regulatoryDocumentIds"], "regulatoryDocuments")
                    for id in record["regulatoryDocumentIds"] as? [String] ?? [] {
                        guard let productID = record["id"] as? String,
                              documentOwners[Data(id.utf8)] == Data(productID.utf8) else { throw Failure.wrongDocumentOwner }
                    }
                case "activeIngredients":
                    guard let mappings = record["externalMappings"] as? [[String: Any]] else {
                        throw Failure.missingReference
                    }
                    for mapping in mappings { try require(mapping["sourceId"], "dataSources") }
                case "medicationIngredients":
                    try require(record["productId"], "products")
                    let ingredient = try presentID(record["ingredientId"])
                    if let ingredient { try require(ingredient, "activeIngredients") }
                    else if record["mappingStatus"] as? String == "confirmed" { throw Failure.missingConfirmedIngredient }
                default: break
                }
            }
        }
    }

    private static func presentID(_ value: Any?) throws -> String? {
        guard let field = value as? [String: Any], let status = field["status"] as? String else {
            throw Failure.malformedIdentity
        }
        switch status {
        case "present":
            guard let id = field["value"] as? String else { throw Failure.malformedIdentity }
            return id
        case "missing", "unknown": return nil
        default: throw Failure.malformedIdentity
        }
    }

    static func validID(_ value: String, prefix: String) -> Bool {
        let pieces = value.split(separator: "\u{1f}", omittingEmptySubsequences: false)
        return pieces.count == 3 && pieces[0] == prefix && pieces.dropFirst().allSatisfy {
            !$0.isEmpty && $0.trimmingCharacters(in: .whitespacesAndNewlines) == $0 &&
                $0.unicodeScalars.allSatisfy { $0.value > 0x1f && $0.value != 0x7f }
        }
    }
}
