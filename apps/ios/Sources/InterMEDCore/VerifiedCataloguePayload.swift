import CZlib
import Foundation

public enum CataloguePayloadError: Error, Equatable, Sendable {
    case unexpectedSize, integrityMismatch, invalidCompression, expandedSizeLimit, invalidUTF8
}

/// Accept a single complete gzip member and never allocate the advertised expansion size.
public enum GzipCatalogueInflater {
    public static func decode(_ compressed: Data, limit: Int) throws -> Data {
        guard !compressed.isEmpty, compressed.count <= ShellTestCatalogueTransport.maxCompressedBytes
        else { throw CataloguePayloadError.unexpectedSize }
        guard limit >= 0, limit <= ShellTestCatalogueTransport.maxCatalogueBytes
        else { throw CataloguePayloadError.expandedSizeLimit }
        return try compressed.withUnsafeBytes { bytes in
            var stream = z_stream()
            let status = inflateInit2_(&stream, 15 + 16, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size))
            guard status == Z_OK else { throw CataloguePayloadError.invalidCompression }
            defer { inflateEnd(&stream) }
            stream.next_in = UnsafeMutablePointer(mutating: bytes.bindMemory(to: UInt8.self).baseAddress)
            stream.avail_in = UInt32(bytes.count)
            var slab = [UInt8](repeating: 0, count: 64 * 1024)
            var output = Data()
            while true {
                let (code, produced) = slab.withUnsafeMutableBufferPointer { block in
                    stream.next_out = block.baseAddress
                    stream.avail_out = UInt32(block.count)
                    let code = inflate(&stream, Z_NO_FLUSH)
                    return (code, block.count - Int(stream.avail_out))
                }
                guard produced <= limit - output.count else { throw CataloguePayloadError.expandedSizeLimit }
                output.append(contentsOf: slab.prefix(produced))
                if code == Z_STREAM_END {
                    guard stream.avail_in == 0 else { throw CataloguePayloadError.invalidCompression }
                    return output
                }
                guard code == Z_OK, produced > 0 else { throw CataloguePayloadError.invalidCompression }
            }
        }
    }
}

/// The manifest hash is over the exact uncompressed publisher bytes.
/// A gzip descriptor also pins the compressed size and SHA-256 independently.
public struct CataloguePayloadVerifier: Sendable {
    private let sha256: @Sendable (Data) -> String

    public init(sha256: @escaping @Sendable (Data) -> String) { self.sha256 = sha256 }

    public func verify(_ bytes: Data, manifest: NativeCatalogueManifest, descriptor: NativeCatalogueDescriptor) throws -> Data {
        guard manifest.identity == descriptor.versionID else { throw CatalogueTransportError.mismatchedVersion }
        guard bytes.count == descriptor.byteSize else { throw CataloguePayloadError.unexpectedSize }
        guard sha256(bytes) == descriptor.checksum else { throw CataloguePayloadError.integrityMismatch }
        let plain = descriptor.contentType == "application/gzip"
            ? try GzipCatalogueInflater.decode(bytes, limit: ShellTestCatalogueTransport.maxCatalogueBytes)
            : bytes
        guard sha256(plain) == manifest.checksum else { throw CataloguePayloadError.integrityMismatch }
        guard String(data: plain, encoding: .utf8) != nil else { throw CataloguePayloadError.invalidUTF8 }
        return plain
    }
}
