/**
 * Appwrite row mapping parity contract between the publisher storage bridge
 * (`infra/appwrite/functions/import-anmdmr/src/storage-bridge.js`) and the
 * public dataset reader (`packages/data-access/src/appwrite-published-dataset-reader.ts`).
 *
 * Uses only fictional fixtures and the in-memory `FakeAppwriteRest` surface;
 * never contacts Appwrite or any network service. Verifies exact persisted
 * column projections, full-field round-trip parity, query wire parity, and
 * explicitly documents intentionally distinct validation and URL contracts
 * without modifying runtime behavior.
 */
import {
  createAppwritePublishedDatasetReader,
  type FetchLike,
} from '@intermed/data-access';
import {
  deserializeCatalogue,
  type PublishedBundleDescriptor,
  type PublishedDatasetManifest,
} from '@intermed/domain';
import {
  AmbiguousWriteError,
  PublicationConflictError,
  PublicationLeaseError,
} from '@intermed/importer';
import { createAppwriteStore } from '../../infra/appwrite/functions/import-anmdmr/src/appwrite-store.js';
import {
  bundleFileId,
  publicationRowId,
} from '../../infra/appwrite/functions/import-anmdmr/src/intent.js';
import {
  BUCKETS,
  DATABASE_ID,
  TABLES,
  TRUSTED_ENDPOINT,
  TRUSTED_PROJECT_ID,
} from '../../infra/appwrite/functions/import-anmdmr/src/runtime-config.js';
import {
  createPublishBridge,
  publicBundleDownloadUrl,
} from '../../infra/appwrite/functions/import-anmdmr/src/storage-bridge.js';
import { bytesToText, utf8Bytes } from './fake-appwrite-rest.mjs';
import {
  APPROVED_AT,
  createHarness,
  DATASET,
  describe,
  expect,
  it,
  SENTINEL,
  sha256Hex,
  SOURCE_VERSION,
  STAGE_OPERATION,
  TEST_CONFIG,
  type Harness,
} from './handler-fixtures';

const CANDIDATE_ID = 'dv\u001fsource.synthetic\u001fsynthetic-2026-10-06';
const PREVIOUS_ID = 'dv\u001fsource.synthetic\u001fsynthetic-2026-10-05';
const sha256 = { hash: sha256Hex };

interface LockHandle {
  lease: string;
  release: () => Promise<void>;
}

interface PublishPorts {
  readBaseline: () => Promise<unknown>;
  readPublishedDescriptor: (
    datasetVersionId: string,
  ) => Promise<PublishedBundleDescriptor | null>;
  readPublishedManifest: (
    datasetVersionId: string,
  ) => Promise<PublishedDatasetManifest | null>;
  acquirePublicationLock: () => Promise<LockHandle>;
  writeBundleFile: (
    lease: string,
    id: string,
    name: string,
    bytes: Uint8Array,
  ) => Promise<void>;
  writeDescriptorRow: (
    lease: string,
    id: string,
    descriptor: PublishedBundleDescriptor,
  ) => Promise<void>;
  writeManifestRow: (
    lease: string,
    id: string,
    manifest: PublishedDatasetManifest,
  ) => Promise<void>;
}

function createBridge(harness: Harness): PublishPorts {
  const store = createAppwriteStore({
    fetch: harness.rest.fetch as unknown as typeof fetch,
    endpoint: TRUSTED_ENDPOINT,
    projectId: TRUSTED_PROJECT_ID,
    serverKey: SENTINEL,
  });
  const bridge = createPublishBridge({
    store,
    sha256,
    deserializeCatalogue,
    log: () => undefined,
    config: {
      ...TEST_CONFIG,
      syntheticAllowlist: [...TEST_CONFIG.syntheticAllowlist],
    },
    dataset: DATASET,
    stageOperationId: STAGE_OPERATION,
    issuedAt: '2026-10-07T09:00:00Z',
    randomToken: () => 'f'.repeat(48),
    candidateVersionId: CANDIDATE_ID,
    baselineVersionId: null,
    baselineFingerprint: null,
    publicationTimestamp: APPROVED_AT,
    newPublicationConflict: () => new PublicationConflictError(),
    newAmbiguousWrite: () => new AmbiguousWriteError(),
    newPublicationLease: () => new PublicationLeaseError(),
  }) as unknown as { ports: PublishPorts };
  return bridge.ports;
}

function createPublicReader(harness: Harness) {
  return createAppwritePublishedDatasetReader({
    endpoint: TRUSTED_ENDPOINT,
    projectId: TRUSTED_PROJECT_ID,
    databaseId: DATABASE_ID,
    versionsTableId: TABLES.publishedVersions,
    bundlesTableId: TABLES.publishedBundles,
    bundleBucketId: BUCKETS.published,
    fetchLike: harness.rest.fetch as unknown as FetchLike,
  });
}

function manifestFixture(
  overrides: Partial<PublishedDatasetManifest> = {},
): PublishedDatasetManifest {
  return {
    dataset: DATASET,
    datasetVersionId: CANDIDATE_ID,
    version: SOURCE_VERSION,
    sourceIds: ['source.synthetic', 'source.synthetic.aux'],
    upstreamVersion: 'FICT-UPSTREAM-2026-10',
    upstreamPublishedAt: '2026-10-05T08:30:00Z',
    publishedAt: APPROVED_AT,
    importedAt: '2026-10-06T00:00:00Z',
    checksum: `sha256:${'a'.repeat(64)}`,
    schemaVersion: 'medication-catalogue-1',
    minimumClientVersion: '0.1.0',
    recordCounts: {
      dataSources: 1,
      datasetVersions: 1,
      products: 3,
      activeIngredients: 2,
      medicationIngredients: 2,
      atcCodes: 1,
      dosageForms: 1,
      manufacturers: 1,
      marketingAuthorizationHolders: 1,
      regulatoryDocuments: 0,
    },
    coverage: 'Fictional coverage only. Not for clinical use.',
    rightsApprovalReference: 'FICT-APPROVAL-0001',
    clinicalReviewReference: 'FICT-REVIEW-0001',
    previousVersionId: PREVIOUS_ID,
    ...overrides,
  };
}

function descriptorFixture(byteSize: number): PublishedBundleDescriptor {
  return {
    id: 'd'.repeat(36),
    datasetVersionId: CANDIDATE_ID,
    fileName: 'bundle-synthetic-2026-10-06.json',
    contentType: 'application/json',
    byteSize,
    checksum: `sha256:${'b'.repeat(64)}`,
    url: publicBundleDownloadUrl(bundleFileId(sha256, CANDIDATE_ID)),
  };
}

function nonSystemColumns(
  row: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!row) return {};
  return Object.fromEntries(
    Object.entries(row).filter(([key]) => !key.startsWith('$')),
  );
}

function sentQueries(search: string): string[] {
  const params = new URLSearchParams(search);
  const queries: string[] = [];
  for (const [key, value] of params.entries()) {
    if (key === 'queries[]' || /^queries\[\d+\]$/.test(key)) {
      queries.push(value);
    }
  }
  return queries;
}

describe('Appwrite row mapping parity (storage-bridge <-> public reader)', () => {
  it('round-trips a full fictional manifest with exact persisted columns and 16-field reader parity', async () => {
    const harness = createHarness();
    try {
      const ports = createBridge(harness);
      const reader = createPublicReader(harness);
      const input = manifestFixture();

      const lock = await ports.acquirePublicationLock();
      await ports.writeManifestRow(lock.lease, CANDIDATE_ID, input);
      await lock.release();

      const expectedRowId = publicationRowId(sha256, CANDIDATE_ID);
      const stored = harness.rest.rows
        .get(TABLES.publishedVersions)
        ?.get(expectedRowId);
      expect(stored).toBeDefined();
      expect(stored?.$permissions).toEqual(['read("any")']);
      expect(nonSystemColumns(stored)).toEqual({
        dataset: input.dataset,
        datasetVersionId: input.datasetVersionId,
        version: input.version,
        sourceIds: input.sourceIds,
        upstreamVersion: input.upstreamVersion,
        upstreamPublishedAt: input.upstreamPublishedAt,
        publishedAt: input.publishedAt,
        importedAt: input.importedAt,
        checksum: input.checksum,
        schemaVersion: input.schemaVersion,
        minimumClientVersion: input.minimumClientVersion,
        recordCounts: JSON.stringify(input.recordCounts),
        coverage: input.coverage,
        rightsApprovalReference: input.rightsApprovalReference,
        clinicalReviewReference: input.clinicalReviewReference,
        previousVersionId: input.previousVersionId,
        status: 'published',
      });

      const publisherRead = await ports.readPublishedManifest(CANDIDATE_ID);
      const publicRead = await reader.getManifest(DATASET);
      expect(publisherRead).toEqual(input);
      expect(publicRead).toEqual({ status: 'available', value: input });
    } finally {
      harness.dispose();
    }
  });

  it('omits null optional manifest columns on write and normalizes them back to null on both readers', async () => {
    const harness = createHarness();
    try {
      const ports = createBridge(harness);
      const reader = createPublicReader(harness);
      const input = manifestFixture({
        upstreamVersion: null,
        upstreamPublishedAt: null,
        publishedAt: null,
        previousVersionId: null,
      });

      const lock = await ports.acquirePublicationLock();
      await ports.writeManifestRow(lock.lease, CANDIDATE_ID, input);
      await lock.release();

      const stored = harness.rest.rows
        .get(TABLES.publishedVersions)
        ?.get(publicationRowId(sha256, CANDIDATE_ID));
      const columns = nonSystemColumns(stored);
      expect('upstreamVersion' in columns).toBe(false);
      expect('upstreamPublishedAt' in columns).toBe(false);
      expect('publishedAt' in columns).toBe(false);
      expect('previousVersionId' in columns).toBe(false);
      expect(columns.status).toBe('published');

      expect(await ports.readPublishedManifest(CANDIDATE_ID)).toEqual(input);
      expect(await reader.getManifest(DATASET)).toEqual({
        status: 'available',
        value: input,
      });
    } finally {
      harness.dispose();
    }
  });

  it('persists exact bundle descriptor columns and documents /download vs /view URL divergence', async () => {
    const harness = createHarness();
    try {
      const ports = createBridge(harness);
      const reader = createPublicReader(harness);
      const bytes = utf8Bytes('{"syntheticBundle":true}');
      const input = descriptorFixture(bytes.length);
      const expectedFileId = bundleFileId(sha256, CANDIDATE_ID);

      const lock = await ports.acquirePublicationLock();
      await ports.writeBundleFile(
        lock.lease,
        CANDIDATE_ID,
        input.fileName,
        bytes,
      );
      await ports.writeDescriptorRow(lock.lease, CANDIDATE_ID, input);
      await lock.release();

      const stored = harness.rest.rows
        .get(TABLES.publishedBundles)
        ?.get(input.id);
      expect(stored?.$permissions).toEqual(['read("any")']);
      expect(nonSystemColumns(stored)).toEqual({
        datasetVersionId: input.datasetVersionId,
        fileId: expectedFileId,
        fileName: input.fileName,
        contentType: input.contentType,
        byteSize: input.byteSize,
        checksum: input.checksum,
      });

      const publisherRead = await ports.readPublishedDescriptor(CANDIDATE_ID);
      const publicRead = await reader.getBundleDescriptor(CANDIDATE_ID);
      expect(publisherRead).not.toBeNull();
      expect(publicRead.status).toBe('available');
      if (!publisherRead || publicRead.status !== 'available') return;

      const { url: publisherUrl, ...publisherMeta } = publisherRead;
      const { url: readerUrl, ...readerMeta } = publicRead.value;
      const { url: _inputUrl, ...inputMeta } = input;
      void _inputUrl;
      expect(publisherMeta).toEqual(inputMeta);
      expect(readerMeta).toEqual(inputMeta);

      // Contract discrepancy preserved as-is: publisher bridge builds /download,
      // while the public reader builds /view with URI-encoded segments.
      expect(publisherUrl).toBe(
        `${TRUSTED_ENDPOINT}/storage/buckets/${BUCKETS.published}/files/${expectedFileId}/download?project=${TRUSTED_PROJECT_ID}`,
      );
      expect(readerUrl).toBe(
        `${TRUSTED_ENDPOINT}/storage/buckets/${encodeURIComponent(BUCKETS.published)}/files/${encodeURIComponent(expectedFileId)}/view?project=${encodeURIComponent(TRUSTED_PROJECT_ID)}`,
      );

      const authHeaders = { 'X-Appwrite-Project': TRUSTED_PROJECT_ID };
      const fromPublisher = await harness.rest.fetch(publisherUrl, {
        headers: authHeaders,
      });
      const fromReader = await harness.rest.fetch(readerUrl, {
        headers: authHeaders,
      });
      expect(fromPublisher.ok).toBe(true);
      expect(fromReader.ok).toBe(true);
      expect(
        bytesToText(new Uint8Array(await fromPublisher.arrayBuffer())),
      ).toBe('{"syntheticBundle":true}');
      expect(bytesToText(new Uint8Array(await fromReader.arrayBuffer()))).toBe(
        '{"syntheticBundle":true}',
      );
    } finally {
      harness.dispose();
    }
  });

  it('decodes string-encoded bigint byteSize identically in both adapters', async () => {
    const harness = createHarness();
    try {
      const ports = createBridge(harness);
      const reader = createPublicReader(harness);
      const fileId = bundleFileId(sha256, CANDIDATE_ID);

      harness.seedRow(TABLES.publishedBundles, 'b'.repeat(36), {
        $permissions: ['read("any")'],
        datasetVersionId: CANDIDATE_ID,
        fileId,
        fileName: 'bundle-bigint.json',
        contentType: 'application/json',
        byteSize: '4096',
        checksum: `sha256:${'c'.repeat(64)}`,
      });

      const publisherRead = await ports.readPublishedDescriptor(CANDIDATE_ID);
      const publicRead = await reader.getBundleDescriptor(CANDIDATE_ID);
      expect(publisherRead?.byteSize).toBe(4096);
      expect(publicRead.status).toBe('available');
      if (publicRead.status === 'available') {
        expect(publicRead.value.byteSize).toBe(4096);
      }
    } finally {
      harness.dispose();
    }
  });

  it('sends byte-identical Appwrite SDK query JSON for bundle descriptor lookups', async () => {
    const harness = createHarness();
    try {
      const ports = createBridge(harness);
      const reader = createPublicReader(harness);

      await ports.readPublishedDescriptor(CANDIDATE_ID);
      await reader.getBundleDescriptor(CANDIDATE_ID);

      const bundleGets = harness.rest.calls.filter(
        (call: { method: string; path: string }) =>
          call.method === 'GET' &&
          call.path.endsWith(`/tables/${TABLES.publishedBundles}/rows`),
      );
      expect(bundleGets).toHaveLength(2);
      const publisherQueries = sentQueries(bundleGets[0]?.search ?? '');
      const readerQueries = sentQueries(bundleGets[1]?.search ?? '');
      expect(publisherQueries).toEqual(readerQueries);
      expect(publisherQueries).toEqual([
        JSON.stringify({
          method: 'equal',
          attribute: 'datasetVersionId',
          values: [CANDIDATE_ID],
        }),
        JSON.stringify({ method: 'limit', values: [1] }),
      ]);
    } finally {
      harness.dispose();
    }
  });

  it('preserves distinct validation: public reader rejects negative recordCounts and byteSize while publisher projection does not', async () => {
    const harness = createHarness();
    try {
      const ports = createBridge(harness);
      const reader = createPublicReader(harness);
      const manifestRowId = publicationRowId(sha256, CANDIDATE_ID);

      harness.seedRow(TABLES.publishedVersions, manifestRowId, {
        $permissions: ['read("any")'],
        dataset: DATASET,
        datasetVersionId: CANDIDATE_ID,
        version: SOURCE_VERSION,
        sourceIds: ['source.synthetic'],
        publishedAt: APPROVED_AT,
        importedAt: '2026-10-06T00:00:00Z',
        checksum: `sha256:${'a'.repeat(64)}`,
        schemaVersion: 'medication-catalogue-1',
        minimumClientVersion: '0.1.0',
        recordCounts: JSON.stringify({ products: -1 }),
        coverage: 'Fictional coverage only. Not for clinical use.',
        rightsApprovalReference: 'FICT-APPROVAL-0001',
        clinicalReviewReference: 'FICT-REVIEW-0001',
        status: 'published',
      });
      harness.seedRow(TABLES.publishedBundles, 'e'.repeat(36), {
        $permissions: ['read("any")'],
        datasetVersionId: CANDIDATE_ID,
        fileId: bundleFileId(sha256, CANDIDATE_ID),
        fileName: 'bundle-negative.json',
        contentType: 'application/json',
        byteSize: -5,
        checksum: `sha256:${'b'.repeat(64)}`,
      });

      expect(await reader.getManifest(DATASET)).toEqual({
        status: 'unavailable',
        reason: 'invalid-response',
      });
      expect(await reader.getBundleDescriptor(CANDIDATE_ID)).toEqual({
        status: 'unavailable',
        reason: 'invalid-response',
      });

      const publisherManifest = await ports.readPublishedManifest(CANDIDATE_ID);
      const publisherDescriptor =
        await ports.readPublishedDescriptor(CANDIDATE_ID);
      expect(publisherManifest?.recordCounts).toEqual({ products: -1 });
      expect(publisherDescriptor?.byteSize).toBe(-5);
    } finally {
      harness.dispose();
    }
  });

  it('preserves distinct legacy fallback $id length limit (>36 chars rejected by publisher, accepted by public reader)', async () => {
    const harness = createHarness();
    try {
      const ports = createBridge(harness);
      const reader = createPublicReader(harness);
      const oversizedLegacyRowId = 'legacy-row-id-exceeding-36-characters';
      expect(oversizedLegacyRowId.length).toBeGreaterThan(36);

      harness.seedRow(TABLES.publishedVersions, oversizedLegacyRowId, {
        $permissions: ['read("any")'],
        dataset: DATASET,
        version: SOURCE_VERSION,
        sourceIds: ['source.synthetic'],
        publishedAt: APPROVED_AT,
        importedAt: '2026-10-06T00:00:00Z',
        checksum: `sha256:${'a'.repeat(64)}`,
        schemaVersion: 'medication-catalogue-1',
        minimumClientVersion: '0.1.0',
        recordCounts: JSON.stringify({ products: 1 }),
        coverage: 'Fictional coverage only. Not for clinical use.',
        rightsApprovalReference: 'FICT-APPROVAL-0001',
        clinicalReviewReference: 'FICT-REVIEW-0001',
        status: 'published',
      });

      const publicRead = await reader.getManifest(DATASET);
      expect(publicRead.status).toBe('available');
      if (publicRead.status === 'available') {
        expect(publicRead.value.datasetVersionId).toBe(oversizedLegacyRowId);
      }

      await expect(ports.readBaseline()).rejects.toThrow(
        'manifest physical row id invalid',
      );
    } finally {
      harness.dispose();
    }
  });
});
