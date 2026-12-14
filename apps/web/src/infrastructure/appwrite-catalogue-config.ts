import { looksLikeCredential, type PublishedDatasetConfig } from '../config.ts';

/**
 * Public, nonsecret Appwrite identifiers for the opt-in `shell-test-catalogue`
 * acceptance build. Never contains any API key, session, or JWT.
 */
export interface AppwriteCatalogueSourceConfig {
  /** Trusted Appwrite REST endpoint (same-origin path or `https://` base URL). */
  readonly endpoint: string;
  /** Public Appwrite project identifier (sent via `X-Appwrite-Project`). */
  readonly projectId: string;
  readonly databaseId: string;
  readonly versionsTableId: string;
  readonly bundlesTableId: string;
  readonly bundleBucketId: string;
}

/** Partial public overrides injected at build time in `shell-test-catalogue` mode. */
export type AppwriteCatalogueSourceOverrides =
  Partial<AppwriteCatalogueSourceConfig>;

/** Default public IDs for the local/CI HTTP Appwrite-contract fixture. */
export const DEFAULT_SHELL_TEST_APPWRITE_CONFIG: AppwriteCatalogueSourceConfig =
  {
    endpoint: '/appwrite/v1',
    projectId: 'intermed-shell-test',
    databaseId: 'intermed-datasets',
    versionsTableId: 'dataset-versions',
    bundlesTableId: 'dataset-bundles',
    bundleBucketId: 'published-datasets',
  };

const RESOURCE_ID_MAX_LENGTH = 36;
const ENDPOINT_MAX_LENGTH = 200;

function isAsciiAlphaNumeric(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
}

/** Validate a public Appwrite resource identifier without complex regexes. */
export function isPublicResourceId(value: string): boolean {
  if (value.length === 0 || value.length > RESOURCE_ID_MAX_LENGTH) return false;
  if (looksLikeCredential(value)) return false;
  if (!isAsciiAlphaNumeric(value.charCodeAt(0))) return false;
  for (let index = 1; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const char = value[index];
    if (
      !isAsciiAlphaNumeric(code) &&
      char !== '.' &&
      char !== '_' &&
      char !== '-'
    ) {
      return false;
    }
  }
  return true;
}

function hasWhitespaceOrForbiddenUrlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const char = value[index];
    if (
      code <= 32 ||
      char === '?' ||
      char === '#' ||
      char === '\\' ||
      char === '@'
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validate a trusted Appwrite endpoint for `shell-test-catalogue`:
 * - Either a safe same-origin path starting with `/` (e.g. `/appwrite/v1`), or
 * - An explicit `https://` URL with host and path, without credentials, query,
 *   or fragment.
 */
export function isTrustedAppwriteEndpoint(value: string): boolean {
  if (value.length === 0 || value.length > ENDPOINT_MAX_LENGTH) return false;
  if (looksLikeCredential(value)) return false;
  if (hasWhitespaceOrForbiddenUrlChars(value)) return false;
  if (value.includes('..')) return false;
  if (value.startsWith('/')) {
    return value.length > 1 && !value.startsWith('//');
  }
  if (value.startsWith('https://')) {
    const rest = value.slice('https://'.length);
    const slashIndex = rest.indexOf('/');
    return slashIndex > 0;
  }
  return false;
}

export function stripTrailingSlashes(endpoint: string): string {
  let end = endpoint.length;
  while (end > 1 && endpoint[end - 1] === '/') {
    end -= 1;
  }
  return endpoint.slice(0, end);
}

/**
 * Resolve and validate the public Appwrite configuration for the opt-in
 * `shell-test-catalogue` build. Merges defaults -> build-time public overrides
 * -> `PublishedDatasetConfig` (from `VITE_*`), rejecting any credential-shaped
 * value or untrusted endpoint.
 */
export function resolveAppwriteCatalogueConfig(
  publishedDatasets?: PublishedDatasetConfig,
  overrides?: AppwriteCatalogueSourceOverrides,
): AppwriteCatalogueSourceConfig {
  const endpoint =
    publishedDatasets?.endpoint ??
    overrides?.endpoint ??
    DEFAULT_SHELL_TEST_APPWRITE_CONFIG.endpoint;
  const projectId =
    publishedDatasets?.projectId ??
    overrides?.projectId ??
    DEFAULT_SHELL_TEST_APPWRITE_CONFIG.projectId;
  const databaseId =
    overrides?.databaseId ?? DEFAULT_SHELL_TEST_APPWRITE_CONFIG.databaseId;
  const versionsTableId =
    overrides?.versionsTableId ??
    DEFAULT_SHELL_TEST_APPWRITE_CONFIG.versionsTableId;
  const bundlesTableId =
    overrides?.bundlesTableId ??
    DEFAULT_SHELL_TEST_APPWRITE_CONFIG.bundlesTableId;
  const bundleBucketId =
    publishedDatasets?.publishedBucketId ??
    overrides?.bundleBucketId ??
    DEFAULT_SHELL_TEST_APPWRITE_CONFIG.bundleBucketId;

  if (!isTrustedAppwriteEndpoint(endpoint)) {
    throw new Error('Untrusted Appwrite endpoint');
  }
  for (const id of [
    projectId,
    databaseId,
    versionsTableId,
    bundlesTableId,
    bundleBucketId,
  ]) {
    if (!isPublicResourceId(id)) {
      throw new Error('Invalid public Appwrite resource identifier');
    }
  }
  return {
    endpoint: stripTrailingSlashes(endpoint),
    projectId,
    databaseId,
    versionsTableId,
    bundlesTableId,
    bundleBucketId,
  };
}
