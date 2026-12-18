#if canImport(CryptoKit) && canImport(Darwin)
import CryptoKit
import Foundation

/// A validated download is still only a candidate, not an active catalogue.
/// The local store must apply source permissions and atomic activation before
/// the app can search or display it.
public struct NativeCatalogueCandidate: Sendable {
    public let manifest: NativeCatalogueManifest
    public let payload: Data
}

protocol NativeCatalogueLoading: Sendable {
    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate?
}

public struct AppleCatalogueLoader: NativeCatalogueLoading {
    private let transport = ShellTestCatalogueTransport()
    private let verify = CataloguePayloadVerifier(sha256: appleCatalogueDigest)

    private let account: AppleCatalogueAccount?
    private let generationIDs: [String]

    public init(account: AppleCatalogueAccount? = nil, generationIDs: [String] = []) {
        self.account = account
        self.generationIDs = generationIDs
    }

    /// Return nil only if the published immutable generation is still current.
    func checkAndDownload(currentIdentity: String?, currentChecksum: String?,
                          permits: @Sendable (NativeCatalogueManifest) -> Bool) async throws -> NativeCatalogueCandidate? {
        guard !generationIDs.isEmpty, let account, let credential = await account.credential() else {
            throw AppleCatalogueAccount.Failure.unauthorized
        }
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 90
        let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let metadataLimit = ShellTestCatalogueTransport.maxMetadataBytes
        let manifestData = try await boundedRead(transport.manifestRequest(identities: generationIDs), session: session, account: account, credential: credential, limit: metadataLimit)
        let manifest = try transport.decodeManifest(manifestData)
        guard permits(manifest) else { throw NativeCatalogueRuntime.Failure.noGrant }

        if manifest.identity.utf8.elementsEqual(currentIdentity?.utf8 ?? "".utf8) {
            // A publisher must not change immutable contents under the same ID.
            guard manifest.checksum == currentChecksum else { throw CataloguePayloadError.integrityMismatch }
            return nil
        }

        let descriptorData = try await boundedRead(transport.descriptorRequest(for: manifest),
                                                   session: session, account: account, credential: credential, limit: metadataLimit)
        let descriptor = try transport.decodeDescriptor(descriptorData, manifest: manifest)
        let bytes = try await boundedRead(transport.bundleRequest(for: descriptor),
                                          session: session, account: account, credential: credential, limit: descriptor.byteSize)
        let payload = try verify.verify(bytes, manifest: manifest, descriptor: descriptor)
        let snapshot = try CatalogueSnapshotEnvelope.verify(payload, manifest: manifest)
        try CatalogueSnapshotShape.verify(snapshot)
        try CatalogueSnapshotReferences.verify(snapshot)
        return NativeCatalogueCandidate(manifest: manifest, payload: payload)
    }

    private func boundedRead(_ sourceRequest: URLRequest, session: URLSession, account: AppleCatalogueAccount,
                             credential: AppleCatalogueAccount.Credential, limit: Int) async throws -> Data {
        guard credential.expires > .now, sourceRequest.url?.scheme == "https",
              sourceRequest.url?.host == "fra.cloud.appwrite.io"
        else { throw AppleCatalogueAccount.Failure.unauthorized }
        var request = sourceRequest
        request.setValue(credential.cookie, forHTTPHeaderField: "Cookie")
        AppleCatalogueAccount.applyClientHeaders(to: &request)
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.url == request.url
        else { throw CatalogueTransportError.invalidResponse }
        if http.statusCode == 401 || http.statusCode == 403 {
            await account.reject(credential)
            throw AppleCatalogueAccount.Failure.unauthorized
        }
        guard http.statusCode == 200 else { throw CatalogueTransportError.invalidResponse }
        guard response.expectedContentLength <= Int64(limit) else { throw CatalogueTransportError.responseTooLarge }
        var result = Data()
        if response.expectedContentLength > 0 { result.reserveCapacity(Int(response.expectedContentLength)) }
        for try await byte in bytes {
            guard result.count < limit else { throw CatalogueTransportError.responseTooLarge }
            result.append(byte)
        }
        return result
    }
}

final class NoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
#endif
