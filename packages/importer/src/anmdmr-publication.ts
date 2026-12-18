import {
  deserializeCatalogue,
  deriveStableId,
  parseStableId,
  MISSING,
  evaluateSourcePermission,
  presentField,
  sealCatalogue,
  serializeCatalogue,
  type DatasetVersionId,
  type MedicationCatalogueSnapshot,
  type SourcePermissionRecord,
} from '@intermed/domain';
import { ANMDMR_DEFAULT_SOURCE_KEY } from './anmdmr-xlsx-adapter';
import {
  ANMDMR_DATASET,
  hasExplicitAnmdmrUses,
  isWorkbookSha256,
  type PrivateAnmdmrStage,
} from './anmdmr-refresh';
import {
  assertValidConfig,
  canonicalizeConfig,
  type CanonicalImporterConfig,
  type PublishPorts,
  type PublishResult,
} from './core';
import { catalogueCounts, diffProducts } from './diff';
import { publish } from './publisher';

const publicUses = [
  'retrieval',
  'server-storage',
  'transformation',
  'display',
  'redistribution',
  'offline-cache',
] as const;

const personalUses = [
  'retrieval',
  'server-storage',
  'transformation',
  'display',
  'offline-cache',
] as const;
type ReleaseScope = 'public' | 'personal';

/** Exact Shell Test audience; never permits a caller-selected role or user. */
export const ANMDMR_PERSONAL_APPWRITE_USER = 'intermed-personal-ios';

export interface AnmdmrReleaseApproval {
  readonly permission: SourcePermissionRecord;
  readonly stagedFileSha256: string;
  readonly workbookSha256: string;
  readonly approvedBy: string;
  readonly approvedAt: string;
  readonly approvalReference: string;
  readonly attribution: string;
  readonly acceptsQuarantinedRows: boolean;
  readonly acceptsLargeRemoval: boolean;
  readonly baselineVersionId: DatasetVersionId | null;
  readonly baselineFingerprint: string | null;
}

export interface AnmdmrPersonalReleaseApproval extends AnmdmrReleaseApproval {
  readonly audience: 'personal-shell-test';
  readonly appwriteUserId: typeof ANMDMR_PERSONAL_APPWRITE_USER;
}

function permits(
  approval: AnmdmrReleaseApproval,
  sourceVersion: string,
  now: string,
  scope: ReleaseScope,
): boolean {
  if (!hasExplicitAnmdmrUses(approval.permission)) return false;
  if (
    scope === 'personal' &&
    (approval.permission.allowedUses.includes('redistribution') ||
      !approval.permission.prohibitedUses.includes('redistribution'))
  )
    return false;
  return (scope === 'public' ? publicUses : personalUses).every(
    (use) =>
      evaluateSourcePermission(
        approval.permission,
        { sourceKey: ANMDMR_DEFAULT_SOURCE_KEY, sourceVersion, use },
        now,
      ) === 'permitted',
  );
}

function createIdentityCatalogue(
  staged: MedicationCatalogueSnapshot,
  approval: AnmdmrReleaseApproval,
  scope: ReleaseScope,
): MedicationCatalogueSnapshot | null {
  const version = staged.datasetVersions[0];
  const source = staged.dataSources[0];
  if (
    !version ||
    !source ||
    staged.dataSources.length !== 1 ||
    version.status !== 'staging' ||
    version.dataset !== ANMDMR_DATASET ||
    source.sourceKey !== ANMDMR_DEFAULT_SOURCE_KEY ||
    version.upstreamVersion.status !== 'present' ||
    version.upstreamVersion.value !== approval.permission.sourceVersion ||
    version.rightsApprovalReference !== 'not-approved' ||
    staged.products.length === 0 ||
    version.id === approval.baselineVersionId
  )
    return null;
  let generationId = version.id;
  if (scope === 'personal') {
    const original = parseStableId('DatasetVersion', version.id);
    if (!original.ok) return null;
    const personal = deriveStableId(
      'DatasetVersion',
      original.sourceId,
      original.sourceRecordKey + '-personal-ios',
    );
    if (!personal.ok || personal.id === approval.baselineVersionId) return null;
    generationId = personal.id;
  }
  return sealCatalogue({
    ...staged,
    dataSources: [
      {
        ...source,
        name: 'ANMDMR Nomenclator',
        licenseOrPermissionReference: presentField(
          approval.permission.rightsReference,
        ),
        rightsStatus: 'granted',
        allowedUses: [...(scope === 'public' ? publicUses : personalUses)],
        prohibitedUses: approval.permission.prohibitedUses,
        permissionExpiresAt: presentField(approval.permission.expiresAt),
        attributionRequirements: presentField(approval.attribution),
        importMethod: 'xlsx-identity-only',
        coverageDescription:
          version.coverage === 'complete'
            ? 'Romanian medication identity catalogue'
            : 'Romanian medication identity catalogue; some conflicting or invalid rows were excluded',
        reviewOwner: approval.approvedBy,
        reviewedAt:
          new Date(approval.approvedAt).toISOString().slice(0, 19) + 'Z',
      },
    ],
    datasetVersions: [
      {
        ...version,
        id: generationId,
        version: `anmdmr-${approval.permission.sourceVersion}${scope === 'personal' ? '-personal-ios' : ''}`,
        rightsApprovalReference: approval.permission.rightsReference,
        clinicalReviewReference: approval.permission.clinicalReviewReference,
        previousVersionId:
          approval.baselineVersionId === null
            ? MISSING
            : presentField(approval.baselineVersionId),
        status: 'validated',
      },
    ],
    dosageForms: staged.dosageForms.map((form) => ({
      ...form,
      datasetVersionId: generationId,
    })),
    products: staged.products.map((product) => ({
      ...product,
      datasetVersionId: generationId,
      route: MISSING,
      atcCodeIds: [],
      manufacturerIds: [],
      marketingAuthorizationHolderId: MISSING,
      authorizationNumber: MISSING,
      authorizationDate: MISSING,
      authorizationStatus: MISSING,
      presentationOrPackDescription: MISSING,
      regulatoryDocumentIds: [],
    })),
    // Keep source DCI text on the product; never infer or publish ingredients,
    // ATC classifications, holders, or document bodies for this release.
    activeIngredients: [],
    medicationIngredients: [],
    atcCodes: [],
    manufacturers: [],
    marketingAuthorizationHolders: [],
    regulatoryDocuments: [],
  });
}

type AnmdmrReleasePorts = Omit<PublishPorts, 'readCandidate' | 'readReview'>;

function readReviewedStage(
  stagedBytes: Uint8Array,
  approval: AnmdmrReleaseApproval,
  sourceVersion: string,
  scope: ReleaseScope,
): {
  stage: PrivateAnmdmrStage;
  candidate: MedicationCatalogueSnapshot;
} | null {
  let stage: PrivateAnmdmrStage;
  try {
    stage = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(stagedBytes),
    ) as PrivateAnmdmrStage;
  } catch {
    return null;
  }
  if (
    stage?.workbookSha256 !== approval.workbookSha256 ||
    !isWorkbookSha256(stage.workbookSha256) ||
    stage.sourceVersion !== sourceVersion
  )
    return null;
  const raw = deserializeCatalogue(JSON.stringify(stage.catalogue));
  if (!raw.ok) return null;
  const candidate = createIdentityCatalogue(raw.snapshot, approval, scope);
  return candidate ? { stage, candidate } : null;
}

function guardReleaseWrites(
  ports: AnmdmrReleasePorts,
  writable: boolean,
  approval: AnmdmrReleaseApproval,
  sourceVersion: string,
  now: () => string,
  scope: ReleaseScope,
): AnmdmrReleasePorts {
  function guard(): void {
    if (!writable)
      throw new Error('ANMDMR baseline is not available for writes');
    if (!permits(approval, sourceVersion, now(), scope))
      throw new Error('ANMDMR permission no longer valid');
  }
  return {
    ...ports,
    readBaseline: writable
      ? ports.readBaseline
      : async () => ({
          baselineVersionId: approval.baselineVersionId,
          baselineFingerprint:
            approval.baselineFingerprint === null ? 'read-only-retry' : null,
        }),
    writeBundleFile: (...args) => {
      guard();
      return ports.writeBundleFile(...args);
    },
    writeDescriptorRow: (...args) => {
      guard();
      return ports.writeDescriptorRow(...args);
    },
    writeManifestRow: (...args) => {
      guard();
      return ports.writeManifestRow(...args);
    },
  };
}

interface AnmdmrReleaseRequest {
  readonly stagedBytes: Uint8Array;
  readonly config: CanonicalImporterConfig;
  readonly approval: AnmdmrReleaseApproval;
  readonly ports: AnmdmrReleasePorts;
  readonly now: () => string;
}
type AnmdmrReleaseResult =
  PublishResult | { readonly status: 'blocked'; readonly reason: string };

/** Public redistribution remains a separate explicit authorization. */
export function publishReviewedAnmdmrCatalogue(
  request: AnmdmrReleaseRequest,
): Promise<AnmdmrReleaseResult> {
  return publishReviewedAnmdmrRelease(request, 'public');
}

/** Fixed single-account release; approval must explicitly exclude redistribution. */
export async function publishReviewedPersonalAnmdmrCatalogue(
  request: Omit<AnmdmrReleaseRequest, 'approval'> & {
    readonly approval: AnmdmrPersonalReleaseApproval;
  },
): Promise<AnmdmrReleaseResult> {
  if (
    request.approval.audience !== 'personal-shell-test' ||
    request.approval.appwriteUserId !== ANMDMR_PERSONAL_APPWRITE_USER
  )
    return { status: 'blocked', reason: 'wrong-private-audience' };
  return publishReviewedAnmdmrRelease(request, 'personal');
}

async function publishReviewedAnmdmrRelease(
  { stagedBytes, config, approval, ports, now }: AnmdmrReleaseRequest,
  scope: ReleaseScope,
): Promise<AnmdmrReleaseResult> {
  assertValidConfig(config);
  const blocked = (reason: string) => ({ status: 'blocked' as const, reason });
  if (
    config.sourceKey !== ANMDMR_DEFAULT_SOURCE_KEY ||
    !permits(approval, config.sourceVersion, now(), scope)
  )
    return blocked('rights-not-permitted');
  if (
    !approval.approvedBy.trim() ||
    !approval.approvalReference.trim() ||
    !approval.attribution.trim() ||
    !Number.isFinite(Date.parse(approval.approvedAt)) ||
    Date.parse(approval.approvedAt) > Date.parse(now()) ||
    ports.sha256.hash(stagedBytes) !== approval.stagedFileSha256
  )
    return blocked('unreviewed-stage');

  const reviewed = readReviewedStage(
    stagedBytes,
    approval,
    config.sourceVersion,
    scope,
  );
  if (!reviewed) return blocked('invalid-stage');
  const { stage, candidate } = reviewed;
  const version = candidate.datasetVersions[0];
  if (!version) return blocked('invalid-stage');
  if (
    version.coverage !== 'complete' &&
    approval.acceptsQuarantinedRows !== true
  )
    return blocked('quarantined-rows-not-reviewed');

  const baseline = await ports.readBaseline(approval);
  const writable =
    baseline.baselineVersionId === approval.baselineVersionId &&
    baseline.baselineFingerprint === approval.baselineFingerprint &&
    (baseline.baselineVersionId === null || baseline.catalogue !== undefined);
  // A moved baseline must never authorize writes. An existing manifest still
  // goes through the publisher's full file/descriptor/manifest idempotency check.
  if (!writable && !(await ports.readPublishedManifest(version.id)))
    return blocked('baseline-changed');
  const { diff, largeRemovalRequired } = diffProducts(
    writable ? baseline.catalogue : undefined,
    candidate,
    config,
  );
  if (largeRemovalRequired && approval.acceptsLargeRemoval !== true)
    return blocked('large-removal-not-reviewed');
  const candidateBytes = new TextEncoder().encode(
    serializeCatalogue(candidate),
  );
  const binding = {
    candidateVersionId: version.id,
    candidateSha256: ports.sha256.hash(candidateBytes),
    rawSnapshotSha256: stage.workbookSha256,
    configSha256: ports.sha256.hash(canonicalizeConfig(config)),
    baselineVersionId: approval.baselineVersionId,
    baselineFingerprint: approval.baselineFingerprint,
    largeRemovalRequired,
  };
  if (!permits(approval, config.sourceVersion, now(), scope))
    return blocked('rights-not-permitted');

  return publish({
    config,
    candidateVersionId: version.id,
    approval: {
      ...binding,
      approvalReference: approval.approvalReference,
      approvedBy: approval.approvedBy,
      approvedAt: approval.approvedAt,
      largeRemovalApproved: approval.acceptsLargeRemoval === true,
      operationalApproval: true,
    },
    ports: {
      ...guardReleaseWrites(
        ports,
        writable,
        approval,
        config.sourceVersion,
        now,
        scope,
      ),
      readCandidate: async () => candidateBytes,
      readReview: async () => ({
        ...binding,
        // The snapshot is structurally complete for its reviewed coverage.
        // The public manifest still carries incomplete coverage when applicable.
        completeness: 'complete',
        recordCounts: catalogueCounts(candidate),
        diffSummary: diff,
        issues: [],
      }),
    },
  });
}
