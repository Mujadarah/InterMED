import type {
  MedicationProduct,
  RegulatoryDocument,
  RegulatoryDocumentDirectLink,
  RegulatoryDocumentProductScope,
} from './entities';
import type { RegulatoryDocumentId } from './ids';

/** Versioned exact-link matcher. Unknown versions must fail closed. */
export const PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION =
  'product-document-link-resolver-1';

export type RegulatoryDocumentLinkUnavailableReason =
  | 'missing-evidence'
  | 'unsupported-version'
  | 'unsupported-target'
  | 'malformed-url'
  | 'unsafe-url'
  | 'document-mismatch'
  | 'missing-product-identity'
  | 'product-identity-mismatch'
  | 'duplicate-product-identity'
  | 'approval-missing'
  | 'approval-malformed'
  | 'approval-scope-mismatch'
  | 'approval-not-active'
  | 'approval-expired'
  | 'verification-missing'
  | 'verification-malformed'
  | 'verification-stale'
  | 'invalid-clock'
  | 'ambiguous-document';

export type RegulatoryDocumentLinkResolution =
  | {
      readonly status: 'verified-authorized';
      readonly resolverVersion: typeof PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION;
      readonly url: string;
      readonly approvalReference: string;
      readonly approvalScope: string;
    }
  | {
      readonly status: 'unavailable';
      readonly resolverVersion: typeof PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION;
      readonly reason: RegulatoryDocumentLinkUnavailableReason;
    };

export interface RegulatoryDocumentLinkInput {
  readonly product: MedicationProduct;
  /** Exact display form text resolved by reference identity, never guessed. */
  readonly dosageForm: string | null;
  readonly regulatoryDocument: RegulatoryDocument;
  readonly duplicateProductIdentity: boolean;
  /** Canonical UTC instant supplied by the caller. */
  readonly now: string;
}

const OFFICIAL_DOCUMENT_HOSTS = new Set([
  'www.anm.ro',
  'nomenclator.anm.ro',
  'www.ema.europa.eu',
]);

function unavailable(
  reason: RegulatoryDocumentLinkUnavailableReason,
): RegulatoryDocumentLinkResolution {
  return {
    status: 'unavailable',
    resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    reason,
  };
}

function presentValue(
  field: { readonly status: string; readonly value?: unknown } | undefined,
): string | null {
  return field?.status === 'present' && typeof field.value === 'string'
    ? field.value
    : null;
}

function utcMillis(value: string): number | null {
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) return null;
  const canonical = new Date(millis).toISOString();
  return canonical === value || canonical.replace('.000Z', 'Z') === value
    ? millis
    : null;
}

function classifyOfficialDocumentUrl(
  raw: string,
): 'ok' | 'malformed' | 'unsafe' {
  if (raw.length === 0 || raw.trim() !== raw || /\s/.test(raw)) {
    return 'malformed';
  }
  for (const character of raw) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 31 || code === 127) return 'malformed';
  }
  if (raw.includes('?') || raw.includes('#')) return 'unsafe';
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(raw);
  if (!schemeMatch) return 'malformed';
  const rest = raw.slice(schemeMatch[0].length);
  const slash = rest.indexOf('/');
  const authority = slash === -1 ? rest : rest.slice(0, slash);
  const path = slash === -1 ? '' : rest.slice(slash);
  if (!authority || path.length <= 1) return 'malformed';
  if (/%(?![0-9A-Fa-f]{2})/.test(raw)) return 'malformed';
  if (
    schemeMatch[1] !== 'https' ||
    authority.includes('@') ||
    authority.includes(':') ||
    !OFFICIAL_DOCUMENT_HOSTS.has(authority.toLowerCase())
  ) {
    return 'unsafe';
  }
  return 'ok';
}

function expectedApprovalScope(
  productScope: RegulatoryDocumentProductScope,
): string {
  switch (productScope) {
    case 'single-product':
      return 'exact-product-direct-link';
    case 'explicit-shared-authorizations':
      return 'explicit-shared-authorization-direct-link';
    case 'explicit-multi-product-subdocument':
      return 'explicit-multi-product-subdocument-direct-link';
  }
}

function requiredEvidencePresent(link: RegulatoryDocumentDirectLink): boolean {
  return [
    link.documentType,
    link.language,
    link.documentVersion,
    link.url,
    link.cim,
    link.authorizationNumber,
    link.commercialName,
    link.strength,
    link.dosageForm,
    link.route,
  ].every((field) => presentValue(field) !== null);
}

/** Resolve one document for one product. No network, redirects, fuzzy matching, or substitution. */
export function resolveRegulatoryDocumentLink(
  input: RegulatoryDocumentLinkInput,
): RegulatoryDocumentLinkResolution {
  const link = input.regulatoryDocument.directLink;
  if (!link) return unavailable('missing-evidence');
  if (link.matcherVersion !== PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION)
    return unavailable('unsupported-version');
  if (link.targetKind !== 'direct-document')
    return unavailable('unsupported-target');
  if (!requiredEvidencePresent(link)) return unavailable('missing-evidence');

  const expectedUrl = presentValue(link.url)!;
  const urlClass = classifyOfficialDocumentUrl(expectedUrl);
  if (urlClass === 'malformed') return unavailable('malformed-url');
  if (urlClass === 'unsafe') return unavailable('unsafe-url');

  if (
    input.regulatoryDocument.url !== expectedUrl ||
    input.regulatoryDocument.type !== presentValue(link.documentType) ||
    presentValue(input.regulatoryDocument.language) !==
      presentValue(link.language) ||
    presentValue(input.regulatoryDocument.documentVersion) !==
      presentValue(link.documentVersion)
  ) {
    return unavailable('document-mismatch');
  }

  const actualIdentity = [
    presentValue(input.product.cim),
    presentValue(input.product.authorizationNumber),
    input.product.commercialName,
    presentValue(input.product.strengthText),
    input.dosageForm,
    presentValue(input.product.route),
  ];
  if (actualIdentity.some((value) => value === null))
    return unavailable('missing-product-identity');
  const expectedIdentity = [
    presentValue(link.cim),
    presentValue(link.authorizationNumber),
    presentValue(link.commercialName),
    presentValue(link.strength),
    presentValue(link.dosageForm),
    presentValue(link.route),
  ];
  if (actualIdentity.some((value, index) => value !== expectedIdentity[index]))
    return unavailable('product-identity-mismatch');
  if (input.duplicateProductIdentity)
    return unavailable('duplicate-product-identity');

  const instant = utcMillis(input.now);
  if (instant === null) return unavailable('invalid-clock');

  const approvalReference = presentValue(link.approvalReference);
  const approvalScope = presentValue(link.approvalScope);
  const approvedAtText = presentValue(link.approvedAt);
  const approvalExpiresAtText = presentValue(link.approvalExpiresAt);
  if (
    approvalReference === null ||
    approvalScope === null ||
    approvedAtText === null ||
    approvalExpiresAtText === null
  ) {
    return unavailable('approval-missing');
  }
  const approvedAt = utcMillis(approvedAtText);
  const approvalExpiresAt = utcMillis(approvalExpiresAtText);
  if (
    approvedAt === null ||
    approvalExpiresAt === null ||
    approvedAt >= approvalExpiresAt
  ) {
    return unavailable('approval-malformed');
  }
  if (approvalScope !== expectedApprovalScope(link.productScope))
    return unavailable('approval-scope-mismatch');
  if (instant < approvedAt) return unavailable('approval-not-active');
  if (instant >= approvalExpiresAt) return unavailable('approval-expired');

  const verifiedAtText = presentValue(link.verifiedAt);
  const freshnessExpiresAtText = presentValue(link.freshnessExpiresAt);
  if (verifiedAtText === null || freshnessExpiresAtText === null)
    return unavailable('verification-missing');
  const verifiedAt = utcMillis(verifiedAtText);
  const freshnessExpiresAt = utcMillis(freshnessExpiresAtText);
  if (
    verifiedAt === null ||
    freshnessExpiresAt === null ||
    verifiedAt >= freshnessExpiresAt ||
    verifiedAt > instant
  ) {
    return unavailable('verification-malformed');
  }
  if (instant >= freshnessExpiresAt) return unavailable('verification-stale');

  return {
    status: 'verified-authorized',
    resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    url: expectedUrl,
    approvalReference,
    approvalScope,
  };
}

/** Resolve a product's documents together so duplicate positive candidates never become a silent choice. */
export function resolveRegulatoryDocumentLinks(
  product: MedicationProduct,
  dosageForm: string | null,
  documents: readonly RegulatoryDocument[],
  context: { readonly duplicateProductIdentity: boolean; readonly now: string },
): ReadonlyMap<RegulatoryDocumentId, RegulatoryDocumentLinkResolution> {
  const resolutions = new Map<
    RegulatoryDocumentId,
    RegulatoryDocumentLinkResolution
  >();
  const verifiedTypes = new Map<string, number>();
  for (const regulatoryDocument of documents) {
    const resolution = resolveRegulatoryDocumentLink({
      product,
      dosageForm,
      regulatoryDocument,
      duplicateProductIdentity: context.duplicateProductIdentity,
      now: context.now,
    });
    resolutions.set(regulatoryDocument.id, resolution);
    if (resolution.status === 'verified-authorized') {
      verifiedTypes.set(
        regulatoryDocument.type,
        (verifiedTypes.get(regulatoryDocument.type) ?? 0) + 1,
      );
    }
  }
  for (const regulatoryDocument of documents) {
    const resolution = resolutions.get(regulatoryDocument.id);
    if (
      resolution?.status === 'verified-authorized' &&
      (verifiedTypes.get(regulatoryDocument.type) ?? 0) > 1
    ) {
      resolutions.set(regulatoryDocument.id, unavailable('ambiguous-document'));
    }
  }
  return resolutions;
}
