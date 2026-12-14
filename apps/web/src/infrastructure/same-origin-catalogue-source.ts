import type {
  PublishedBundleDescriptor,
  PublishedBundleLoader,
  PublishedBundleRead,
  PublishedDatasetManifest,
  PublishedDatasetRead,
  PublishedDatasetReader,
} from '@intermed/domain';

/**
 * Default same-origin route prefix for the explicit `shell-test-catalogue`
 * acceptance-spike build mode. Serves only server-prepared fictional JSON.
 */
export const SHELL_TEST_CATALOGUE_BASE_PATH = '/shell-test-catalogue';

export interface SameOriginCatalogueSourceOptions {
  /** Expected dataset key (for example `SYNTHETIC_DATASET`). */
  readonly expectedDataset: string;
  /** Strict lossless UTF-8 decoder injected from `@intermed/local-store`. */
  readonly decodeBundleBytes: (bytes: Uint8Array) => string | null;
  /** Same-origin path prefix without a trailing slash. */
  readonly basePath?: string;
  /** Fetch implementation seam for tests; defaults to `globalThis.fetch`. */
  readonly fetchImpl?: typeof fetch;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeSameOriginCataloguePath(url: string, basePath: string): boolean {
  const prefix = `${basePath}/`;
  if (!url.startsWith(prefix)) return false;
  const rest = url.slice(prefix.length);
  if (rest.length === 0) return false;
  if (
    rest.includes('..') ||
    rest.includes('\\') ||
    rest.includes('?') ||
    rest.includes('#') ||
    rest.startsWith('/')
  ) {
    return false;
  }
  return true;
}

function isBundleDescriptor(
  value: unknown,
  basePath: string,
): value is PublishedBundleDescriptor {
  if (!isRecord(value)) return false;
  return (
    typeof value['id'] === 'string' &&
    value['id'].length > 0 &&
    typeof value['datasetVersionId'] === 'string' &&
    value['datasetVersionId'].length > 0 &&
    typeof value['fileName'] === 'string' &&
    value['fileName'].length > 0 &&
    typeof value['contentType'] === 'string' &&
    value['contentType'].length > 0 &&
    typeof value['byteSize'] === 'number' &&
    Number.isInteger(value['byteSize']) &&
    value['byteSize'] > 0 &&
    typeof value['checksum'] === 'string' &&
    value['checksum'].length > 0 &&
    typeof value['url'] === 'string' &&
    isSafeSameOriginCataloguePath(value['url'], basePath)
  );
}

const SAME_ORIGIN_FETCH_INIT: RequestInit = {
  method: 'GET',
  cache: 'no-store',
  credentials: 'omit',
  redirect: 'error',
};

/**
 * Create a same-origin HTTP `PublishedDatasetReader` and `PublishedBundleLoader`
 * for the explicit `shell-test-catalogue` build mode.
 *
 * Fetches server-prepared fictional JSON from `${basePath}/manifest.json`,
 * `${basePath}/descriptor.json`, and the descriptor's validated same-origin
 * bundle path. Never sends credentials or follows redirects, and decodes raw
 * bundle bytes strictly with the injected UTF-8 decoder so transport SHA-256
 * verification runs against the exact server bytes.
 */
export function createSameOriginCatalogueSource(
  options: SameOriginCatalogueSourceOptions,
): {
  readonly reader: PublishedDatasetReader;
  readonly loader: PublishedBundleLoader;
} {
  const basePath = options.basePath ?? SHELL_TEST_CATALOGUE_BASE_PATH;
  const runFetch = (url: string): Promise<Response> =>
    (options.fetchImpl ?? globalThis.fetch)(url, SAME_ORIGIN_FETCH_INIT);

  async function fetchJson(
    url: string,
  ): Promise<PublishedDatasetRead<unknown>> {
    let response: Response;
    try {
      response = await runFetch(url);
    } catch {
      return { status: 'unavailable', reason: 'transport-error' };
    }
    if (response.redirected) {
      return { status: 'unavailable', reason: 'transport-error' };
    }
    if (response.status === 404) {
      return { status: 'absent', reason: 'not-found' };
    }
    if (!response.ok) {
      return { status: 'unavailable', reason: 'transport-error' };
    }
    try {
      const value: unknown = await response.json();
      return { status: 'available', value };
    } catch {
      return { status: 'unavailable', reason: 'invalid-response' };
    }
  }

  const reader: PublishedDatasetReader = {
    getManifest: async (dataset) => {
      if (dataset !== options.expectedDataset) {
        return { status: 'absent', reason: 'not-published' };
      }
      const result = await fetchJson(`${basePath}/manifest.json`);
      if (result.status !== 'available') return result;
      if (!isRecord(result.value)) {
        return { status: 'unavailable', reason: 'invalid-response' };
      }
      return {
        status: 'available',
        value: result.value as unknown as PublishedDatasetManifest,
      };
    },

    getBundleDescriptor: async (datasetVersionId) => {
      const result = await fetchJson(`${basePath}/descriptor.json`);
      if (result.status !== 'available') return result;
      if (!isBundleDescriptor(result.value, basePath)) {
        return { status: 'unavailable', reason: 'invalid-response' };
      }
      if (result.value.datasetVersionId !== datasetVersionId) {
        return { status: 'absent', reason: 'not-found' };
      }
      return { status: 'available', value: result.value };
    },
  };

  const loader: PublishedBundleLoader = {
    loadBundle: async (descriptor): Promise<PublishedBundleRead> => {
      if (!isSafeSameOriginCataloguePath(descriptor.url, basePath)) {
        return { status: 'unavailable', reason: 'invalid-response' };
      }
      let response: Response;
      try {
        response = await runFetch(descriptor.url);
      } catch {
        return { status: 'unavailable', reason: 'transport-error' };
      }
      if (response.redirected) {
        return { status: 'unavailable', reason: 'transport-error' };
      }
      if (response.status === 404) {
        return { status: 'absent', reason: 'not-found' };
      }
      if (!response.ok) {
        return { status: 'unavailable', reason: 'transport-error' };
      }
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await response.arrayBuffer());
      } catch {
        return { status: 'unavailable', reason: 'transport-error' };
      }
      const text = options.decodeBundleBytes(bytes);
      if (text === null) {
        return { status: 'unavailable', reason: 'invalid-response' };
      }
      return { status: 'available', text };
    },
  };

  return { reader, loader };
}
