import type { RightsStatus, SourceUse } from './entities';

/** Record from a trusted source decision registry, not from dataset metadata. */
export interface SourcePermissionRecord {
  readonly sourceKey: string;
  readonly sourceVersion: string;
  readonly state: 'pending' | 'approved' | 'revoked';
  readonly rightsStatus: RightsStatus;
  readonly grantedAt: string;
  readonly expiresAt: string;
  readonly allowedUses: readonly SourceUse[];
  readonly prohibitedUses: readonly SourceUse[];
  readonly rightsReference: string;
  readonly clinicalReviewReference: string;
}

export interface SourcePermissionRequest {
  readonly sourceKey: string;
  readonly sourceVersion: string;
  readonly use: SourceUse;
}

export type SourcePermissionDecision =
  | 'permitted'
  | 'not-approved'
  | 'source-mismatch'
  | 'missing-evidence'
  | 'invalid-validity'
  | 'outside-validity'
  | 'use-not-approved';

function utcMillis(value: string): number | null {
  const millis = Date.parse(value);
  // Only accept canonical, round-trippable UTC instants. Date.parse alone
  // normalizes invalid dates such as November 31.
  return Number.isFinite(millis) && new Date(millis).toISOString() === value
    ? millis
    : null;
}

/**
 * Evaluate one explicit use, for one source version, at the caller's clock.
 * This helper neither authenticates the registry nor grants new approvals.
 * No runtime import or publication path calls it in this draft.
 */
export function evaluateSourcePermission(
  record: SourcePermissionRecord | null,
  request: SourcePermissionRequest,
  now: string,
): SourcePermissionDecision {
  if (
    !record ||
    record.state !== 'approved' ||
    record.rightsStatus !== 'granted'
  ) {
    return 'not-approved';
  }
  if (
    !request.sourceKey.trim() ||
    !request.sourceVersion.trim() ||
    record.sourceKey !== request.sourceKey ||
    record.sourceVersion !== request.sourceVersion
  ) {
    return 'source-mismatch';
  }
  if (
    !record.rightsReference.trim() ||
    !record.clinicalReviewReference.trim()
  ) {
    return 'missing-evidence';
  }
  const instant = utcMillis(now);
  const grant = utcMillis(record.grantedAt);
  const expiry = utcMillis(record.expiresAt);
  if (
    instant === null ||
    grant === null ||
    expiry === null ||
    grant >= expiry
  ) {
    return 'invalid-validity';
  }
  if (instant < grant || instant >= expiry) return 'outside-validity';
  if (
    request.use === 'automated-test' ||
    record.prohibitedUses.includes(request.use) ||
    !record.allowedUses.includes(request.use)
  ) {
    return 'use-not-approved';
  }
  return 'permitted';
}
