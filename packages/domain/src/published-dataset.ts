/**
 * Vendor-neutral, read-only contract for published reference dataset metadata.
 *
 * This module holds pure types only. The domain package stays dependency-free
 * and must not mention network, storage or vendor identifiers (enforced by
 * scripts/check-boundaries.mjs). Concrete readers are injected from
 * `@intermed/data-access`; contributor tests use the synthetic mock reader.
 */

import { canonicalJson } from './checksum';

/** Immutable descriptor of one published dataset bundle. */
export interface PublishedBundleDescriptor {
  /** Stable opaque identifier of the bundle record. */
  readonly id: string;
  /** Published dataset generation this bundle belongs to. */
  readonly datasetVersionId: string;
  /** File name reported by the publisher. */
  readonly fileName: string;
  /** Media type of the bundle bytes. */
  readonly contentType: string;
  /** Exact bundle size in bytes. */
  readonly byteSize: number;
  /** Publisher checksum of the bundle bytes, algorithm-prefixed. */
  readonly checksum: string;
  /** Absolute https location of the immutable bundle bytes. */
  readonly url: string;
}

/**
 * Published metadata of one dataset generation: the manifest a client needs
 * before downloading and activating a bundle.
 */
export interface PublishedDatasetManifest {
  /** Dataset key identifying the published reference collection. */
  readonly dataset: string;
  /** Stable opaque identifier of this generation. */
  readonly datasetVersionId: string;
  /** InterMED publication version of this generation. */
  readonly version: string;
  /** Source identifiers whose material this generation derives from. */
  readonly sourceIds: readonly string[];
  /** Upstream version when the source reports one. */
  readonly upstreamVersion: string | null;
  /** Upstream publication time when the source reports one. */
  readonly upstreamPublishedAt: string | null;
  /** InterMED publication time; never substituted by an upstream date. */
  readonly publishedAt: string | null;
  /** InterMED import time of the source material behind this generation. */
  readonly importedAt: string;
  /** Bundle integrity checksum required before client activation. */
  readonly checksum: string;
  /** Version of the data schema this generation follows. */
  readonly schemaVersion: string;
  /** Oldest client version able to consume this generation. */
  readonly minimumClientVersion: string;
  /** Published record counts per entity. */
  readonly recordCounts: Readonly<Record<string, number>>;
  /** Source-supplied coverage summary preserved verbatim, never widened. */
  readonly coverage: string;
  /** Rights approval reference required before publication. */
  readonly rightsApprovalReference: string;
  /** Clinical content review reference required before publication. */
  readonly clinicalReviewReference: string;
  /** Previous generation, used for rollback and lineage. */
  readonly previousVersionId: string | null;
  /** Strictly monotonic positive integer publication sequence number. */
  readonly sequence: number;
  /** Identifier of the offline publisher signing key used to sign this manifest. */
  readonly signingKeyId: string;
  /** Algorithm-prefixed base64url signature over the canonical manifest payload. */
  readonly signature: string;
}

/**
 * Manifest fields covered by the offline cryptographic signature.
 * Keep this exact projection in sync with `canonicalManifestPayload`.
 */
export type CanonicalManifestPayloadInput = Pick<
  PublishedDatasetManifest,
  | 'dataset'
  | 'datasetVersionId'
  | 'version'
  | 'sequence'
  | 'publishedAt'
  | 'importedAt'
  | 'checksum'
  | 'schemaVersion'
  | 'minimumClientVersion'
  | 'sourceIds'
  | 'recordCounts'
  | 'previousVersionId'
>;

/**
 * Deterministic canonical JSON payload signed offline by the publisher and
 * verified locally by every client. Covers the exact set of manifest fields
 * required for dataset authenticity, integrity, compatibility and anti-rollback.
 */
export function canonicalManifestPayload(
  manifest: CanonicalManifestPayloadInput,
): string {
  return canonicalJson({
    dataset: manifest.dataset,
    datasetVersionId: manifest.datasetVersionId,
    version: manifest.version,
    sequence: manifest.sequence,
    publishedAt: manifest.publishedAt ?? null,
    importedAt: manifest.importedAt,
    checksum: manifest.checksum,
    schemaVersion: manifest.schemaVersion,
    minimumClientVersion: manifest.minimumClientVersion,
    sourceIds: [...manifest.sourceIds],
    recordCounts: { ...manifest.recordCounts },
    previousVersionId: manifest.previousVersionId ?? null,
  });
}

/** Nothing is published here (yet). */
export interface PublishedDatasetAbsent {
  readonly status: 'absent';
  readonly reason: PublishedDatasetAbsentReason;
}

/** The reader could not establish what is published. */
export interface PublishedDatasetUnavailable {
  readonly status: 'unavailable';
  readonly reason: PublishedDatasetUnavailableReason;
}

export type PublishedDatasetAbsentReason = 'not-found' | 'not-published';

export type PublishedDatasetUnavailableReason =
  'denied' | 'invalid-response' | 'transport-error';

/**
 * Result of a published-dataset read: availability is explicit so callers can
 * never mistake "unknown" for "nothing to download" or for empty data.
 */
export type PublishedDatasetRead<T> =
  | { readonly status: 'available'; readonly value: T }
  | PublishedDatasetAbsent
  | PublishedDatasetUnavailable;

/** Read-only access to published reference dataset metadata. */
export interface PublishedDatasetReader {
  /** Manifest of the current published generation of a dataset. */
  getManifest(
    dataset: string,
  ): Promise<PublishedDatasetRead<PublishedDatasetManifest>>;
  /** Bundle descriptor of one dataset generation. */
  getBundleDescriptor(
    datasetVersionId: string,
  ): Promise<PublishedDatasetRead<PublishedBundleDescriptor>>;
}
