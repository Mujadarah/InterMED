import type { FieldState } from './field';
import type { MedicationProduct, ProductStatus } from './entities';
import { foldLegacyCedilla } from './identity';

/**
 * Version of the deterministic medication availability classification rules.
 * Any clinically relevant change to these rules requires a version bump and
 * explicit clinical review per plan/CLINICAL_SAFETY.md.
 */
export const MEDICATION_STATUS_RULES_VERSION = '1.0.0';

/** Explicit availability states across search, favorites, and product detail. */
export type MedicationAvailabilityStatus =
  'active' | 'withdrawn-or-suspended' | 'removed' | 'unresolved';

/** Deterministic classification of a product's catalogue and authorization status. */
export interface MedicationAvailabilityClassification {
  readonly status: MedicationAvailabilityStatus;
  readonly isActive: boolean;
  readonly productStatus: ProductStatus;
  /** Verbatim source authorizationStatus text when present and non-blank, otherwise null. */
  readonly authorizationStatusText: string | null;
  /** True when the source authorizationStatus indicates a withdrawn/suspended/inactive state. */
  readonly hasInactiveAuthorization: boolean;
  readonly rulesVersion: string;
}

/**
 * Word-boundary pattern matched against diacritic-folded, lowercased source
 * `authorizationStatus` text (English and Romanian regulatory terminology).
 * Missing or unknown fields are never treated as inactive here.
 */
const INACTIVE_AUTHORIZATION_PATTERN =
  /\b(?:withdrawn|suspended|revoked|cancelled|canceled|expired|recalled|discontinued|lapsed|inactive|retras|retrasa|retrase|retragere|suspendat|suspendata|suspendate|suspendare|anulat|anulata|anulate|anulare|expirat|expirata|expirate|expirare|revocat|revocata|revocate|incetat|incetata|inactiv|inactiva)\b/u;

function foldAuthorizationText(value: string): string {
  return foldLegacyCedilla(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Extract verbatim non-blank authorization status text without modifying it. */
export function verbatimAuthorizationStatus(
  field: FieldState<string>,
): string | null {
  if (field.status !== 'present') return null;
  return field.value.trim().length > 0 ? field.value : null;
}

/**
 * Return true when a present `authorizationStatus` carries a withdrawn,
 * suspended, revoked, cancelled, expired, or inactive regulatory state.
 */
export function isInactiveAuthorizationStatus(
  field: FieldState<string>,
): boolean {
  const text = verbatimAuthorizationStatus(field);
  if (text === null) return false;
  return INACTIVE_AUTHORIZATION_PATTERN.test(foldAuthorizationText(text));
}

/**
 * Deterministically classify a medication product's availability from its
 * catalogue `status` and verbatim `authorizationStatus` field.
 */
export function classifyMedicationAvailability(
  product: Pick<MedicationProduct, 'status' | 'authorizationStatus'>,
): MedicationAvailabilityClassification {
  const authorizationStatusText = verbatimAuthorizationStatus(
    product.authorizationStatus,
  );
  const hasInactiveAuthorization = isInactiveAuthorizationStatus(
    product.authorizationStatus,
  );

  let status: MedicationAvailabilityStatus;
  if (product.status === 'removed') status = 'removed';
  else if (product.status === 'unresolved') status = 'unresolved';
  else if (hasInactiveAuthorization) status = 'withdrawn-or-suspended';
  else status = 'active';

  return {
    status,
    isActive: status === 'active',
    productStatus: product.status,
    authorizationStatusText,
    hasInactiveAuthorization,
    rulesVersion: MEDICATION_STATUS_RULES_VERSION,
  };
}
