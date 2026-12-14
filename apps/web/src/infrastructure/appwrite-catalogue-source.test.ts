import { deriveStableId } from '@intermed/domain';
import { describe, expect, it, vi } from 'vitest';
import {
  createAppwriteBundleLoader,
  createAppwriteCatalogueSource,
  DEFAULT_SHELL_TEST_APPWRITE_CONFIG,
  isPublicResourceId,
  isTrustedAppwriteBundleUrl,
  isTrustedAppwriteEndpoint,
  isTrustedAppwriteTablesDbUrl,
  resolveAppwriteCatalogueConfig,
} from './appwrite-catalogue-source';

const strictDecoder = new TextDecoder('utf-8', {
  fatal: true,
  ignoreBOM: true,
});

function decodeBundleBytes(bytes: Uint8Array): string | null {
  try {
    return strictDecoder.decode(bytes);
  } catch {
    return null;
  }
}

describe('resolveAppwriteCatalogueConfig', () => {
  it('returns default public fixture IDs when no overrides are supplied', () => {
    expect(resolveAppwriteCatalogueConfig()).toEqual(
      DEFAULT_SHELL_TEST_APPWRITE_CONFIG,
    );
  });

  it('merges explicit public IDs, keeps strictly same-origin endpoint, and strips trailing slashes', () => {
    expect(
      resolveAppwriteCatalogueConfig(
        {
          endpoint: 'https://fra.cloud.appwrite.io/v1/',
          projectId: 'intermed-dev',
          publishedBucketId: 'published-datasets',
        },
        {
          endpoint: '/catalogue/v1/',
          databaseId: 'custom-db',
          versionsTableId: 'custom-versions',
          bundlesTableId: 'custom-bundles',
        },
      ),
    ).toEqual({
      endpoint: '/catalogue/v1',
      projectId: 'intermed-dev',
      databaseId: 'custom-db',
      versionsTableId: 'custom-versions',
      bundlesTableId: 'custom-bundles',
      bundleBucketId: 'published-datasets',
    });
  });

  it('rejects cross-origin endpoints, traversal paths, and credential-shaped values', () => {
    const fakeKey = ['standard', '_', 'f'.repeat(32)].join('');
    for (const badEndpoint of [
      '',
      '/',
      'http://fra.cloud.appwrite.io/v1',
      'https://fra.cloud.appwrite.io/v1',
      '//evil.example/v1',
      '/appwrite//v1',
      '/appwrite/../secret',
      '/appwrite/v1?key=1',
      `/appwrite/${fakeKey}`,
    ]) {
      expect(isTrustedAppwriteEndpoint(badEndpoint), badEndpoint).toBe(false);
      expect(() =>
        resolveAppwriteCatalogueConfig(undefined, { endpoint: badEndpoint }),
      ).toThrow('Untrusted Appwrite endpoint');
    }

    for (const badId of ['', '-bad', 'has space', fakeKey, 'a'.repeat(40)]) {
      expect(isPublicResourceId(badId), badId).toBe(false);
      expect(() =>
        resolveAppwriteCatalogueConfig(undefined, { projectId: badId }),
      ).toThrow('Invalid public Appwrite resource identifier');
    }
  });
});

describe('isTrustedAppwriteTablesDbUrl', () => {
  it('accepts only the two configured same-origin TablesDB catalogue tables', () => {
    const config = DEFAULT_SHELL_TEST_APPWRITE_CONFIG;
    expect(
      isTrustedAppwriteTablesDbUrl(
        '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows?queries[0]=%7B%7D',
        config,
      ),
    ).toBe(true);
    expect(
      isTrustedAppwriteTablesDbUrl(
        '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-bundles/rows?queries[0]=%7B%7D',
        config,
      ),
    ).toBe(true);
    for (const badUrl of [
      'https://fra.cloud.appwrite.io/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
      '/appwrite/v1/account',
      '/appwrite/v1/tablesdb/other-db/tables/dataset-versions/rows',
      '/appwrite/v1/tablesdb/intermed-datasets/tables/other-table/rows',
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows/../other',
    ]) {
      expect(isTrustedAppwriteTablesDbUrl(badUrl, config), badUrl).toBe(false);
    }
  });
});

describe('isTrustedAppwriteBundleUrl', () => {
  it('accepts only the exact Storage file view URL for the configured endpoint, bucket and project', () => {
    const config = DEFAULT_SHELL_TEST_APPWRITE_CONFIG;
    expect(
      isTrustedAppwriteBundleUrl(
        '/appwrite/v1/storage/buckets/published-datasets/files/bundle-v1/view?project=intermed-shell-test',
        config,
      ),
    ).toBe(true);
    for (const badUrl of [
      'https://evil.example/appwrite/v1/storage/buckets/published-datasets/files/bundle-v1/view?project=intermed-shell-test',
      '/appwrite/v1/storage/buckets/other-bucket/files/bundle-v1/view?project=intermed-shell-test',
      '/appwrite/v1/storage/buckets/published-datasets/files/bundle-v1/view?project=other-project',
      '/appwrite/v1/storage/buckets/published-datasets/files/../secret/view?project=intermed-shell-test',
      '/appwrite/v1/storage/buckets/published-datasets/files/a/b/view?project=intermed-shell-test',
      '/appwrite/v1/storage/buckets/published-datasets/files//view?project=intermed-shell-test',
    ]) {
      expect(isTrustedAppwriteBundleUrl(badUrl, config), badUrl).toBe(false);
    }
  });
});

describe('createAppwriteCatalogueSource', () => {
  it('wires AppwritePublishedDatasetReader (TablesDB) and Appwrite Storage bundle loader with public headers only', async () => {
    const derived = deriveStableId(
      'DatasetVersion',
      'source.synthetic',
      'synthetic-adapter-unit-v1',
    );
    expect(derived.ok).toBe(true);
    if (!derived.ok) return;
    const datasetVersionId = derived.id;
    const dataset = 'synthetic-medication-catalogue';
    const checksum = 'sha256:' + 'a'.repeat(64);
    const bundleText = '{"synthetic":true}';
    const byteSize = new TextEncoder().encode(bundleText).byteLength;
    const fileId = 'synthetic-bundle-adapter-unit-v1';
    const calls: { url: string; init: RequestInit | undefined }[] = [];

    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      if (
        url.includes('/tablesdb/intermed-datasets/tables/dataset-versions/')
      ) {
        return new Response(
          JSON.stringify({
            total: 1,
            rows: [
              {
                $id: 'version-row-1',
                datasetVersionId,
                dataset,
                version: 'synthetic-adapter-unit-v1',
                sourceIds: ['source.synthetic'],
                upstreamVersion: null,
                upstreamPublishedAt: null,
                publishedAt: '2026-01-01T00:00:00Z',
                importedAt: '2026-01-01T00:00:00Z',
                checksum,
                schemaVersion: '1.0.0',
                minimumClientVersion: '0.0.0',
                recordCounts: JSON.stringify({ products: 2 }),
                coverage: 'Synthetic test fixture',
                rightsApprovalReference: 'not-approved',
                clinicalReviewReference: 'not-reviewed',
                previousVersionId: null,
                status: 'published',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/tablesdb/intermed-datasets/tables/dataset-bundles/')) {
        return new Response(
          JSON.stringify({
            total: 1,
            rows: [
              {
                $id: 'bundle-row-1',
                datasetVersionId,
                fileId,
                fileName: `${fileId}.json`,
                contentType: 'application/json',
                byteSize,
                checksum,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (
        url ===
        `/appwrite/v1/storage/buckets/published-datasets/files/${fileId}/view?project=intermed-shell-test`
      ) {
        return new Response(bundleText, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const { reader, loader } = createAppwriteCatalogueSource({
      config: DEFAULT_SHELL_TEST_APPWRITE_CONFIG,
      decodeBundleBytes,
      fetchImpl,
    });

    const manifestResult = await reader.getManifest(dataset);
    expect(manifestResult.status).toBe('available');
    if (manifestResult.status !== 'available') return;
    expect(manifestResult.value.datasetVersionId).toBe(datasetVersionId);
    expect(manifestResult.value.recordCounts).toEqual({ products: 2 });

    const descriptorResult = await reader.getBundleDescriptor(
      manifestResult.value.datasetVersionId,
    );
    expect(descriptorResult.status).toBe('available');
    if (descriptorResult.status !== 'available') return;
    expect(descriptorResult.value.url).toBe(
      `/appwrite/v1/storage/buckets/published-datasets/files/${fileId}/view?project=intermed-shell-test`,
    );

    const loaded = await loader.loadBundle(descriptorResult.value);
    expect(loaded).toEqual({ status: 'available', text: bundleText });

    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call.init?.method).toBe('GET');
      expect(call.init?.cache).toBe('no-store');
      expect(call.init?.credentials).toBe('omit');
      expect(call.init?.redirect).toBe('error');
      const headers = call.init?.headers as Record<string, string>;
      expect(headers['X-Appwrite-Project']).toBe('intermed-shell-test');
      expect(headers['X-Appwrite-Key']).toBeUndefined();
    }
  });

  it('rejects redirected TablesDB responses as transport-error', async () => {
    const redirectedResponse = new Response('{}', { status: 200 });
    Object.defineProperty(redirectedResponse, 'redirected', { value: true });
    const { reader } = createAppwriteCatalogueSource({
      config: DEFAULT_SHELL_TEST_APPWRITE_CONFIG,
      decodeBundleBytes,
      fetchImpl: vi.fn<typeof fetch>(async () => redirectedResponse),
    });

    expect(await reader.getManifest('synthetic-medication-catalogue')).toEqual({
      status: 'unavailable',
      reason: 'transport-error',
    });
  });

  it('maps Storage loader failure modes honestly', async () => {
    const validUrl =
      '/appwrite/v1/storage/buckets/published-datasets/files/file-1/view?project=intermed-shell-test';
    const baseDescriptor = {
      id: 'bundle-1',
      datasetVersionId: 'dv-1',
      fileName: 'bundle.json',
      contentType: 'application/json',
      byteSize: 2,
      checksum: 'sha256:' + '0'.repeat(64),
      url: validUrl,
    };

    // Untrusted URL rejected without calling fetch.
    const spy = vi.fn<typeof fetch>();
    const untrustedLoader = createAppwriteBundleLoader({
      endpoint: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.endpoint,
      projectId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId,
      bundleBucketId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.bundleBucketId,
      decodeBundleBytes,
      fetchImpl: spy,
    });
    expect(
      await untrustedLoader.loadBundle({
        ...baseDescriptor,
        url: 'https://evil.example/bundle.json',
      }),
    ).toEqual({ status: 'unavailable', reason: 'invalid-response' });
    expect(spy).not.toHaveBeenCalled();

    // HTTP 404 -> absent/not-found.
    const notFoundLoader = createAppwriteBundleLoader({
      endpoint: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.endpoint,
      projectId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId,
      bundleBucketId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.bundleBucketId,
      decodeBundleBytes,
      fetchImpl: vi.fn<typeof fetch>(
        async () => new Response('missing', { status: 404 }),
      ),
    });
    expect(await notFoundLoader.loadBundle(baseDescriptor)).toEqual({
      status: 'absent',
      reason: 'not-found',
    });

    // HTTP 403 -> unavailable/denied.
    const deniedLoader = createAppwriteBundleLoader({
      endpoint: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.endpoint,
      projectId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId,
      bundleBucketId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.bundleBucketId,
      decodeBundleBytes,
      fetchImpl: vi.fn<typeof fetch>(
        async () => new Response('denied', { status: 403 }),
      ),
    });
    expect(await deniedLoader.loadBundle(baseDescriptor)).toEqual({
      status: 'unavailable',
      reason: 'denied',
    });

    // HTTP 503 -> unavailable/transport-error.
    const outageLoader = createAppwriteBundleLoader({
      endpoint: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.endpoint,
      projectId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId,
      bundleBucketId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.bundleBucketId,
      decodeBundleBytes,
      fetchImpl: vi.fn<typeof fetch>(
        async () => new Response('down', { status: 503 }),
      ),
    });
    expect(await outageLoader.loadBundle(baseDescriptor)).toEqual({
      status: 'unavailable',
      reason: 'transport-error',
    });

    // Network throw -> unavailable/transport-error.
    const networkErrorLoader = createAppwriteBundleLoader({
      endpoint: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.endpoint,
      projectId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId,
      bundleBucketId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.bundleBucketId,
      decodeBundleBytes,
      fetchImpl: vi.fn<typeof fetch>(async () => {
        throw new TypeError('Failed to fetch');
      }),
    });
    expect(await networkErrorLoader.loadBundle(baseDescriptor)).toEqual({
      status: 'unavailable',
      reason: 'transport-error',
    });

    // Invalid UTF-8 bytes -> unavailable/invalid-response.
    const invalidUtf8Loader = createAppwriteBundleLoader({
      endpoint: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.endpoint,
      projectId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId,
      bundleBucketId: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.bundleBucketId,
      decodeBundleBytes,
      fetchImpl: vi.fn<typeof fetch>(
        async () => new Response(new Uint8Array([0xff, 0xfe]), { status: 200 }),
      ),
    });
    expect(await invalidUtf8Loader.loadBundle(baseDescriptor)).toEqual({
      status: 'unavailable',
      reason: 'invalid-response',
    });
  });
});

describe('hosted Shell Test connection', () => {
  const endpoint = 'https://fra.cloud.appwrite.io/v1';
  const projectId = '6ac4b25b0012379cf3d0';
  const path = '/tablesdb/intermed-datasets/tables/dataset-versions/rows';
  const config = resolveAppwriteCatalogueConfig(undefined, {
    endpoint,
    projectId,
  });

  it('only accepts the exact regional endpoint for the designated Shell Test project', () => {
    expect(isTrustedAppwriteTablesDbUrl(endpoint + path, config)).toBe(true);
    expect(isTrustedAppwriteTablesDbUrl(endpoint + '/account', config)).toBe(
      false,
    );
    expect(
      isTrustedAppwriteTablesDbUrl(endpoint + path, {
        ...config,
        projectId: 'intermed-dev',
      }),
    ).toBe(false);
    expect(
      isTrustedAppwriteTablesDbUrl(
        'https://fra.cloud.appwrite.io.example.org/v1' + path,
        config,
      ),
    ).toBe(false);
  });

  it('verifies compressed bundle length and checksum before decoding', async () => {
    const { gzipSync } = await import('node:zlib');
    const { createHash } = await import('node:crypto');
    const expected = '{"synthetic":true}';
    const gzip = Uint8Array.from(gzipSync(expected));
    const checksum =
      'sha256:' + createHash('sha256').update(gzip).digest('hex');
    const derived = deriveStableId(
      'DatasetVersion',
      'source.synthetic',
      'gzip-fixture',
    );
    if (!derived.ok) throw new Error('Invalid fixture ID');
    const desc = {
      id: 'fixture',
      datasetVersionId: derived.id,
      fileName: 'fictional.json.gz',
      contentType: 'application/gzip',
      byteSize: gzip.length,
      checksum,
      url:
        endpoint +
        '/storage/buckets/published-datasets/files/fixture/view?project=' +
        projectId,
    };
    const download = vi.fn(async () => new Response(Uint8Array.from(gzip)));
    const loader = createAppwriteBundleLoader({
      ...config,
      decodeBundleBytes,
      fetchImpl: download,
    });
    await expect(loader.loadBundle(desc)).resolves.toEqual({
      status: 'available',
      text: expected,
      verifiedCompressedByteLength: gzip.length,
    });
    await expect(
      loader.loadBundle({ ...desc, byteSize: gzip.length - 1 }),
    ).resolves.toEqual({
      status: 'unavailable',
      reason: 'invalid-response',
    });
    await expect(
      loader.loadBundle({ ...desc, checksum: 'sha256:' + '0'.repeat(64) }),
    ).resolves.toEqual({
      status: 'unavailable',
      reason: 'invalid-response',
    });
    expect(download).toHaveBeenCalledWith(
      desc.url,
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    );
  });
});
