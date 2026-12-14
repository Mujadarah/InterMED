import {
  deserializeCatalogue,
  evaluateSourcePermission,
  type MedicationCatalogueSnapshot,
  type SourcePermissionRecord,
} from '@intermed/domain';
import {
  adaptAnmdmrXlsx,
  ANMDMR_DEFAULT_SOURCE_KEY,
  buildDryRunCatalogueSnapshot,
} from './anmdmr-xlsx-adapter';

export const ANMDMR_DATASET = 'anmdmr';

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

export interface AnmdmrIdentityDelta {
  readonly added: number;
  readonly changed: number;
  readonly removed: number;
  readonly unchanged: number;
}

export interface AnmdmrRefreshPorts {
  readonly downloadWorkbook: () => Promise<WorkbookDownload>;
  readonly sha256: (bytes: Uint8Array) => string;
  readonly hasStagedWorkbook: (sha256: string) => Promise<boolean>;
  /** Optional, explicitly selected previous private stage for operator review. */
  readonly readComparisonBaseline?: () => Promise<MedicationCatalogueSnapshot>;
  /** Must be atomic and idempotent on workbookSha256; no publication side effects. */
  readonly stagePrivately: (candidate: PrivateAnmdmrStage) => Promise<void>;
}

export type WorkbookDownload =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | {
      readonly ok: false;
      readonly reason: 'upstream-http' | 'download' | 'size';
    };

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
      readonly invalidRows: number;
      readonly conflictingCimGroups: number;
      readonly sourceVersion: string;
      readonly delta?: AnmdmrIdentityDelta;
    };

/** SHA-256 from the private approval record: strictly 64 lowercase hex characters. */
export function isWorkbookSha256(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 64) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if ((code < 48 || code > 57) && (code < 97 || code > 102)) return false;
  }
  return true;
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

/** Validate a private stage before treating it as unchanged or comparing it. */
export function readPrivateAnmdmrCatalogue(
  contents: string,
  expectedWorkbookSha256: string,
  expectedSourceVersion?: string,
): MedicationCatalogueSnapshot {
  const stage = JSON.parse(contents) as Partial<PrivateAnmdmrStage> | null;
  if (
    !stage ||
    !isWorkbookSha256(expectedWorkbookSha256) ||
    stage.workbookSha256 !== expectedWorkbookSha256 ||
    typeof stage.sourceVersion !== 'string' ||
    (expectedSourceVersion !== undefined &&
      stage.sourceVersion !== expectedSourceVersion) ||
    !stage.catalogue
  )
    throw new Error('Invalid private ANMDMR stage');

  const result = deserializeCatalogue(JSON.stringify(stage.catalogue));
  if (!result.ok) throw new Error('Invalid private ANMDMR catalogue');
  const { snapshot } = result;
  const version = snapshot.datasetVersions[0];
  if (
    snapshot.datasetVersions.length !== 1 ||
    snapshot.dataSources.length !== 1 ||
    snapshot.dataSources[0]?.sourceKey !== ANMDMR_DEFAULT_SOURCE_KEY ||
    version?.dataset !== ANMDMR_DATASET ||
    version.status !== 'staging' ||
    version.rightsApprovalReference !== 'not-approved' ||
    version.upstreamVersion.status !== 'present' ||
    version.upstreamVersion.value !== stage.sourceVersion ||
    snapshot.products.length === 0 ||
    snapshot.products.length !== stage.acceptedProducts
  )
    throw new Error('Mismatched private ANMDMR catalogue');
  return snapshot;
}

function identityByCim(catalogue: MedicationCatalogueSnapshot) {
  return new Map(
    catalogue.products.map((product) => [
      product.sourceProductId,
      JSON.stringify([
        product.commercialName,
        product.originalDciText,
        product.strengthText,
        product.dosageFormId,
      ]),
    ]),
  );
}

/** Compare only the identity fields released by Shell Test, not import dates. */
function compareIdentity(
  baseline: MedicationCatalogueSnapshot,
  candidate: MedicationCatalogueSnapshot,
): AnmdmrIdentityDelta {
  const before = identityByCim(baseline);
  const after = identityByCim(candidate);
  let added = 0;
  let changed = 0;
  let unchanged = 0;
  for (const [cim, identity] of after) {
    if (!before.has(cim)) added += 1;
    else if (before.get(cim) === identity) unchanged += 1;
    else changed += 1;
    before.delete(cim);
  }
  return { added, changed, removed: before.size, unchanged };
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
  if (!isWorkbookSha256(settings.workbookSha256))
    return { status: 'blocked', reason: 'workbook-not-approved' };
  let download: WorkbookDownload;
  try {
    download = await ports.downloadWorkbook();
  } catch {
    return { status: 'failed', reason: 'download' };
  }
  if (!download.ok) return { status: 'failed', reason: download.reason };
  const { bytes } = download;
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
  let delta: AnmdmrIdentityDelta | undefined;
  try {
    if (ports.readComparisonBaseline)
      delta = compareIdentity(
        await ports.readComparisonBaseline(),
        candidate.catalogue,
      );
  } catch {
    return { status: 'failed', reason: 'private-storage' };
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
    invalidRows: candidate.invalidRows,
    conflictingCimGroups: candidate.conflictingCimGroups,
    sourceVersion: candidate.sourceVersion,
    ...(delta === undefined ? {} : { delta }),
  };
}
