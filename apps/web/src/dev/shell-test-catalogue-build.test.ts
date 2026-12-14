import { describe, expect, it } from 'vitest';
import {
  checkBundle,
  checkManifest,
  decodeBundleBytes,
  SYNTHETIC_DATASET,
} from '@intermed/local-store';
import {
  createAppwriteCatalogueSource,
  DEFAULT_SHELL_TEST_APPWRITE_CONFIG,
} from '../infrastructure/appwrite-catalogue-source';
import {
  buildAppwriteContractState,
  dispatchAppwriteContractRequest,
  prepareAppwriteCatalogueVersion,
  SHELL_TEST_CATALOGUE_LABEL,
} from './shell-test-catalogue-files';
import {
  SHELL_TEST_CATALOGUE_MODE,
  shellTestCataloguePlugin,
} from './shell-test-catalogue-build';

describe('Appwrite-contract fixture', () => {
  it('serves valid TablesDB version/bundle rows and immutable Storage bytes to the real Appwrite adapter', async () => {
    const v1 = await prepareAppwriteCatalogueVersion({
      label: SHELL_TEST_CATALOGUE_LABEL,
      publishedAt: '2026-01-01T00:00:00Z',
    });
    const v2 = await prepareAppwriteCatalogueVersion({
      label: 'shell-test-v2',
      publishedAt: '2026-01-02T00:00:00Z',
    });
    const state = buildAppwriteContractState([v1, v2]);

    const { reader, loader } = createAppwriteCatalogueSource({
      config: DEFAULT_SHELL_TEST_APPWRITE_CONFIG,
      decodeBundleBytes,
      fetchImpl: async (input, init) => {
        const parsed = new URL(String(input), 'http://localhost');
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const res = dispatchAppwriteContractRequest(
          {
            method: init?.method ?? 'GET',
            pathname: parsed.pathname,
            searchParams: parsed.searchParams,
            headers,
          },
          state,
        );
        if (!res) return new Response('Not found', { status: 404 });
        return new Response(res.body, {
          status: res.status,
          headers: { 'Content-Type': res.contentType },
        });
      },
    });

    // Latest published version by publishedAt descending must be v2.
    const manifestResult = await reader.getManifest(SYNTHETIC_DATASET);
    expect(manifestResult.status).toBe('available');
    if (manifestResult.status !== 'available') return;
    expect(checkManifest(manifestResult.value, SYNTHETIC_DATASET)).toBeNull();
    expect(manifestResult.value.version).toBe('synthetic-shell-test-v2');

    const descriptorResult = await reader.getBundleDescriptor(
      manifestResult.value.datasetVersionId,
    );
    expect(descriptorResult.status).toBe('available');
    if (descriptorResult.status !== 'available') return;

    const loaded = await loader.loadBundle(descriptorResult.value);
    expect(loaded.status).toBe('available');
    if (loaded.status !== 'available') return;

    const validated = await checkBundle(manifestResult.value, loaded.text);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.synthetic).toBe(true);
      expect(
        validated.snapshot.products.map((product) => product.commercialName),
      ).toEqual(['Fictivol shell-test-v2', 'Placebex shell-test-v2']);
    }
  });

  it('rejects requests carrying an X-Appwrite-Key header or wrong project ID', async () => {
    const v1 = await prepareAppwriteCatalogueVersion();
    const state = buildAppwriteContractState([v1]);
    const path =
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows';

    const withKey = dispatchAppwriteContractRequest(
      {
        method: 'GET',
        pathname: path,
        searchParams: new URLSearchParams(),
        headers: {
          'X-Appwrite-Project': DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId,
          'X-Appwrite-Key': 'forbidden-browser-key',
        },
      },
      state,
    );
    expect(withKey?.status).toBe(403);

    const wrongProject = dispatchAppwriteContractRequest(
      {
        method: 'GET',
        pathname: path,
        searchParams: new URLSearchParams(),
        headers: { 'X-Appwrite-Project': 'wrong-project' },
      },
      state,
    );
    expect(wrongProject?.status).toBe(401);
  });

  it('denies non-catalogue routes, malformed fileIds, and non-GET methods (never a generic proxy)', async () => {
    const v1 = await prepareAppwriteCatalogueVersion();
    const state = buildAppwriteContractState([v1]);
    const projectHeaders = {
      'X-Appwrite-Project': DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId,
    };

    for (const blockedPath of [
      '/appwrite/v1/account',
      '/appwrite/v1/tablesdb/other-db/tables/dataset-versions/rows',
      '/appwrite/v1/tablesdb/intermed-datasets/tables/other-table/rows',
      '/appwrite/v1/storage/buckets/other-bucket/files/synthetic-bundle-shell-test-v1/view',
    ]) {
      const response = dispatchAppwriteContractRequest(
        {
          method: 'GET',
          pathname: blockedPath,
          searchParams: new URLSearchParams({
            project: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId,
          }),
          headers: projectHeaders,
        },
        state,
      );
      expect(response?.status, blockedPath).toBe(404);
    }

    const traversalFile = dispatchAppwriteContractRequest(
      {
        method: 'GET',
        pathname:
          '/appwrite/v1/storage/buckets/published-datasets/files/..%2Fsecret/view',
        searchParams: new URLSearchParams({
          project: DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId,
        }),
        headers: projectHeaders,
      },
      state,
    );
    expect(traversalFile?.status).toBe(400);

    const postMethod = dispatchAppwriteContractRequest(
      {
        method: 'POST',
        pathname:
          '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
        searchParams: new URLSearchParams(),
        headers: projectHeaders,
      },
      state,
    );
    expect(postMethod?.status).toBe(405);
  });
});

describe('shellTestCataloguePlugin', () => {
  it('stays completely inert outside shell-test-catalogue mode', () => {
    const prodPlugin = shellTestCataloguePlugin('production');
    const configHook = prodPlugin.config;
    expect(typeof configHook).toBe('function');
    if (typeof configHook === 'function') {
      expect(
        configHook.call(
          {} as never,
          {},
          { command: 'build', mode: 'production' },
        ),
      ).toBeUndefined();
    }

    const enabledPlugin = shellTestCataloguePlugin(SHELL_TEST_CATALOGUE_MODE, {
      INTERMED_SHELL_TEST_PROJECT_ID: 'custom-public-project',
    });
    const enabledConfigHook = enabledPlugin.config;
    expect(typeof enabledConfigHook).toBe('function');
    if (typeof enabledConfigHook === 'function') {
      const result = enabledConfigHook.call(
        {} as never,
        {},
        { command: 'build', mode: SHELL_TEST_CATALOGUE_MODE },
      ) as { define?: Record<string, string> } | undefined;
      expect(result?.define?.['__INTERMED_SHELL_TEST_APPWRITE__']).toContain(
        'custom-public-project',
      );
    }
  });
});

describe('hosted Shell Test ANMDMR build', () => {
  const environment = {
    INTERMED_SHELL_TEST_ENDPOINT: '/appwrite/v1',
    INTERMED_SHELL_TEST_PROJECT_ID: 'hosted-test-project',
    INTERMED_SHELL_TEST_DATABASE_ID: 'catalogue',
    INTERMED_SHELL_TEST_VERSIONS_TABLE_ID: 'versions',
    INTERMED_SHELL_TEST_BUNDLES_TABLE_ID: 'bundles',
    INTERMED_SHELL_TEST_BUCKET_ID: 'published',
  };

  it('fails closed without explicit public configuration or with a cross-origin endpoint', () => {
    expect(() => shellTestCataloguePlugin('shell-test-anmdmr', {})).toThrow(
      'requires all six public Appwrite settings',
    );
    expect(() =>
      shellTestCataloguePlugin('shell-test-anmdmr', {
        ...environment,
        INTERMED_SHELL_TEST_ENDPOINT: 'https://other.invalid/appwrite/v1',
      }),
    ).toThrow('Untrusted Appwrite endpoint');
  });

  it('injects hosted configuration without installing or packaging fixtures', async () => {
    const plugin = shellTestCataloguePlugin('shell-test-anmdmr', environment);
    if (
      typeof plugin.config !== 'function' ||
      typeof plugin.configureServer !== 'function' ||
      typeof plugin.configurePreviewServer !== 'function' ||
      typeof plugin.writeBundle !== 'function'
    )
      throw new Error('Expected catalogue build hooks');
    expect(
      plugin.config.call(
        {} as never,
        {},
        {
          command: 'build',
          mode: 'shell-test-anmdmr',
        },
      ),
    ).toMatchObject({
      define: {
        __INTERMED_SHELL_TEST_APPWRITE__: JSON.stringify({
          endpoint: '/appwrite/v1',
          projectId: 'hosted-test-project',
          databaseId: 'catalogue',
          versionsTableId: 'versions',
          bundlesTableId: 'bundles',
          bundleBucketId: 'published',
        }),
      },
    });
    plugin.configureServer.call({} as never, {} as never);
    plugin.configurePreviewServer.call({} as never, {} as never);
    await plugin.writeBundle.call({} as never, {} as never, {});
  });
});
