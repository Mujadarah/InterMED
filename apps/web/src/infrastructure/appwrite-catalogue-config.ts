import { looksLikeCredential, type PublishedDatasetConfig } from '../config.ts';

/**
 * Public, nonsecret Appwrite identifiers for the opt-in `shell-test-catalogue`
 * acceptance build. Never contains any API key, session, or JWT.
 */
export interface AppwriteCatalogueSourceConfig {
  /** Strictly same-origin catalogue read path (e.g. `/appwrite/v1`) under `connect-src 'self'`. */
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

export const SHELL_TEST_API_ORIGIN = 'https://fra.cloud.appwrite.io';
export const SHELL_TEST_API_ENDPOINT = SHELL_TEST_API_ORIGIN + '/v1';
export const SHELL_TEST_PROJECT_ID = '6ac4b25b0012379cf3d0';

export function isShellTestApi(endpoint: string, projectId: string): boolean {
  return (
    endpoint === SHELL_TEST_API_ENDPOINT && projectId === SHELL_TEST_PROJECT_ID
  );
}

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
 * Validate a trusted same-origin Appwrite catalogue read path for
 * `shell-test-catalogue` under unchanged `connect-src 'self'` CSP:
 * - Must be a safe same-origin path starting with `/` (e.g. `/appwrite/v1`),
 * - Never a protocol-relative (`//`) or cross-origin (`http://`, `https://`) URL,
 * - No traversal (`..`), whitespace, query, fragment, backslash, or `@`.
 */
export function isTrustedAppwriteEndpoint(value: string): boolean {
  if (value.length <= 1 || value.length > ENDPOINT_MAX_LENGTH) return false;
  if (looksLikeCredential(value)) return false;
  if (hasWhitespaceOrForbiddenUrlChars(value)) return false;
  if (value.includes('..') || value.includes('//')) return false;
  return value.startsWith('/');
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
 * `shell-test-catalogue` build. Enforces a strictly same-origin catalogue
 * read path (for `connect-src 'self'` CSP compliance) and merges public
 * resource identifiers, rejecting any credential-shaped value or cross-origin
 * endpoint.
 */
export function resolveAppwriteCatalogueConfig(
  publishedDatasets?: PublishedDatasetConfig,
  overrides?: AppwriteCatalogueSourceOverrides,
): AppwriteCatalogueSourceConfig {
  const endpoint =
    overrides?.endpoint ?? DEFAULT_SHELL_TEST_APPWRITE_CONFIG.endpoint;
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

  if (
    !isTrustedAppwriteEndpoint(endpoint) &&
    !isShellTestApi(endpoint, projectId)
  ) {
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
