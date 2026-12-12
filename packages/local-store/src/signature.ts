import {
  canonicalManifestPayload,
  type PublishedDatasetManifest,
} from '@intermed/domain';

/**
 * Client-pinned cryptographic signature verification for published dataset
 * manifests.
 *
 * Uses only the standard browser Web Crypto API (`globalThis.crypto.subtle`)
 * with zero external dependencies and zero network calls. Fails closed when
 * `crypto.subtle` is unavailable, `signingKeyId` is unknown, the algorithm is
 * unsupported, or signature verification returns false.
 */

export type ManifestSignatureAlgorithm = 'ed25519' | 'ecdsa-p256';

export interface TrustedPublisherKey {
  readonly algorithm: ManifestSignatureAlgorithm;
  /**
   * Raw public key bytes:
   * - 32 bytes for Ed25519
   * - 65 bytes uncompressed SEC1 (0x04 || X || Y) for ECDSA P-256
   */
  readonly publicKey: Uint8Array;
}

/**
 * Map of trusted publisher `signingKeyId` values to raw public key bytes (32
 * bytes for Ed25519, 65 bytes uncompressed for ECDSA P-256) or explicit
 * algorithm-tagged key descriptors. Multiple active keys may be pinned at once
 * to support zero-downtime key rotation.
 */
export type TrustedPublisherKeys = Readonly<
  Record<string, Uint8Array | TrustedPublisherKey>
>;

const ED25519_PUBLIC_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;
const ECDSA_P256_PUBLIC_KEY_BYTES = 65;
const ECDSA_P256_SIGNATURE_BYTES = 64;

/**
 * Compiled production default trusted publisher public keys.
 *
 * Contains ONLY public key material; the corresponding private signing key
 * stays strictly offline outside Appwrite and client bundles. Add a new key ID
 * here before retiring an older key ID to rotate without breaking offline
 * clients.
 */
export const DEFAULT_TRUSTED_PUBLISHER_KEYS: TrustedPublisherKeys =
  Object.freeze({
    'intermed-prod-ed25519-2026-01': new Uint8Array([
      105, 12, 134, 173, 87, 227, 59, 225, 221, 62, 53, 115, 255, 115, 108, 11,
      125, 169, 208, 163, 210, 119, 159, 60, 5, 164, 25, 56, 246, 210, 58, 39,
    ]),
  });

function base64UrlChar(index: number): string {
  if (index < 26) return String.fromCharCode(65 + index);
  if (index < 52) return String.fromCharCode(97 + (index - 26));
  if (index < 62) return String.fromCharCode(48 + (index - 52));
  return index === 62 ? '-' : '_';
}

function base64UrlIndex(charCode: number): number {
  if (charCode >= 65 && charCode <= 90) return charCode - 65;
  if (charCode >= 97 && charCode <= 122) return charCode - 97 + 26;
  if (charCode >= 48 && charCode <= 57) return charCode - 48 + 52;
  if (charCode === 45) return 62;
  if (charCode === 95) return 63;
  return -1;
}

/**
 * Encode raw bytes to unpadded base64url without Node-only APIs.
 * Useful for deterministic test helpers and browser harness signing.
 */
export function encodeBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const remaining = bytes.length - i;
    out += base64UrlChar(b0 >> 2);
    out += base64UrlChar(((b0 & 0x03) << 4) | (b1 >> 4));
    if (remaining > 1) {
      out += base64UrlChar(((b1 & 0x0f) << 2) | (b2 >> 6));
    }
    if (remaining > 2) {
      out += base64UrlChar(b2 & 0x3f);
    }
  }
  return out;
}

/**
 * Strictly decode an unpadded base64url string. Rejects padding, whitespace,
 * non-base64url characters, invalid lengths, and non-canonical trailing bits.
 */
export function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  if (value.length === 0 || value.length % 4 === 1) return null;
  const outputLength = Math.floor((value.length * 3) / 4);
  const bytes = new Uint8Array(new ArrayBuffer(outputLength));
  let byteIndex = 0;

  for (let i = 0; i < value.length; i += 4) {
    const c0 = base64UrlIndex(value.charCodeAt(i));
    const c1 = base64UrlIndex(value.charCodeAt(i + 1));
    if (c0 < 0 || c1 < 0) return null;

    const remaining = value.length - i;
    if (remaining === 2) {
      // Unused lower 4 bits of c1 must be zero for canonical encoding.
      if ((c1 & 0x0f) !== 0) return null;
      bytes[byteIndex] = (c0 << 2) | (c1 >> 4);
      byteIndex += 1;
    } else if (remaining === 3) {
      const c2 = base64UrlIndex(value.charCodeAt(i + 2));
      if (c2 < 0) return null;
      // Unused lower 2 bits of c2 must be zero for canonical encoding.
      if ((c2 & 0x03) !== 0) return null;
      bytes[byteIndex] = (c0 << 2) | (c1 >> 4);
      bytes[byteIndex + 1] = ((c1 & 0x0f) << 4) | (c2 >> 2);
      byteIndex += 2;
    } else {
      const c2 = base64UrlIndex(value.charCodeAt(i + 2));
      const c3 = base64UrlIndex(value.charCodeAt(i + 3));
      if (c2 < 0 || c3 < 0) return null;
      bytes[byteIndex] = (c0 << 2) | (c1 >> 4);
      bytes[byteIndex + 1] = ((c1 & 0x0f) << 4) | (c2 >> 2);
      bytes[byteIndex + 2] = ((c2 & 0x03) << 6) | c3;
      byteIndex += 3;
    }
  }
  return bytes;
}

function parseSignatureField(signature: unknown): {
  readonly algorithm: ManifestSignatureAlgorithm;
  readonly bytes: Uint8Array<ArrayBuffer>;
} | null {
  if (typeof signature !== 'string') return null;
  const separator = signature.indexOf(':');
  if (separator <= 0 || separator === signature.length - 1) return null;
  const prefix = signature.slice(0, separator);
  if (prefix !== 'ed25519' && prefix !== 'ecdsa-p256') return null;
  const encoded = signature.slice(separator + 1);
  const bytes = decodeBase64Url(encoded);
  if (!bytes) return null;
  const expectedLength =
    prefix === 'ed25519' ? ED25519_SIGNATURE_BYTES : ECDSA_P256_SIGNATURE_BYTES;
  if (bytes.length !== expectedLength) return null;
  return { algorithm: prefix, bytes };
}

function resolveTrustedKey(
  entry: Uint8Array | TrustedPublisherKey | undefined,
): {
  readonly algorithm: ManifestSignatureAlgorithm;
  readonly publicKey: Uint8Array<ArrayBuffer>;
} | null {
  if (!entry) return null;
  let algorithm: ManifestSignatureAlgorithm;
  let raw: Uint8Array;
  if (entry instanceof Uint8Array) {
    raw = entry;
    if (raw.length === ED25519_PUBLIC_KEY_BYTES) {
      algorithm = 'ed25519';
    } else if (raw.length === ECDSA_P256_PUBLIC_KEY_BYTES && raw[0] === 0x04) {
      algorithm = 'ecdsa-p256';
    } else {
      return null;
    }
  } else if (
    typeof entry === 'object' &&
    (entry.algorithm === 'ed25519' || entry.algorithm === 'ecdsa-p256') &&
    entry.publicKey instanceof Uint8Array
  ) {
    algorithm = entry.algorithm;
    raw = entry.publicKey;
    if (algorithm === 'ed25519' && raw.length !== ED25519_PUBLIC_KEY_BYTES) {
      return null;
    }
    if (
      algorithm === 'ecdsa-p256' &&
      (raw.length !== ECDSA_P256_PUBLIC_KEY_BYTES || raw[0] !== 0x04)
    ) {
      return null;
    }
  } else {
    return null;
  }
  const copy = new Uint8Array(new ArrayBuffer(raw.length));
  copy.set(raw);
  return { algorithm, publicKey: copy };
}

/**
 * Verify a published manifest's offline cryptographic signature against the
 * client-pinned trusted publisher public keys using Web Crypto.
 *
 * Always fails closed (returns `false`, never throws) when `crypto.subtle` is
 * unavailable, `signingKeyId` is unknown, the algorithm does not match the
 * pinned key, or verification fails.
 */
export async function verifyManifestSignature(
  manifest: PublishedDatasetManifest,
  trustedPublisherKeys: TrustedPublisherKeys = DEFAULT_TRUSTED_PUBLISHER_KEYS,
): Promise<boolean> {
  const signingKeyId = manifest.signingKeyId;
  if (typeof signingKeyId !== 'string' || signingKeyId.trim().length === 0) {
    return false;
  }
  if (
    !Object.prototype.hasOwnProperty.call(trustedPublisherKeys, signingKeyId)
  ) {
    return false;
  }
  const parsedSignature = parseSignatureField(manifest.signature);
  if (!parsedSignature) return false;

  const trustedKey = resolveTrustedKey(trustedPublisherKeys[signingKeyId]);
  if (!trustedKey || trustedKey.algorithm !== parsedSignature.algorithm) {
    return false;
  }

  const subtle = globalThis.crypto?.subtle;
  if (
    !subtle ||
    typeof subtle.importKey !== 'function' ||
    typeof subtle.verify !== 'function'
  ) {
    return false;
  }

  try {
    const payloadText = canonicalManifestPayload(manifest);
    const payloadBytes = new TextEncoder().encode(payloadText);
    const payloadBuffer = new Uint8Array(new ArrayBuffer(payloadBytes.length));
    payloadBuffer.set(payloadBytes);

    if (trustedKey.algorithm === 'ed25519') {
      const cryptoKey = await subtle.importKey(
        'raw',
        trustedKey.publicKey,
        { name: 'Ed25519' },
        false,
        ['verify'],
      );
      return await subtle.verify(
        { name: 'Ed25519' },
        cryptoKey,
        parsedSignature.bytes,
        payloadBuffer,
      );
    }

    const cryptoKey = await subtle.importKey(
      'raw',
      trustedKey.publicKey,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    return await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      cryptoKey,
      parsedSignature.bytes,
      payloadBuffer,
    );
  } catch {
    return false;
  }
}
