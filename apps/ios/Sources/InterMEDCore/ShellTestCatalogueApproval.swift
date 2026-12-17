import Foundation

/// An independently configured authorization for one identity-only Shell Test
/// generation. Nothing in a downloaded manifest can create this approval.
struct ShellTestCatalogueApproval: Sendable {
    enum Failure: Error, Equatable {
        case wrongGeneration, outsideValidity, missingEvidence, unsupportedScope
    }

    let generationID: String
    let checksum: String
    let rightsReference: String
    let clinicalReviewReference: String
    let validUntil: Date

    /// The caller must pass a snapshot that has already passed the envelope,
    /// exact shape and reference checks. Failures do not alter the local store.
    @discardableResult
    func check(_ snapshot: [String: [[String: Any]]], manifest: NativeCatalogueManifest, now: Date) throws -> Date {
        guard generationID.utf8.elementsEqual(manifest.identity.utf8), manifest.checksum == checksum,
              ShellTestCatalogueTransport.validChecksum(checksum),
              manifest.dataset == "anmdmr", let version = snapshot["datasetVersions"]?.first
        else { throw Failure.wrongGeneration }
        guard !rightsReference.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !clinicalReviewReference.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              rightsReference != "not-approved", clinicalReviewReference != "not-reviewed",
              manifest.rightsApprovalReference == rightsReference,
              manifest.clinicalReviewReference == clinicalReviewReference,
              version["rightsApprovalReference"] as? String == rightsReference,
              version["clinicalReviewReference"] as? String == clinicalReviewReference,
              snapshot["dataSources"]?.count == 1, let source = snapshot["dataSources"]?.first,
              present(source["licenseOrPermissionReference"]) == rightsReference,
              let attribution = present(source["attributionRequirements"]),
              !attribution.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { throw Failure.missingEvidence }

        let clock = ISO8601DateFormatter()
        clock.timeZone = TimeZone(secondsFromGMT: 0)
        clock.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard now < validUntil, let expiryText = present(source["permissionExpiresAt"]),
              let sourceExpiry = clock.date(from: expiryText),
              clock.string(from: sourceExpiry) == expiryText, now < sourceExpiry
        else { throw Failure.outsideValidity }

        let needs: Set<String> = ["display", "offline-cache"]
        guard source["sourceKey"] as? String == "anmdmr.nomenclator",
              source["importMethod"] as? String == "xlsx-identity-only",
              source["rightsStatus"] as? String == "granted",
              let allowed = source["allowedUses"] as? [String],
              let prohibited = source["prohibitedUses"] as? [String],
              needs.isSubset(of: allowed),
              needs.isDisjoint(with: prohibited),
              !allowed.contains("automated-test"),
              ["activeIngredients", "medicationIngredients", "atcCodes", "manufacturers",
               "marketingAuthorizationHolders", "regulatoryDocuments"]
                .allSatisfy({ snapshot[$0]?.isEmpty == true })
        else { throw Failure.unsupportedScope }

        for product in snapshot["products", default: []] {
            for field in [
                "route", "marketingAuthorizationHolderId", "authorizationNumber",
                "authorizationDate", "authorizationStatus", "presentationOrPackDescription"
            ] {
                guard (product[field] as? [String: Any])?["status"] as? String == "missing" else {
                    throw Failure.unsupportedScope
                }
            }
        }
        return min(validUntil, sourceExpiry)
    }

    private func present(_ value: Any?) -> String? {
        guard let field = value as? [String: Any], field["status"] as? String == "present" else { return nil }
        return field["value"] as? String
    }
}
