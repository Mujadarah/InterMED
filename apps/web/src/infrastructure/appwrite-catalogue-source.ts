import {
  createAppwritePublishedDatasetReader,
  type FetchLike,
} from '@intermed/data-access';
import type {
  PublishedBundleDescriptor,
  PublishedBundleLoader,
  PublishedBundleRead,
  PublishedDatasetReader,
} from '@intermed/domain';
import {
  isTrustedAppwriteEndpoint,
  stripTrailingSlashes,
  type AppwriteCatalogueSourceConfig,
} from './appwrite-catalogue-config';

export {
  DEFAULT_SHELL_TEST_APPWRITE_CONFIG,
  isPublicResourceId,
  isTrustedAppwriteEndpoint,
  resolveAppwriteCatalogueConfig,
  type AppwriteCatalogueSourceConfig,
  type AppwriteCatalogueSourceOverrides,
} from './appwrite-catalogue-config';

export interface AppwriteBundleLoaderOptions {
  readonly endpoint: string;
  readonly projectId: string;
  readonly bundleBucketId: string;
  /** Strict lossless UTF-8 decoder injected from `@intermed/local-store`. */
  readonly decodeBundleBytes: (bytes: Uint8Array) => string | null;
  /** Fetch implementation seam for tests; defaults to `globalThis.fetch`. */
  readonly fetchImpl?: typeof fetch;
}

export interface AppwriteCatalogueSourceOptions {
  readonly config: AppwriteCatalogueSourceConfig;
  /** Strict lossless UTF-8 decoder injected from `@intermed/local-store`. */
  readonly decodeBundleBytes: (bytes: Uint8Array) => string | null;
  /** Fetch implementation seam for tests; defaults to `globalThis.fetch`. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * Verify that a TablesDB request URL targets ONLY the fixed same-origin
 * `versionsTableId` or `bundlesTableId` rows endpoint for the configured
 * database. Never permits cross-origin or arbitrary proxy paths.
 */
export function isTrustedAppwriteTablesDbUrl(
  url: string,
  config: Pick<
    AppwriteCatalogueSourceConfig,
    'endpoint' | 'databaseId' | 'versionsTableId' | 'bundlesTableId'
  >,
): boolean {
  if (!isTrustedAppwriteEndpoint(config.endpoint)) return false;
  if (url.includes('..') || url.includes('#') || url.includes('\\')) {
    return false;
  }
  const base = stripTrailingSlashes(config.endpoint);
  const database = encodeURIComponent(config.databaseId);
  const versionsBase = `${base}/tablesdb/${database}/tables/${encodeURIComponent(config.versionsTableId)}/rows`;
  const bundlesBase = `${base}/tablesdb/${database}/tables/${encodeURIComponent(config.bundlesTableId)}/rows`;
  return (
    url === versionsBase ||
    url.startsWith(`${versionsBase}?`) ||
    url === bundlesBase ||
    url.startsWith(`${bundlesBase}?`)
  );
}

/**
 * Verify that a descriptor URL targets the expected immutable same-origin
 * Appwrite Storage file view endpoint for the configured bucket and project.
 */
export function isTrustedAppwriteBundleUrl(
  url: string,
  config: Pick<
    AppwriteCatalogueSourceConfig,
    'endpoint' | 'projectId' | 'bundleBucketId'
  >,
): boolean {
  if (!isTrustedAppwriteEndpoint(config.endpoint)) return false;
  const prefix = `${stripTrailingSlashes(config.endpoint)}/storage/buckets/${encodeURIComponent(config.bundleBucketId)}/files/`;
  const suffix = `/view?project=${encodeURIComponent(config.projectId)}`;
  if (!url.startsWith(prefix) || !url.endsWith(suffix)) return false;
  const fileId = url.slice(prefix.length, url.length - suffix.length);
  if (fileId.length === 0) return false;
  if (
    fileId.includes('/') ||
    fileId.includes('\\') ||
    fileId.includes('..') ||
    fileId.includes('?') ||
    fileId.includes('#')
  ) {
    return false;
  }
  return true;
}

/**
 * Create a `PublishedBundleLoader` that downloads immutable bundle bytes from
 * Appwrite Storage using only the public project identifier (no browser API
 * keys, no credentials, no redirects) and decodes them strictly via
 * `decodeBundleBytes`.
 */
export function createAppwriteBundleLoader(
  options: AppwriteBundleLoaderOptions,
): PublishedBundleLoader {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  return {
    loadBundle: async (
      descriptor: PublishedBundleDescriptor,
    ): Promise<PublishedBundleRead> => {
      if (!isTrustedAppwriteBundleUrl(descriptor.url, options)) {
        return { status: 'unavailable', reason: 'invalid-response' };
      }
      let response: Response;
      try {
        response = await fetchFn(descriptor.url, {
          method: 'GET',
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          headers: { 'X-Appwrite-Project': options.projectId },
        });
      } catch {
        return { status: 'unavailable', reason: 'transport-error' };
      }
      if (response.redirected) {
        return { status: 'unavailable', reason: 'transport-error' };
      }
      if (response.status === 404) {
        return { status: 'absent', reason: 'not-found' };
      }
      if (response.status >= 400 && response.status < 500) {
        return { status: 'unavailable', reason: 'denied' };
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
}

/**
 * Wire the real `createAppwritePublishedDatasetReader` (TablesDB) and
 * `createAppwriteBundleLoader` (immutable Storage file) for the opt-in
 * `shell-test-catalogue` build mode.
 */
export function createAppwriteCatalogueSource(
  options: AppwriteCatalogueSourceOptions,
): {
  readonly reader: PublishedDatasetReader;
  readonly loader: PublishedBundleLoader;
} {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const fetchLike: FetchLike = async (url, init) => {
    if (!isTrustedAppwriteTablesDbUrl(url, options.config)) {
      throw new Error('Untrusted Appwrite TablesDB URL');
    }
    const response = await fetchFn(url, {
      method: init?.method ?? 'GET',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      ...(init?.headers ? { headers: init.headers } : {}),
    });
    if (response.redirected) {
      throw new Error('Unexpected redirect from Appwrite endpoint');
    }
    return response;
  };

  const reader = createAppwritePublishedDatasetReader({
    endpoint: options.config.endpoint,
    projectId: options.config.projectId,
    databaseId: options.config.databaseId,
    versionsTableId: options.config.versionsTableId,
    bundlesTableId: options.config.bundlesTableId,
    bundleBucketId: options.config.bundleBucketId,
    fetchLike,
  });

  const loader = createAppwriteBundleLoader({
    endpoint: options.config.endpoint,
    projectId: options.config.projectId,
    bundleBucketId: options.config.bundleBucketId,
    decodeBundleBytes: options.decodeBundleBytes,
    fetchImpl: fetchFn,
  });

  return { reader, loader };
}
