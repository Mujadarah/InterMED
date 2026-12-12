import type { PublishedDatasetManifest } from '@intermed/domain';

/**
 * Unwired verification prototype. No runtime source, public key enrollment,
 * signing credentials, or persistent rollback state is introduced here.
 */
export interface PreviewManifestSignature {
  readonly manifest: PublishedDatasetManifest;
  readonly sequence: number;
  readonly keyId: string;
  /** Raw Web Crypto P-256 signature bytes. */
  readonly signature: Uint8Array<ArrayBuffer>;
}

export type PreviewManifestDecision =
  | 'verified'
  | 'invalid-sequence'
  | 'unknown-key'
  | 'invalid-signature'
  | 'sequence-not-newer';

/** Explicit, versioned projection; never sign incidental object properties. */
export function previewManifestBytes(
  manifest: PublishedDatasetManifest,
  sequence: number,
  keyId: string,
): Uint8Array<ArrayBuffer> {
  const countPairs = Object.entries(manifest.recordCounts).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return new TextEncoder().encode(
    JSON.stringify([
      'intermed-published-manifest-preview-v1',
      keyId,
      sequence,
      manifest.dataset,
      manifest.datasetVersionId,
      manifest.version,
      manifest.sourceIds,
      manifest.upstreamVersion,
      manifest.upstreamPublishedAt,
      manifest.publishedAt,
      manifest.importedAt,
      manifest.checksum,
      manifest.schemaVersion,
      manifest.minimumClientVersion,
      countPairs,
      manifest.coverage,
      manifest.rightsApprovalReference,
      manifest.clinicalReviewReference,
      manifest.previousVersionId,
    ]),
  );
}

/**
 * Verify against a caller's pinned public keys and trusted sequence for this
 * dataset. The caller must persist the sequence atomically with activation;
 * this preflight helper performs no writes and cannot activate a dataset.
 */
export async function verifyPreviewManifest(
  input: PreviewManifestSignature,
  trustedKeys: ReadonlyMap<string, CryptoKey>,
  lastAcceptedSequence: number,
  subtle: SubtleCrypto,
): Promise<PreviewManifestDecision> {
  const { sequence, keyId, signature, manifest } = input;
  if (
    !Number.isSafeInteger(sequence) ||
    sequence <= 0 ||
    !Number.isSafeInteger(lastAcceptedSequence) ||
    lastAcceptedSequence < 0
  ) {
    return 'invalid-sequence';
  }
  const key = trustedKeys.get(keyId);
  if (!key || key.type !== 'public') return 'unknown-key';
  const algorithm = key.algorithm as EcKeyAlgorithm;
  if (
    algorithm.name !== 'ECDSA' ||
    algorithm.namedCurve !== 'P-256' ||
    !key.usages.includes('verify') ||
    signature.byteLength !== 64
  ) {
    return 'invalid-signature';
  }
  try {
    const verified = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      signature,
      previewManifestBytes(manifest, sequence, keyId),
    );
    if (!verified) return 'invalid-signature';
  } catch {
    return 'invalid-signature';
  }
  return sequence <= lastAcceptedSequence ? 'sequence-not-newer' : 'verified';
}
