import {
  assessSourceDecision,
  REQUIRED_PRODUCTION_CATALOGUE_USES,
  type MedicationCatalogueSnapshot,
  type SourceDecisionRecord,
  type SourceUse,
} from '@intermed/domain';
import { isRecord } from './deep-equal';
import { normalizeKey } from './normalize';
import type { RawRow } from './parser-facade';

export interface RightsPolicyEvaluation {
  readonly ok: boolean;
  readonly reason: 'ok' | 'rights-expired' | 'rights-rejected';
  readonly issues: readonly string[];
}

export interface RightsEvaluationOptions {
  readonly requiredUses?: readonly SourceUse[];
  readonly evaluationTimestamp?: string;
  readonly sourceDecisionRegistry?: readonly SourceDecisionRecord[];
}

function isPresentString(
  value: unknown,
): value is { status: 'present'; value: string } {
  return (
    isRecord(value) &&
    value.status === 'present' &&
    typeof value.value === 'string' &&
    value.value.trim().length > 0
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function evaluateDecisionRegistry(
  sourceKey: string,
  requiredUses: readonly SourceUse[],
  evaluationTimestamp: string,
  registry: readonly SourceDecisionRecord[] | undefined,
): { readonly expired: boolean; readonly issues: string[] } {
  if (!registry) return { expired: false, issues: [] };
  const normalized = normalizeKey(sourceKey);
  const record = registry.find(
    (entry) => normalizeKey(entry.sourceKey) === normalized,
  );
  if (!record) {
    return {
      expired: false,
      issues: ['rights:decision-record-missing'],
    };
  }
  const assessment = assessSourceDecision(
    record,
    requiredUses,
    evaluationTimestamp,
  );
  if (assessment.ok) return { expired: false, issues: [] };
  return {
    expired: assessment.expired,
    issues: assessment.violations.map((violation) => `rights:${violation}`),
  };
}

/**
 * Enforce machine-readable source rights on a raw non-synthetic snapshot
 * before staging. Rejects unresolved, denied, or expired permissions, missing
 * required allowedUses, prohibited uses, missing written permission/attribution
 * references, unpermitted cached regulatory documents, and revoked registry
 * decisions.
 */
export function evaluateRawSourceRights(
  dataSource: RawRow,
  datasetVersion: RawRow,
  regulatoryDocuments: readonly RawRow[],
  options: RightsEvaluationOptions = {},
): RightsPolicyEvaluation {
  const requiredUses =
    options.requiredUses ?? REQUIRED_PRODUCTION_CATALOGUE_USES;
  const evaluationTimestamp =
    options.evaluationTimestamp ??
    (isNonEmptyString(datasetVersion.importedAt)
      ? datasetVersion.importedAt
      : new Date().toISOString());

  const issues: string[] = [];
  let expired = false;

  const rightsStatus = dataSource.rightsStatus;
  if (rightsStatus === 'expired') {
    expired = true;
    issues.push('rights:status-expired');
  } else if (rightsStatus !== 'granted') {
    issues.push(
      `rights:status-${typeof rightsStatus === 'string' ? rightsStatus : 'invalid'}`,
    );
  }

  const allowedUses = asStringArray(dataSource.allowedUses);
  const prohibitedUses = asStringArray(dataSource.prohibitedUses);

  if (allowedUses.includes('automated-test')) {
    issues.push('rights:automated-test-disallowed');
  }
  for (const use of requiredUses) {
    if (!allowedUses.includes(use)) {
      issues.push(`rights:missing-use:${use}`);
    }
    if (prohibitedUses.includes(use)) {
      issues.push(`rights:prohibited-use:${use}`);
    }
  }

  if (!isPresentString(dataSource.licenseOrPermissionReference)) {
    issues.push('rights:missing-permission-reference');
  }
  if (!isPresentString(dataSource.attributionRequirements)) {
    issues.push('rights:missing-attribution');
  }
  if (!isNonEmptyString(datasetVersion.rightsApprovalReference)) {
    issues.push('rights:missing-approval-reference');
  }
  if (!isNonEmptyString(datasetVersion.clinicalReviewReference)) {
    issues.push('rights:missing-clinical-review-reference');
  }

  const permissionExpiresAt = dataSource.permissionExpiresAt;
  if (isPresentString(permissionExpiresAt)) {
    const expiresMs = Date.parse(permissionExpiresAt.value);
    const nowMs = Date.parse(evaluationTimestamp);
    if (Number.isNaN(expiresMs) || Number.isNaN(nowMs)) {
      issues.push('rights:invalid-expiry-timestamp');
    } else if (expiresMs <= nowMs) {
      expired = true;
      issues.push('rights:expired');
    }
  }

  for (const doc of regulatoryDocuments) {
    if (
      isPresentString(doc.cachedContentReference) &&
      doc.cacheRightsStatus !== 'permitted'
    ) {
      issues.push('rights:document-cache-prohibited');
      break;
    }
  }

  if (isNonEmptyString(dataSource.sourceKey)) {
    const registryResult = evaluateDecisionRegistry(
      dataSource.sourceKey,
      requiredUses,
      evaluationTimestamp,
      options.sourceDecisionRegistry,
    );
    if (registryResult.expired) expired = true;
    issues.push(...registryResult.issues);
  }

  if (issues.length === 0) {
    return { ok: true, reason: 'ok', issues: [] };
  }
  return {
    ok: false,
    reason: expired ? 'rights-expired' : 'rights-rejected',
    issues,
  };
}

/**
 * Re-verify source rights and revocation status on a sealed domain catalogue
 * before publication. Halts publication if permissions expired or were revoked
 * between staging and publication.
 */
export function evaluateCatalogueSourceRights(
  catalogue: MedicationCatalogueSnapshot,
  options: RightsEvaluationOptions = {},
): RightsPolicyEvaluation {
  const requiredUses =
    options.requiredUses ?? REQUIRED_PRODUCTION_CATALOGUE_USES;
  const version = catalogue.datasetVersions[0];
  const evaluationTimestamp =
    options.evaluationTimestamp ??
    version?.importedAt ??
    new Date().toISOString();

  const issues: string[] = [];
  let expired = false;

  if (catalogue.dataSources.length === 0) {
    return {
      ok: false,
      reason: 'rights-rejected',
      issues: ['rights:missing-data-source'],
    };
  }

  for (const source of catalogue.dataSources) {
    if (source.rightsStatus === 'expired') {
      expired = true;
      issues.push('rights:status-expired');
    } else if (source.rightsStatus !== 'granted') {
      issues.push(`rights:status-${source.rightsStatus}`);
    }
    if (source.allowedUses.includes('automated-test')) {
      issues.push('rights:automated-test-disallowed');
    }
    for (const use of requiredUses) {
      if (!source.allowedUses.includes(use)) {
        issues.push(`rights:missing-use:${use}`);
      }
      if (source.prohibitedUses.includes(use)) {
        issues.push(`rights:prohibited-use:${use}`);
      }
    }
    if (
      source.licenseOrPermissionReference.status !== 'present' ||
      !source.licenseOrPermissionReference.value.trim()
    ) {
      issues.push('rights:missing-permission-reference');
    }
    if (
      source.attributionRequirements.status !== 'present' ||
      !source.attributionRequirements.value.trim()
    ) {
      issues.push('rights:missing-attribution');
    }
    if (source.permissionExpiresAt.status === 'present') {
      const expiresMs = Date.parse(source.permissionExpiresAt.value);
      const nowMs = Date.parse(evaluationTimestamp);
      if (Number.isNaN(expiresMs) || Number.isNaN(nowMs)) {
        issues.push('rights:invalid-expiry-timestamp');
      } else if (expiresMs <= nowMs) {
        expired = true;
        issues.push('rights:expired');
      }
    }
    const registryResult = evaluateDecisionRegistry(
      source.sourceKey,
      requiredUses,
      evaluationTimestamp,
      options.sourceDecisionRegistry,
    );
    if (registryResult.expired) expired = true;
    issues.push(...registryResult.issues);
  }

  for (const doc of catalogue.regulatoryDocuments) {
    if (
      doc.cachedContentReference.status === 'present' &&
      doc.cachedContentReference.value.trim().length > 0 &&
      doc.cacheRightsStatus !== 'permitted'
    ) {
      issues.push('rights:document-cache-prohibited');
      break;
    }
  }

  if (issues.length === 0) {
    return { ok: true, reason: 'ok', issues: [] };
  }
  return {
    ok: false,
    reason: expired ? 'rights-expired' : 'rights-rejected',
    issues,
  };
}
