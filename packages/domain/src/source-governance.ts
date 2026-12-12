import type { RightsStatus, SourceUse } from './entities';

/**
 * Auditable source governance and revocation contracts.
 *
 * Pure domain types and helpers only — no network, storage, or vendor imports.
 * Every clinical source requires documented written permission, legal/owner and
 * clinical sign-off, explicit allowed uses, and active non-expired status
 * before publication. Revocation halts publication and flags affected bundles.
 */

export type SourceApprovalState =
  | 'proposed'
  | 'rights-pending'
  | 'clinical-review-pending'
  | 'approved'
  | 'suspended'
  | 'retired'
  | 'revoked';

export interface SourceOwnerSignOff {
  readonly signedBy: string;
  readonly signedAt: string;
  readonly reference: string;
}

export interface SourceRevocationRecord {
  readonly revokedAt: string;
  readonly revokedBy: string;
  readonly reason: string;
  readonly affectedDatasetVersionIds: readonly string[];
  readonly handlingPlan: string;
}

export interface SourceDecisionRecord {
  readonly sourceKey: string;
  readonly sourceName: string;
  readonly authority: string;
  readonly jurisdiction: string;
  readonly sourceUrl: string;
  readonly approvalState: SourceApprovalState;
  readonly rightsStatus: RightsStatus;
  readonly rightsEvidenceReference: string;
  readonly allowedUses: readonly SourceUse[];
  readonly prohibitedUses: readonly SourceUse[];
  readonly permissionGrantedAt: string | null;
  readonly permissionExpiresAt: string | null;
  readonly attributionRequirements: string;
  readonly clinicalReviewReference: string;
  readonly legalOwnerSignOff: SourceOwnerSignOff | null;
  readonly clinicalOwnerSignOff: SourceOwnerSignOff | null;
  readonly revocation?: SourceRevocationRecord;
}

/**
 * Operations required to stage, transform, display, redistribute, and cache
 * a live Romanian medication catalogue offline.
 */
export const REQUIRED_PRODUCTION_CATALOGUE_USES: readonly SourceUse[] = [
  'server-storage',
  'transformation',
  'display',
  'redistribution',
  'offline-cache',
];

export type SourceGovernanceViolation =
  | 'approval-not-granted'
  | 'source-revoked'
  | 'source-suspended-or-retired'
  | 'rights-not-granted'
  | 'rights-expired'
  | 'invalid-expiry-timestamp'
  | 'missing-rights-evidence'
  | 'missing-attribution'
  | 'missing-legal-signoff'
  | 'missing-clinical-signoff'
  | 'missing-clinical-review-reference'
  | `missing-allowed-use:${SourceUse}`
  | `prohibited-use:${SourceUse}`
  | 'automated-test-use-disallowed';

export interface SourceGovernanceAssessment {
  readonly ok: boolean;
  readonly expired: boolean;
  readonly revoked: boolean;
  readonly violations: readonly SourceGovernanceViolation[];
}

export interface BundleSourceReference {
  readonly datasetVersionId: string;
  readonly sourceKeys: readonly string[];
}

export type AffectedBundleReason =
  'source-revoked' | 'permission-expired' | 'rights-not-granted';

export interface AffectedBundleNotice {
  readonly datasetVersionId: string;
  readonly sourceKey: string;
  readonly reason: AffectedBundleReason;
  readonly detail: string;
}

function isFilled(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidSignOff(signOff: SourceOwnerSignOff | null): boolean {
  if (!signOff) return false;
  return (
    isFilled(signOff.signedBy) &&
    isFilled(signOff.signedAt) &&
    !Number.isNaN(Date.parse(signOff.signedAt)) &&
    isFilled(signOff.reference)
  );
}

/**
 * Evaluate whether a recorded source decision permits live production ingestion
 * and publication at `nowIso` for the specified `requiredUses`.
 */
export function assessSourceDecision(
  record: SourceDecisionRecord,
  requiredUses: readonly SourceUse[] = REQUIRED_PRODUCTION_CATALOGUE_USES,
  nowIso: string = new Date().toISOString(),
): SourceGovernanceAssessment {
  const violations: SourceGovernanceViolation[] = [];
  let expired = false;
  let revoked = false;

  if (record.approvalState === 'revoked' || record.revocation !== undefined) {
    revoked = true;
    violations.push('source-revoked');
  } else if (
    record.approvalState === 'suspended' ||
    record.approvalState === 'retired'
  ) {
    violations.push('source-suspended-or-retired');
  } else if (record.approvalState !== 'approved') {
    violations.push('approval-not-granted');
  }

  if (record.rightsStatus === 'expired') {
    expired = true;
    violations.push('rights-expired');
  } else if (record.rightsStatus !== 'granted') {
    violations.push('rights-not-granted');
  }

  const nowMs = Date.parse(nowIso);
  if (record.permissionExpiresAt !== null) {
    const expiresMs = Date.parse(record.permissionExpiresAt);
    if (Number.isNaN(expiresMs) || Number.isNaN(nowMs)) {
      violations.push('invalid-expiry-timestamp');
    } else if (expiresMs <= nowMs) {
      expired = true;
      if (!violations.includes('rights-expired')) {
        violations.push('rights-expired');
      }
    }
  }

  if (!isFilled(record.rightsEvidenceReference)) {
    violations.push('missing-rights-evidence');
  }
  if (!isFilled(record.attributionRequirements)) {
    violations.push('missing-attribution');
  }
  if (!isFilled(record.clinicalReviewReference)) {
    violations.push('missing-clinical-review-reference');
  }
  if (!isValidSignOff(record.legalOwnerSignOff)) {
    violations.push('missing-legal-signoff');
  }
  if (!isValidSignOff(record.clinicalOwnerSignOff)) {
    violations.push('missing-clinical-signoff');
  }

  if (record.allowedUses.includes('automated-test')) {
    violations.push('automated-test-use-disallowed');
  }
  for (const use of requiredUses) {
    if (!record.allowedUses.includes(use)) {
      violations.push(`missing-allowed-use:${use}`);
    }
    if (record.prohibitedUses.includes(use)) {
      violations.push(`prohibited-use:${use}`);
    }
  }

  return {
    ok: violations.length === 0,
    expired,
    revoked,
    violations,
  };
}

/**
 * Record a source revocation on an auditable decision record.
 * Transitions `approvalState` to `'revoked'`, updates `rightsStatus` to
 * `'expired'` (when `expired` is true) or `'denied'`, and attaches the
 * handling plan for published and cached client bundles.
 */
export function revokeSourceDecision(
  record: SourceDecisionRecord,
  revocation: SourceRevocationRecord,
  options: { readonly expired?: boolean } = {},
): SourceDecisionRecord {
  return {
    ...record,
    approvalState: 'revoked',
    rightsStatus: options.expired ? 'expired' : 'denied',
    revocation: {
      revokedAt: revocation.revokedAt,
      revokedBy: revocation.revokedBy,
      reason: revocation.reason,
      affectedDatasetVersionIds: [...revocation.affectedDatasetVersionIds],
      handlingPlan: revocation.handlingPlan,
    },
  };
}

/**
 * Identify published or locally cached bundles affected by a revoked, expired,
 * or non-granted source decision record.
 */
export function findAffectedBundles(
  records: readonly SourceDecisionRecord[],
  bundles: readonly BundleSourceReference[],
  nowIso: string = new Date().toISOString(),
): readonly AffectedBundleNotice[] {
  const byKey = new Map<string, SourceDecisionRecord>();
  for (const record of records) {
    byKey.set(record.sourceKey.toLowerCase(), record);
  }
  const notices: AffectedBundleNotice[] = [];
  for (const bundle of bundles) {
    for (const sourceKey of bundle.sourceKeys) {
      const record = byKey.get(sourceKey.toLowerCase());
      if (!record) continue;
      const assessment = assessSourceDecision(
        record,
        REQUIRED_PRODUCTION_CATALOGUE_USES,
        nowIso,
      );
      if (assessment.ok) continue;
      if (
        assessment.revoked ||
        record.revocation?.affectedDatasetVersionIds.includes(
          bundle.datasetVersionId,
        )
      ) {
        notices.push({
          datasetVersionId: bundle.datasetVersionId,
          sourceKey: record.sourceKey,
          reason: 'source-revoked',
          detail:
            record.revocation?.handlingPlan ??
            'Source permission has been revoked; halt distribution and flag local copies.',
        });
      } else if (assessment.expired) {
        notices.push({
          datasetVersionId: bundle.datasetVersionId,
          sourceKey: record.sourceKey,
          reason: 'permission-expired',
          detail:
            'Source permission has expired; halt publication until renewed.',
        });
      } else {
        notices.push({
          datasetVersionId: bundle.datasetVersionId,
          sourceKey: record.sourceKey,
          reason: 'rights-not-granted',
          detail: `Source rights gate failed (${assessment.violations.join(', ')}).`,
        });
      }
    }
  }
  return notices;
}
