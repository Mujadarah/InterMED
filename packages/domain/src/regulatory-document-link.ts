import type {
  DosageForm,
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
      readonly approvalExpiresAt: string;
      readonly freshnessExpiresAt: string;
    }
  | {
      readonly status: 'unavailable';
      readonly resolverVersion: typeof PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION;
      readonly reason: RegulatoryDocumentLinkUnavailableReason;
    };

/** The exact sealed generation used by the resolver. Display labels are never resolver input. */
export interface RegulatoryDocumentLinkCatalogue {
  readonly products: readonly MedicationProduct[];
  readonly dosageForms: readonly DosageForm[];
  readonly regulatoryDocuments: readonly RegulatoryDocument[];
}

interface DestinationParticipant {
  readonly exactBinding: Extract<BindingAnalysis, { ok: true }> | null;
}

interface DestinationUse {
  readonly productKeys: ReadonlySet<string>;
  readonly productScopes: ReadonlySet<string>;
  readonly participants: readonly DestinationParticipant[];
}

/** Precomputed byte-exact catalogue facts. Construct once per validated generation. */
export interface RegulatoryDocumentLinkContext {
  readonly catalogue: RegulatoryDocumentLinkCatalogue;
  readonly duplicateProductIdentityKeys: ReadonlySet<string>;
  readonly destinationUses: ReadonlyMap<string, DestinationUse>;
}

export interface RegulatoryDocumentLinkInput {
  readonly product: MedicationProduct;
  readonly regulatoryDocument: RegulatoryDocument;
  readonly context: RegulatoryDocumentLinkContext;
  /** Canonical UTC instant supplied by the caller. */
  readonly now: string;
}

const ANM_RCP_PREFIX = '/_/_RCP/';
const ANM_PIL_PREFIX = '/_/_PRO/';
const EMA_PRODUCT_INFORMATION_PREFIX = '/en/documents/product-information/';

function unavailable(
  reason: RegulatoryDocumentLinkUnavailableReason,
): RegulatoryDocumentLinkResolution {
  return {
    status: 'unavailable',
    resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    reason,
  };
}

function utf8Bytes(value: string): number[] {
  const bytes: number[] = [];
  const push = (code: number) => {
    if (code <= 0x7f) bytes.push(code);
    else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  };
  for (let index = 0; index < value.length; index += 1) {
    const first = value.charCodeAt(index);
    if (first >= 0xd800 && first <= 0xdbff && index + 1 < value.length) {
      const second = value.charCodeAt(index + 1);
      if (second >= 0xdc00 && second <= 0xdfff) {
        push(0x10000 + ((first - 0xd800) << 10) + (second - 0xdc00));
        index += 1;
        continue;
      }
    }
    push(first);
  }
  return bytes;
}

function utf8Equal(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  const leftBytes = utf8Bytes(left);
  const rightBytes = utf8Bytes(right);
  return (
    leftBytes.length === rightBytes.length &&
    leftBytes.every((byte, index) => byte === rightBytes[index])
  );
}

function presentValue(
  field: { readonly status: string; readonly value?: unknown } | undefined,
): string | null {
  return field?.status === 'present' && typeof field.value === 'string'
    ? field.value
    : null;
}

function meaningfulValue(
  field: { readonly status: string; readonly value?: unknown } | undefined,
): string | null {
  const value = presentValue(field);
  return value !== null && value.trim().length > 0 ? value : null;
}

function sameText(left: string | null, right: string | null): boolean {
  return left !== null && right !== null && utf8Equal(left, right);
}

function utcMillis(value: string): number | null {
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) return null;
  const canonical = new Date(millis).toISOString();
  return canonical === value || canonical.replace('.000Z', 'Z') === value
    ? millis
    : null;
}

interface StrictUrlParts {
  readonly host: string;
  readonly path: string;
}

function parseStrictUrl(raw: string): StrictUrlParts | 'malformed' | 'unsafe' {
  if (raw.length === 0 || raw.trim() !== raw || /\s/.test(raw)) {
    return 'malformed';
  }
  for (const character of raw) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 31 || code === 127) return 'malformed';
    if (code > 126) return 'unsafe';
  }
  if (raw.includes('?') || raw.includes('#')) return 'unsafe';
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(raw);
  if (!schemeMatch) return 'malformed';
  if (schemeMatch[1] !== 'https') return 'unsafe';
  const rest = raw.slice(schemeMatch[0].length);
  const slash = rest.indexOf('/');
  const authority = slash === -1 ? rest : rest.slice(0, slash);
  const path = slash === -1 ? '' : rest.slice(slash);
  if (!authority || path.length <= 1) return 'malformed';
  if (authority.includes('@') || authority.includes(':')) return 'unsafe';
  if (authority !== authority.toLowerCase()) return 'unsafe';
  if (raw.includes('%') || raw.includes('\\')) return 'unsafe';
  if (path.includes('//')) return 'unsafe';
  const segments = path.split('/').filter((segment) => segment.length > 0);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    return 'unsafe';
  }
  return { host: authority, path };
}

function approvedDocumentFilename(path: string, prefix: string): boolean {
  if (!path.startsWith(prefix)) return false;
  const filename = path.slice(prefix.length);
  return (
    /^[A-Za-z0-9][A-Za-z0-9._-]*\.pdf$/.test(filename) &&
    !filename.includes('..')
  );
}

function classifyOfficialDocumentUrl(
  raw: string,
  documentType: string,
  productScope: RegulatoryDocumentProductScope,
): 'ok' | 'malformed' | 'unsafe' {
  const parsed = parseStrictUrl(raw);
  if (parsed === 'malformed' || parsed === 'unsafe') return parsed;
  if (parsed.host === 'www.anm.ro') {
    if (
      documentType === 'RCP' &&
      approvedDocumentFilename(parsed.path, ANM_RCP_PREFIX)
    )
      return 'ok';
    if (
      documentType === 'PIL' &&
      approvedDocumentFilename(parsed.path, ANM_PIL_PREFIX)
    )
      return 'ok';
    return 'unsafe';
  }
  if (parsed.host === 'www.ema.europa.eu') {
    if (
      productScope === 'explicit-multi-product-subdocument' &&
      ['RCP', 'SmPC', 'PIL'].includes(documentType) &&
      approvedDocumentFilename(parsed.path, EMA_PRODUCT_INFORMATION_PREFIX)
    )
      return 'ok';
    return 'unsafe';
  }
  return 'unsafe';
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
    link.documentId,
    link.documentSourceId,
    link.documentSourceRecordKey,
    link.documentSourceVersion,
    link.cim,
    link.authorizationNumber,
    link.commercialName,
    link.strength,
    link.dosageForm,
    link.route,
  ].every((field) => meaningfulValue(field) !== null);
}

function exactProductKey(cim: string, authorizationNumber: string): string {
  return JSON.stringify([cim, authorizationNumber]);
}

function destinationKey(regulatoryDocument: RegulatoryDocument): string {
  return regulatoryDocument.url;
}

function findDosageForm(
  catalogue: RegulatoryDocumentLinkCatalogue,
  id: string,
): DosageForm | null {
  return catalogue.dosageForms.find((form) => utf8Equal(form.id, id)) ?? null;
}

type BindingAnalysis =
  | {
      readonly ok: true;
      readonly product: MedicationProduct;
      readonly regulatoryDocument: RegulatoryDocument;
      readonly link: RegulatoryDocumentDirectLink;
      readonly productKey: string;
      readonly expectedUrl: string;
      readonly approvalReference: string;
      readonly approvalScope: string;
      readonly approvedAtText: string;
      readonly approvalExpiresAtText: string;
      readonly verifiedAtText: string;
      readonly freshnessExpiresAtText: string;
    }
  | {
      readonly ok: false;
      readonly reason: RegulatoryDocumentLinkUnavailableReason;
    };

function bindingFailure(
  reason: RegulatoryDocumentLinkUnavailableReason,
): BindingAnalysis {
  return { ok: false, reason };
}

/** Validate exact record ownership, provenance, document metadata and product identity without time approval. */
function analyzeExactBinding(
  product: MedicationProduct,
  regulatoryDocument: RegulatoryDocument,
  catalogue: RegulatoryDocumentLinkCatalogue,
): BindingAnalysis {
  const link = regulatoryDocument.directLink;
  if (!link) return bindingFailure('missing-evidence');
  if (link.matcherVersion !== PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION)
    return bindingFailure('unsupported-version');
  if (link.targetKind !== 'direct-document')
    return bindingFailure('unsupported-target');
  if (!requiredEvidencePresent(link)) return bindingFailure('missing-evidence');
  if (
    link.productScope === 'explicit-multi-product-subdocument' &&
    meaningfulValue(link.subdocumentReference) === null
  ) {
    return bindingFailure('missing-evidence');
  }

  const expectedType = meaningfulValue(link.documentType)!;
  const expectedLanguage = meaningfulValue(link.language)!;
  const expectedVersion = meaningfulValue(link.documentVersion)!;
  const expectedUrl = meaningfulValue(link.url)!;
  const urlClass = classifyOfficialDocumentUrl(
    expectedUrl,
    regulatoryDocument.type,
    link.productScope,
  );
  if (urlClass === 'malformed') return bindingFailure('malformed-url');
  if (urlClass === 'unsafe') return bindingFailure('unsafe-url');

  if (
    !utf8Equal(regulatoryDocument.url, expectedUrl) ||
    !utf8Equal(regulatoryDocument.type, expectedType) ||
    !sameText(presentValue(regulatoryDocument.language), expectedLanguage) ||
    !sameText(
      presentValue(regulatoryDocument.documentVersion),
      expectedVersion,
    ) ||
    !sameText(meaningfulValue(link.documentId), regulatoryDocument.id) ||
    !sameText(
      meaningfulValue(link.documentSourceId),
      regulatoryDocument.sourceId,
    ) ||
    !sameText(
      meaningfulValue(link.documentSourceRecordKey),
      regulatoryDocument.sourceRecordKey,
    ) ||
    !sameText(
      meaningfulValue(link.documentSourceVersion),
      regulatoryDocument.sourceVersion,
    ) ||
    !utf8Equal(regulatoryDocument.productId, product.id)
  ) {
    return bindingFailure('document-mismatch');
  }

  const actualCim = meaningfulValue(product.cim);
  const actualAuthorization = meaningfulValue(product.authorizationNumber);
  const actualStrength = meaningfulValue(product.strengthText);
  const actualRoute = meaningfulValue(product.route);
  const actualFormId = presentValue(product.dosageFormId);
  const form =
    actualFormId === null ? null : findDosageForm(catalogue, actualFormId);
  if (
    actualCim === null ||
    actualAuthorization === null ||
    product.commercialName.trim().length === 0 ||
    actualStrength === null ||
    actualRoute === null ||
    actualFormId === null ||
    form === null ||
    form.originalSourceText.trim().length === 0
  ) {
    return bindingFailure('missing-product-identity');
  }

  const comparisons: readonly (readonly [string | null, string])[] = [
    [actualCim, meaningfulValue(link.cim)!],
    [actualAuthorization, meaningfulValue(link.authorizationNumber)!],
    [product.commercialName, meaningfulValue(link.commercialName)!],
    [actualStrength, meaningfulValue(link.strength)!],
    [form.originalSourceText, meaningfulValue(link.dosageForm)!],
    [actualRoute, meaningfulValue(link.route)!],
  ];
  if (
    comparisons.some(([actual, expected]) => !utf8Equal(actual ?? '', expected))
  ) {
    return bindingFailure('product-identity-mismatch');
  }

  const approvalReference = meaningfulValue(link.approvalReference);
  const approvalScope = meaningfulValue(link.approvalScope);
  const approvedAtText = meaningfulValue(link.approvedAt);
  const approvalExpiresAtText = meaningfulValue(link.approvalExpiresAt);
  const verifiedAtText = meaningfulValue(link.verifiedAt);
  const freshnessExpiresAtText = meaningfulValue(link.freshnessExpiresAt);
  return {
    ok: true,
    product,
    regulatoryDocument,
    link,
    productKey: exactProductKey(actualCim, actualAuthorization),
    expectedUrl,
    approvalReference: approvalReference ?? '',
    approvalScope: approvalScope ?? '',
    approvedAtText: approvedAtText ?? '',
    approvalExpiresAtText: approvalExpiresAtText ?? '',
    verifiedAtText: verifiedAtText ?? '',
    freshnessExpiresAtText: freshnessExpiresAtText ?? '',
  };
}

function exactProductKeyForProduct(product: MedicationProduct): string | null {
  const cim = meaningfulValue(product.cim);
  const authorization = meaningfulValue(product.authorizationNumber);
  return cim === null || authorization === null
    ? null
    : exactProductKey(cim, authorization);
}

/** Opaque exact identity when available; otherwise the exact product record ID as an unknown participant. */
function destinationParticipantKey(product: MedicationProduct): string {
  const cim = meaningfulValue(product.cim);
  const authorization = meaningfulValue(product.authorizationNumber);
  return cim !== null && authorization !== null
    ? JSON.stringify(['exact-product-participant', cim, authorization])
    : JSON.stringify(['unknown-product-participant', product.id]);
}

function missingOwnerParticipantKey(productId: string): string {
  return JSON.stringify(['missing-product-owner', productId]);
}

/** Build the exact cross-product destination and duplicate-identity context for one sealed generation. */
export function createRegulatoryDocumentLinkContext(
  catalogue: RegulatoryDocumentLinkCatalogue,
): RegulatoryDocumentLinkContext {
  const identityCounts = new Map<string, number>();
  for (const product of catalogue.products) {
    const key = exactProductKeyForProduct(product);
    if (key !== null)
      identityCounts.set(key, (identityCounts.get(key) ?? 0) + 1);
  }
  const duplicateProductIdentityKeys = new Set<string>();
  for (const [key, count] of identityCounts) {
    if (count > 1) duplicateProductIdentityKeys.add(key);
  }

  const destinations = new Map<
    string,
    {
      productKeys: Set<string>;
      productScopes: Set<string>;
      participants: DestinationParticipant[];
    }
  >();
  for (const regulatoryDocument of catalogue.regulatoryDocuments) {
    const owner = catalogue.products.find((product) =>
      utf8Equal(product.id, regulatoryDocument.productId),
    );
    const ownerKey = owner
      ? destinationParticipantKey(owner)
      : missingOwnerParticipantKey(regulatoryDocument.productId);
    const key = destinationKey(regulatoryDocument);
    const existing = destinations.get(key) ?? {
      productKeys: new Set<string>(),
      productScopes: new Set<string>(),
      participants: [],
    };
    existing.productKeys.add(ownerKey);
    existing.productScopes.add(
      regulatoryDocument.directLink?.productScope ?? '',
    );
    const analysis = owner
      ? analyzeExactBinding(owner, regulatoryDocument, catalogue)
      : null;
    existing.participants.push({
      exactBinding: analysis?.ok === true ? analysis : null,
    });
    destinations.set(key, existing);
  }

  const destinationUses = new Map<string, DestinationUse>();
  for (const [key, use] of destinations) {
    destinationUses.set(key, {
      productKeys: use.productKeys,
      productScopes: use.productScopes,
      participants: use.participants,
    });
  }
  return { catalogue, duplicateProductIdentityKeys, destinationUses };
}

type ExactBindingOk = Extract<BindingAnalysis, { ok: true }>;

function temporalUnavailableReason(
  analysis: ExactBindingOk,
  instant: number,
): RegulatoryDocumentLinkUnavailableReason | null {
  if (
    analysis.approvalReference.length === 0 ||
    analysis.approvalScope.length === 0 ||
    analysis.approvedAtText.length === 0 ||
    analysis.approvalExpiresAtText.length === 0
  ) {
    return 'approval-missing';
  }
  const approvedAt = utcMillis(analysis.approvedAtText);
  const approvalExpiresAt = utcMillis(analysis.approvalExpiresAtText);
  if (
    approvedAt === null ||
    approvalExpiresAt === null ||
    approvedAt >= approvalExpiresAt
  ) {
    return 'approval-malformed';
  }
  if (
    !utf8Equal(
      analysis.approvalScope,
      expectedApprovalScope(analysis.link.productScope),
    )
  ) {
    return 'approval-scope-mismatch';
  }
  if (instant < approvedAt) return 'approval-not-active';
  if (instant >= approvalExpiresAt) return 'approval-expired';

  if (
    analysis.verifiedAtText.length === 0 ||
    analysis.freshnessExpiresAtText.length === 0
  )
    return 'verification-missing';
  const verifiedAt = utcMillis(analysis.verifiedAtText);
  const freshnessExpiresAt = utcMillis(analysis.freshnessExpiresAtText);
  if (
    verifiedAt === null ||
    freshnessExpiresAt === null ||
    verifiedAt >= freshnessExpiresAt ||
    verifiedAt > instant
  ) {
    return 'verification-malformed';
  }
  if (instant >= freshnessExpiresAt) return 'verification-stale';
  return null;
}

function sharedScopeIsValid(
  regulatoryDocument: RegulatoryDocument,
  link: RegulatoryDocumentDirectLink,
  context: RegulatoryDocumentLinkContext,
  instant: number,
): boolean {
  const use = context.destinationUses.get(destinationKey(regulatoryDocument));
  if (!use || use.productKeys.size <= 1) return true;
  const parsed = parseStrictUrl(regulatoryDocument.url);
  if (parsed === 'malformed' || parsed === 'unsafe') return false;
  const requiredScope: RegulatoryDocumentProductScope =
    parsed.host === 'www.ema.europa.eu'
      ? 'explicit-multi-product-subdocument'
      : 'explicit-shared-authorizations';
  if (
    use.productScopes.size !== 1 ||
    !use.productScopes.has(requiredScope) ||
    link.productScope !== requiredScope
  ) {
    return false;
  }
  return use.participants.every((participant) => {
    if (!participant.exactBinding) return false;
    if (
      context.duplicateProductIdentityKeys.has(
        participant.exactBinding.productKey,
      )
    )
      return false;
    return (
      temporalUnavailableReason(participant.exactBinding, instant) === null
    );
  });
}

function earliestSharedTemporalBounds(
  regulatoryDocument: RegulatoryDocument,
  context: RegulatoryDocumentLinkContext,
): {
  readonly approvalExpiresAtText: string;
  readonly freshnessExpiresAtText: string;
} | null {
  const use = context.destinationUses.get(destinationKey(regulatoryDocument));
  if (!use || use.productKeys.size <= 1) return null;
  let earliestApproval: {
    readonly millis: number;
    readonly text: string;
  } | null = null;
  let earliestFreshness: {
    readonly millis: number;
    readonly text: string;
  } | null = null;
  for (const participant of use.participants) {
    const binding = participant.exactBinding;
    if (!binding) continue;
    const approvalMillis = utcMillis(binding.approvalExpiresAtText);
    const freshnessMillis = utcMillis(binding.freshnessExpiresAtText);
    if (
      approvalMillis !== null &&
      (earliestApproval === null || approvalMillis < earliestApproval.millis)
    ) {
      earliestApproval = {
        millis: approvalMillis,
        text: binding.approvalExpiresAtText,
      };
    }
    if (
      freshnessMillis !== null &&
      (earliestFreshness === null || freshnessMillis < earliestFreshness.millis)
    ) {
      earliestFreshness = {
        millis: freshnessMillis,
        text: binding.freshnessExpiresAtText,
      };
    }
  }
  if (earliestApproval === null || earliestFreshness === null) return null;
  return {
    approvalExpiresAtText: earliestApproval.text,
    freshnessExpiresAtText: earliestFreshness.text,
  };
}

/** Resolve one document for one exact product in one sealed generation. No network, redirects, fuzzy matching, or substitution. */
export function resolveRegulatoryDocumentLink(
  input: RegulatoryDocumentLinkInput,
): RegulatoryDocumentLinkResolution {
  const catalogueProduct = input.context.catalogue.products.find((product) =>
    utf8Equal(product.id, input.product.id),
  );
  if (!catalogueProduct) return unavailable('missing-product-identity');
  const catalogueDocument = input.context.catalogue.regulatoryDocuments.find(
    (regulatoryDocument) =>
      utf8Equal(regulatoryDocument.id, input.regulatoryDocument.id),
  );
  if (!catalogueDocument) return unavailable('document-mismatch');

  const analysis = analyzeExactBinding(
    catalogueProduct,
    catalogueDocument,
    input.context.catalogue,
  );
  if (!analysis.ok) return unavailable(analysis.reason);
  if (input.context.duplicateProductIdentityKeys.has(analysis.productKey)) {
    return unavailable('duplicate-product-identity');
  }

  const instant = utcMillis(input.now);
  if (instant === null) return unavailable('invalid-clock');

  const temporalReason = temporalUnavailableReason(analysis, instant);
  if (temporalReason !== null) return unavailable(temporalReason);
  if (
    !sharedScopeIsValid(
      catalogueDocument,
      analysis.link,
      input.context,
      instant,
    )
  ) {
    return unavailable('approval-scope-mismatch');
  }

  const temporalBounds = earliestSharedTemporalBounds(
    catalogueDocument,
    input.context,
  );
  return {
    status: 'verified-authorized',
    resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    url: analysis.expectedUrl,
    approvalReference: analysis.approvalReference,
    approvalScope: analysis.approvalScope,
    approvalExpiresAt:
      temporalBounds?.approvalExpiresAtText ?? analysis.approvalExpiresAtText,
    freshnessExpiresAt:
      temporalBounds?.freshnessExpiresAtText ?? analysis.freshnessExpiresAtText,
  };
}

/** Resolve the sealed product's declared documents together so duplicate positive candidates never become a silent choice.
 * The document array parameter remains for API compatibility; caller-supplied subsets and stale copies are intentionally ignored.
 */
export function resolveRegulatoryDocumentLinks(
  product: MedicationProduct,
  _documents: readonly RegulatoryDocument[],
  context: RegulatoryDocumentLinkContext,
  now: string,
): ReadonlyMap<RegulatoryDocumentId, RegulatoryDocumentLinkResolution> {
  const resolutions = new Map<
    RegulatoryDocumentId,
    RegulatoryDocumentLinkResolution
  >();
  const catalogueProduct = context.catalogue.products.find((candidate) =>
    utf8Equal(candidate.id, product.id),
  );
  if (!catalogueProduct) return resolutions;

  const seenIDs = new Set<string>();
  const candidates: {
    readonly id: RegulatoryDocumentId;
    readonly regulatoryDocument: RegulatoryDocument | null;
  }[] = [];
  for (const id of catalogueProduct.regulatoryDocumentIds) {
    const byteIdentity = JSON.stringify(utf8Bytes(id));
    if (seenIDs.has(byteIdentity)) continue;
    seenIDs.add(byteIdentity);
    candidates.push({
      id,
      regulatoryDocument:
        context.catalogue.regulatoryDocuments.find((regulatoryDocument) =>
          utf8Equal(regulatoryDocument.id, id),
        ) ?? null,
    });
  }

  const verifiedTypes = new Map<string, number>();
  for (const candidate of candidates) {
    const resolution = candidate.regulatoryDocument
      ? resolveRegulatoryDocumentLink({
          product: catalogueProduct,
          regulatoryDocument: candidate.regulatoryDocument,
          context,
          now,
        })
      : unavailable('missing-evidence');
    resolutions.set(candidate.id, resolution);
    if (
      candidate.regulatoryDocument &&
      resolution.status === 'verified-authorized'
    ) {
      verifiedTypes.set(
        candidate.regulatoryDocument.type,
        (verifiedTypes.get(candidate.regulatoryDocument.type) ?? 0) + 1,
      );
    }
  }
  for (const candidate of candidates) {
    const resolution = resolutions.get(candidate.id);
    if (
      candidate.regulatoryDocument &&
      resolution?.status === 'verified-authorized' &&
      (verifiedTypes.get(candidate.regulatoryDocument.type) ?? 0) > 1
    ) {
      resolutions.set(candidate.id, unavailable('ambiguous-document'));
    }
  }
  return resolutions;
}
