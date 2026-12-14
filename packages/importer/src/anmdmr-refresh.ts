import {
  evaluateSourcePermission,
  type MedicationCatalogueSnapshot,
  type SourcePermissionRecord,
} from '@intermed/domain';
import {
  adaptAnmdmrXlsx,
  ANMDMR_DEFAULT_SOURCE_KEY,
  buildDryRunCatalogueSnapshot,
} from './anmdmr-xlsx-adapter';

export const ANMDMR_XLSX_URL =
  'https://nomenclator.anm.ro/files/nomenclator.xlsx';
export const ANMDMR_DATASET = 'anmdmr';
const MAX_WORKBOOK_BYTES = 16 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 60_000;

export interface AnmdmrRefreshSettings {
  readonly enabled: boolean;
  readonly sourceVersion: string;
  /** Exact workbook reviewed for this version; never infer it from latest.xlsx. */
  readonly workbookSha256: string;
  readonly permission: SourcePermissionRecord | null;
  readonly now: () => string;
}

export interface PrivateAnmdmrStage {
  readonly workbookSha256: string;
  readonly sourceVersion: string;
  readonly acceptedProducts: number;
  readonly quarantinedRows: number;
  readonly invalidRows: number;
  readonly conflictingCimGroups: number;
  /** An unapproved, staging-only snapshot, not an offline distribution artifact. */
  readonly catalogue: MedicationCatalogueSnapshot;
}

export interface AnmdmrRefreshPorts {
  readonly fetchWorkbook: typeof fetch;
  readonly sha256: (bytes: Uint8Array) => string;
  readonly hasStagedWorkbook: (sha256: string) => Promise<boolean>;
  /** Must be atomic and idempotent on workbookSha256; no publication side effects. */
  readonly stagePrivately: (candidate: PrivateAnmdmrStage) => Promise<void>;
}

export type AnmdmrRefreshResult =
  | {
      readonly status: 'blocked';
      readonly reason: 'disabled' | 'rights' | 'workbook-not-approved';
    }
  | {
      readonly status: 'failed';
      readonly reason:
        | 'upstream-http'
        | 'download'
        | 'size'
        | 'invalid-workbook'
        | 'private-storage';
    }
  | { readonly status: 'unchanged'; readonly workbookSha256: string }
  | {
      readonly status: 'staged';
      readonly workbookSha256: string;
      readonly acceptedProducts: number;
      readonly quarantinedRows: number;
    };

async function readWorkbook(response: Response): Promise<Uint8Array | null> {
  const size = response.headers.get('content-length');
  if (size !== null && Number(size) > MAX_WORKBOOK_BYTES) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_WORKBOOK_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (length === 0) return null;
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function hasExplicitAnmdmrUses(
  permission: SourcePermissionRecord | null,
): permission is SourcePermissionRecord {
  return (
    permission !== null &&
    Array.isArray(permission.allowedUses) &&
    Array.isArray(permission.prohibitedUses) &&
    typeof permission.rightsReference === 'string' &&
    typeof permission.clinicalReviewReference === 'string'
  );
}

function allowed(settings: AnmdmrRefreshSettings, now: string): boolean {
  if (!hasExplicitAnmdmrUses(settings.permission)) return false;
  const uses = ['retrieval', 'server-storage', 'transformation'] as const;
  return uses.every(
    (use) =>
      evaluateSourcePermission(
        settings.permission,
        {
          sourceKey: ANMDMR_DEFAULT_SOURCE_KEY,
          sourceVersion: settings.sourceVersion,
          use,
        },
        now,
      ) === 'permitted',
  );
}

/** Run one scheduled refresh. This boundary cannot change a public manifest. */
export async function refreshAnmdmrCatalogue(
  settings: AnmdmrRefreshSettings,
  ports: AnmdmrRefreshPorts,
): Promise<AnmdmrRefreshResult> {
  if (!settings.enabled) return { status: 'blocked', reason: 'disabled' };
  const importedAt = settings.now();
  if (!allowed(settings, importedAt))
    return { status: 'blocked', reason: 'rights' };
  if (!/^[a-f0-9]{64}$/.test(settings.workbookSha256))
    return { status: 'blocked', reason: 'workbook-not-approved' };
  let bytes: Uint8Array | null;
  try {
    const response = await ports.fetchWorkbook(ANMDMR_XLSX_URL, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { status: 'failed', reason: 'upstream-http' };
    }
    bytes = await readWorkbook(response);
  } catch {
    return { status: 'failed', reason: 'download' };
  }
  if (!bytes) return { status: 'failed', reason: 'size' };
  const workbookSha256 = ports.sha256(bytes);
  if (workbookSha256 !== settings.workbookSha256)
    return { status: 'blocked', reason: 'workbook-not-approved' };
  try {
    if (await ports.hasStagedWorkbook(workbookSha256))
      return { status: 'unchanged', workbookSha256 };
  } catch {
    return { status: 'failed', reason: 'private-storage' };
  }
  const permissionNow = settings.now();
  if (!allowed(settings, permissionNow))
    return { status: 'blocked', reason: 'rights' };
  let candidate: PrivateAnmdmrStage;
  try {
    const result = await adaptAnmdmrXlsx(bytes, {
      sourceVersion: settings.sourceVersion,
      importedAt: importedAt.replace(/\.\d{3}Z$/, 'Z'),
      permissionNow,
      permissionRecord: settings.permission,
      requirePermittedRights: true,
    });
    if (result.status !== 'completed' || result.accepted.length === 0)
      return { status: 'failed', reason: 'invalid-workbook' };
    const {
      acceptedProducts,
      quarantinedRows,
      invalidRows,
      conflictingCimGroups,
    } = result.totals;
    candidate = {
      workbookSha256,
      sourceVersion: settings.sourceVersion,
      acceptedProducts,
      quarantinedRows,
      invalidRows,
      conflictingCimGroups,
      catalogue: buildDryRunCatalogueSnapshot(result, {
        dataset: ANMDMR_DATASET,
      }),
    };
  } catch {
    return { status: 'failed', reason: 'invalid-workbook' };
  }
  if (!allowed(settings, settings.now()))
    return { status: 'blocked', reason: 'rights' };
  try {
    await ports.stagePrivately(candidate);
  } catch {
    return { status: 'failed', reason: 'private-storage' };
  }
  return {
    status: 'staged',
    workbookSha256,
    acceptedProducts: candidate.acceptedProducts,
    quarantinedRows: candidate.quarantinedRows,
  };
}
