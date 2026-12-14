import {
  buildSyntheticCatalogueBundle,
  SYNTHETIC_DATASET,
  type SyntheticBundle,
} from '@intermed/local-store';
import {
  DEFAULT_SHELL_TEST_APPWRITE_CONFIG,
  isPublicResourceId,
  type AppwriteCatalogueSourceConfig,
} from '../infrastructure/appwrite-catalogue-source';

/** Default generation label embedded in the fictional Appwrite fixture. */
export const SHELL_TEST_CATALOGUE_LABEL = 'shell-test-v1';

/** TablesDB `dataset-versions` row matching `AppwritePublishedDatasetReader`. */
export interface AppwriteVersionRow {
  readonly $id: string;
  readonly datasetVersionId: string;
  readonly dataset: string;
  readonly version: string;
  readonly sourceIds: readonly string[];
  readonly upstreamVersion: string | null;
  readonly upstreamPublishedAt: string | null;
  readonly publishedAt: string | null;
  readonly importedAt: string;
  readonly checksum: string;
  readonly schemaVersion: string;
  readonly minimumClientVersion: string;
  readonly recordCounts: string;
  readonly coverage: string;
  readonly rightsApprovalReference: string;
  readonly clinicalReviewReference: string;
  readonly previousVersionId: string | null;
  readonly status: string;
}

/** TablesDB `dataset-bundles` row matching `AppwritePublishedDatasetReader`. */
export interface AppwriteBundleRow {
  readonly $id: string;
  readonly datasetVersionId: string;
  readonly fileId: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly byteSize: number;
  readonly checksum: string;
}

/** One published synthetic catalogue version formatted for the Appwrite contract. */
export interface AppwriteCatalogueVersionFixture {
  readonly bundle: SyntheticBundle;
  readonly fileId: string;
  readonly versionRow: AppwriteVersionRow;
  readonly bundleRow: AppwriteBundleRow;
  readonly bundleText: string;
}

/** Complete in-memory state served by the HTTP Appwrite-contract fixture. */
export interface AppwriteContractState {
  readonly config: AppwriteCatalogueSourceConfig;
  readonly versions: readonly AppwriteVersionRow[];
  readonly bundles: readonly AppwriteBundleRow[];
  readonly files: Readonly<Record<string, string>>;
}

export interface AppwriteContractRequest {
  readonly method: string;
  readonly pathname: string;
  readonly searchParams: URLSearchParams;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface AppwriteContractResponse {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
}

/**
 * Prepare one clearly fictional catalogue version as Appwrite TablesDB rows
 * (`dataset-versions`, `dataset-bundles`) plus an immutable Storage file body,
 * reusing the existing synthetic bundle builder.
 */
export async function prepareAppwriteCatalogueVersion(options?: {
  readonly label?: string;
  readonly publishedAt?: string;
  readonly bundleTextOverride?: string;
}): Promise<AppwriteCatalogueVersionFixture> {
  const label = options?.label ?? SHELL_TEST_CATALOGUE_LABEL;
  const bundle = await buildSyntheticCatalogueBundle({
    label,
    dataset: SYNTHETIC_DATASET,
  });
  const fileId = `synthetic-bundle-${label}`;
  const publishedAt = options?.publishedAt ?? bundle.manifest.publishedAt;
  const versionRow: AppwriteVersionRow = {
    $id: `version-${label}`,
    datasetVersionId: bundle.manifest.datasetVersionId,
    dataset: bundle.manifest.dataset,
    version: bundle.manifest.version,
    sourceIds: [...bundle.manifest.sourceIds],
    upstreamVersion: bundle.manifest.upstreamVersion,
    upstreamPublishedAt: bundle.manifest.upstreamPublishedAt,
    publishedAt,
    importedAt: bundle.manifest.importedAt,
    checksum: bundle.manifest.checksum,
    schemaVersion: bundle.manifest.schemaVersion,
    minimumClientVersion: bundle.manifest.minimumClientVersion,
    recordCounts: JSON.stringify(bundle.manifest.recordCounts),
    coverage: bundle.manifest.coverage,
    rightsApprovalReference: bundle.manifest.rightsApprovalReference,
    clinicalReviewReference: bundle.manifest.clinicalReviewReference,
    previousVersionId: bundle.manifest.previousVersionId,
    status: 'published',
  };
  const bundleRow: AppwriteBundleRow = {
    $id: bundle.descriptor.id,
    datasetVersionId: bundle.descriptor.datasetVersionId,
    fileId,
    fileName: bundle.descriptor.fileName,
    contentType: bundle.descriptor.contentType,
    byteSize: bundle.descriptor.byteSize,
    checksum: bundle.descriptor.checksum,
  };
  return {
    bundle,
    fileId,
    versionRow,
    bundleRow,
    bundleText: options?.bundleTextOverride ?? bundle.text,
  };
}

/** Assemble an Appwrite-contract fixture state from one or more versions. */
export function buildAppwriteContractState(
  versions: readonly AppwriteCatalogueVersionFixture[],
  config: AppwriteCatalogueSourceConfig = DEFAULT_SHELL_TEST_APPWRITE_CONFIG,
): AppwriteContractState {
  const files: Record<string, string> = {};
  for (const entry of versions) {
    files[entry.fileId] = entry.bundleText;
  }
  return {
    config,
    versions: versions.map((entry) => entry.versionRow),
    bundles: versions.map((entry) => entry.bundleRow),
    files,
  };
}

function headerValue(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return undefined;
}

interface ParsedQuery {
  readonly method?: string;
  readonly attribute?: string;
  readonly values?: readonly unknown[];
}

function parseTablesDbQueries(
  searchParams: URLSearchParams,
): readonly ParsedQuery[] | null {
  const queries: ParsedQuery[] = [];
  for (let index = 0; ; index += 1) {
    const raw = searchParams.get(`queries[${index}]`);
    if (raw === null) break;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) return null;
      queries.push(parsed as ParsedQuery);
    } catch {
      return null;
    }
  }
  return queries;
}

function applyTablesDbQueries<T extends object>(
  rows: readonly T[],
  queries: readonly ParsedQuery[],
): readonly T[] {
  let result = [...rows];
  for (const query of queries) {
    if (
      query.method === 'equal' &&
      typeof query.attribute === 'string' &&
      Array.isArray(query.values)
    ) {
      const attr = query.attribute;
      const expected = query.values;
      result = result.filter((row) =>
        expected.includes((row as Record<string, unknown>)[attr]),
      );
    } else if (
      query.method === 'orderDesc' &&
      typeof query.attribute === 'string'
    ) {
      const attr = query.attribute;
      result.sort((a, b) =>
        String((b as Record<string, unknown>)[attr] ?? '').localeCompare(
          String((a as Record<string, unknown>)[attr] ?? ''),
        ),
      );
    } else if (
      query.method === 'limit' &&
      Array.isArray(query.values) &&
      typeof query.values[0] === 'number'
    ) {
      result = result.slice(0, Math.max(0, query.values[0]));
    }
  }
  return result;
}

/**
 * Pure HTTP Appwrite-contract dispatcher for TablesDB row listings and
 * immutable Storage file views. Enforces public-only anonymous access (rejects
 * any `X-Appwrite-Key` header and requires the configured public project ID).
 *
 * Returns `null` when `pathname` is outside the configured Appwrite endpoint.
 */
export function dispatchAppwriteContractRequest(
  request: AppwriteContractRequest,
  state: AppwriteContractState,
): AppwriteContractResponse | null {
  const { config } = state;
  const endpointPrefix = `${config.endpoint}/`;
  if (!request.pathname.startsWith(endpointPrefix)) return null;

  if (headerValue(request.headers, 'x-appwrite-key') !== undefined) {
    return {
      status: 403,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({
        message: 'API keys are forbidden in browser requests',
      }),
    };
  }
  if (request.method !== 'GET') {
    return {
      status: 405,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ message: 'Method not allowed' }),
    };
  }

  const relativePath = request.pathname.slice(endpointPrefix.length);
  const versionsPath = `tablesdb/${encodeURIComponent(config.databaseId)}/tables/${encodeURIComponent(config.versionsTableId)}/rows`;
  const bundlesPath = `tablesdb/${encodeURIComponent(config.databaseId)}/tables/${encodeURIComponent(config.bundlesTableId)}/rows`;

  if (relativePath === versionsPath || relativePath === bundlesPath) {
    const projectHeader = headerValue(request.headers, 'x-appwrite-project');
    if (projectHeader !== config.projectId) {
      return {
        status: 401,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ message: 'Unknown or missing project ID' }),
      };
    }
    const queries = parseTablesDbQueries(request.searchParams);
    if (queries === null) {
      return {
        status: 400,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ message: 'Malformed TablesDB query' }),
      };
    }
    const matched =
      relativePath === versionsPath
        ? applyTablesDbQueries(state.versions, queries)
        : applyTablesDbQueries(state.bundles, queries);
    return {
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ total: matched.length, rows: matched }),
    };
  }

  const storagePrefix = `storage/buckets/${encodeURIComponent(config.bundleBucketId)}/files/`;
  const storageSuffix = '/view';
  if (
    relativePath.startsWith(storagePrefix) &&
    relativePath.endsWith(storageSuffix)
  ) {
    const projectParam = request.searchParams.get('project');
    const projectHeader = headerValue(request.headers, 'x-appwrite-project');
    if (
      projectParam !== config.projectId ||
      (projectHeader !== undefined && projectHeader !== config.projectId)
    ) {
      return {
        status: 401,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ message: 'Unknown or missing project ID' }),
      };
    }
    const encodedFileId = relativePath.slice(
      storagePrefix.length,
      relativePath.length - storageSuffix.length,
    );
    let fileId: string;
    try {
      fileId = decodeURIComponent(encodedFileId);
    } catch {
      return {
        status: 400,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ message: 'Malformed file identifier' }),
      };
    }
    if (!isPublicResourceId(fileId)) {
      return {
        status: 400,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ message: 'Malformed file identifier' }),
      };
    }
    const fileBody = state.files[fileId];
    if (fileBody === undefined) {
      return {
        status: 404,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ message: 'Storage file not found' }),
      };
    }
    return {
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: fileBody,
    };
  }

  return {
    status: 404,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({ message: 'Unknown Appwrite fixture route' }),
  };
}
