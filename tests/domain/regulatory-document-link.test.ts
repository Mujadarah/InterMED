import { describe, expect, it } from 'vitest';
import {
  deserializeCatalogue,
  PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
  presentField,
  resolveRegulatoryDocumentLink,
  resolveRegulatoryDocumentLinks,
  sealCatalogue,
  serializeCatalogue,
  type MedicationProduct,
  type RegulatoryDocument,
  type RegulatoryDocumentDirectLink,
} from '@intermed/domain';
import { document, dosageForm, emptyCatalogue, product } from './builders';

const NOW = '2026-06-01T00:00:00.000Z';
const RCP_URL = 'https://www.anm.ro/_/_RCP/FICT-PRODUCT.pdf';
const APPROVAL_REFERENCE = 'synthetic-direct-link-approval-001';
const APPROVAL_SCOPE = 'exact-product-direct-link';
const DOCUMENT_VERSION = 'synthetic-rcp-v1';

function exactProductFixture(
  sourceProductId = 'SP-LINK-001',
  identity: Partial<{
    cim: string;
    authorizationNumber: string;
    commercialName: string;
    strength: string;
    form: string;
    route: string;
  }> = {},
) {
  const values = {
    cim: 'W00000001',
    authorizationNumber: '12345/2026/01',
    commercialName: 'Fictivol',
    strength: '500 mg',
    form: 'fictional tablet',
    route: 'oral',
    ...identity,
  };
  const form = dosageForm(`DF-${sourceProductId}`, values.form);
  const row = product(sourceProductId, values.commercialName, {
    cim: presentField(values.cim),
    strengthText: presentField(values.strength),
    dosageFormId: presentField(form.id),
    route: presentField(values.route),
    authorizationNumber: presentField(values.authorizationNumber),
  });
  return { row, form, values };
}

function directLinkEvidence(
  overrides: Partial<RegulatoryDocumentDirectLink> = {},
): RegulatoryDocumentDirectLink {
  return {
    matcherVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    targetKind: 'direct-document',
    productScope: 'single-product',
    documentType: presentField('RCP'),
    language: presentField('ro'),
    documentVersion: presentField(DOCUMENT_VERSION),
    url: presentField(RCP_URL),
    cim: presentField('W00000001'),
    authorizationNumber: presentField('12345/2026/01'),
    commercialName: presentField('Fictivol'),
    strength: presentField('500 mg'),
    dosageForm: presentField('fictional tablet'),
    route: presentField('oral'),
    approvalReference: presentField(APPROVAL_REFERENCE),
    approvalScope: presentField(APPROVAL_SCOPE),
    approvedAt: presentField('2026-01-01T00:00:00.000Z'),
    approvalExpiresAt: presentField('2027-01-01T00:00:00.000Z'),
    verifiedAt: presentField('2026-05-01T00:00:00.000Z'),
    freshnessExpiresAt: presentField('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function linkedDocument(
  row: MedicationProduct,
  directLink: RegulatoryDocumentDirectLink | undefined,
  overrides: Partial<RegulatoryDocument> = {},
): RegulatoryDocument {
  const base = document(`RD-${row.sourceProductId}`, row.id);
  return {
    ...base,
    type: 'RCP',
    url: RCP_URL,
    language: presentField('ro'),
    documentVersion: presentField(DOCUMENT_VERSION),
    ...(directLink ? { directLink } : {}),
    ...overrides,
  };
}

function resolve(
  row: MedicationProduct,
  formName: string,
  doc: RegulatoryDocument,
  overrides: Partial<Parameters<typeof resolveRegulatoryDocumentLink>[0]> = {},
) {
  return resolveRegulatoryDocumentLink({
    product: row,
    dosageForm: formName,
    regulatoryDocument: doc,
    duplicateProductIdentity: false,
    now: NOW,
    ...overrides,
  });
}

describe('regulatory document direct-link resolver', () => {
  it('verifies an exact synthetic RCP product authorization link', () => {
    const { row, form } = exactProductFixture();
    const doc = linkedDocument(row, directLinkEvidence());
    expect(resolve(row, form.displayName, doc)).toEqual({
      status: 'verified-authorized',
      resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
      url: RCP_URL,
      approvalReference: APPROVAL_REFERENCE,
      approvalScope: APPROVAL_SCOPE,
    });
  });

  it('keeps a document without direct-link evidence missing rather than guessing', () => {
    const { row, form } = exactProductFixture();
    expect(
      resolve(row, form.displayName, linkedDocument(row, undefined)),
    ).toEqual({
      status: 'unavailable',
      reason: 'missing-evidence',
      resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    });
  });

  it.each([
    [
      'unsupported matcher version',
      { matcherVersion: 'future-2' },
      'unsupported-version',
    ],
    [
      'register search target',
      { targetKind: 'register-search' as const },
      'unsupported-target',
    ],
    ['malformed URL', { url: presentField('not a url') }, 'malformed-url'],
    [
      'nonofficial host',
      { url: presentField('https://example.invalid/fict-product.pdf') },
      'unsafe-url',
    ],
    [
      'userinfo',
      { url: presentField('https://user@www.anm.ro/_/_RCP/FICT-PRODUCT.pdf') },
      'unsafe-url',
    ],
    ['query', { url: presentField(`${RCP_URL}?download=1`) }, 'unsafe-url'],
    ['fragment', { url: presentField(`${RCP_URL}#page=1`) }, 'unsafe-url'],
    [
      'plain HTTP',
      { url: presentField(RCP_URL.replace('https://', 'http://')) },
      'unsafe-url',
    ],
    [
      'wrong evidence type',
      { documentType: presentField('PIL') },
      'document-mismatch',
    ],
    [
      'wrong evidence language',
      { language: presentField('en') },
      'document-mismatch',
    ],
    [
      'wrong evidence document version',
      { documentVersion: presentField('other-rcp-v2') },
      'document-mismatch',
    ],
    [
      'missing document version evidence',
      { documentVersion: { status: 'missing' as const } },
      'missing-evidence',
    ],
    [
      'wrong CIM',
      { cim: presentField('W00000002') },
      'product-identity-mismatch',
    ],
    [
      'wrong full authorization',
      { authorizationNumber: presentField('12345/2026/02') },
      'product-identity-mismatch',
    ],
    [
      'wrong strength',
      { strength: presentField('250 mg') },
      'product-identity-mismatch',
    ],
    [
      'wrong form',
      { dosageForm: presentField('fictional syrup') },
      'product-identity-mismatch',
    ],
    [
      'wrong route',
      { route: presentField('intravenous') },
      'product-identity-mismatch',
    ],
    [
      'wrong commercial name',
      { commercialName: presentField('Fictivol Duo') },
      'product-identity-mismatch',
    ],
    [
      'missing approval',
      { approvalReference: { status: 'missing' as const } },
      'approval-missing',
    ],
    [
      'malformed approval date',
      { approvedAt: presentField('2026-02-31T00:00:00.000Z') },
      'approval-malformed',
    ],
    [
      'approval scope mismatch',
      { approvalScope: presentField('unscoped') },
      'approval-scope-mismatch',
    ],
    [
      'missing verification',
      { verifiedAt: { status: 'missing' as const } },
      'verification-missing',
    ],
    [
      'malformed verification date',
      { verifiedAt: presentField('not-a-date') },
      'verification-malformed',
    ],
  ])('fails closed for %s', (_name, directOverride, reason) => {
    const { row, form } = exactProductFixture();
    const doc = linkedDocument(row, directLinkEvidence(directOverride));
    expect(resolve(row, form.displayName, doc)).toEqual({
      status: 'unavailable',
      reason,
      resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    });
  });

  it('fails closed when the caller clock is not a canonical UTC instant', () => {
    const { row, form } = exactProductFixture();
    const doc = linkedDocument(row, directLinkEvidence());
    expect(resolve(row, form.displayName, doc, { now: 'not-a-date' })).toEqual({
      status: 'unavailable',
      reason: 'invalid-clock',
      resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    });
  });

  it('fails closed when exact product identity is unavailable', () => {
    const { row, form } = exactProductFixture();
    const incomplete = { ...row, strengthText: { status: 'missing' as const } };
    const doc = linkedDocument(row, directLinkEvidence());
    expect(resolve(incomplete, form.displayName, doc)).toEqual({
      status: 'unavailable',
      reason: 'missing-product-identity',
      resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    });
  });

  it('fails closed when exact CIM and authorization identity are duplicated across products', () => {
    const { row, form } = exactProductFixture();
    const doc = linkedDocument(row, directLinkEvidence());
    expect(
      resolve(row, form.displayName, doc, { duplicateProductIdentity: true }),
    ).toEqual({
      status: 'unavailable',
      reason: 'duplicate-product-identity',
      resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    });
  });

  it('does not allow a direct link before approval or after approval expiry', () => {
    const { row, form } = exactProductFixture();
    const doc = linkedDocument(row, directLinkEvidence());
    expect(
      resolve(row, form.displayName, doc, { now: '2025-12-31T23:59:59.999Z' }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'approval-not-active',
    });
    expect(
      resolve(row, form.displayName, doc, { now: '2027-01-01T00:00:00.000Z' }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'approval-expired',
    });
  });

  it('does not allow a stale verification', () => {
    const { row, form } = exactProductFixture();
    const doc = linkedDocument(row, directLinkEvidence());
    expect(
      resolve(row, form.displayName, doc, { now: '2026-12-01T00:00:00.000Z' }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'verification-stale',
    });
  });

  it('marks two verified same-type candidates ambiguous instead of choosing one', () => {
    const { row, form } = exactProductFixture();
    const first = linkedDocument(row, directLinkEvidence());
    const second = {
      ...linkedDocument(row, directLinkEvidence()),
      id: document('RD-LINK-SECOND', row.id).id,
      sourceRecordKey: 'RD-LINK-SECOND',
    };
    const resolutions = resolveRegulatoryDocumentLinks(
      row,
      form.displayName,
      [first, second],
      {
        duplicateProductIdentity: false,
        now: NOW,
      },
    );
    expect(Object.fromEntries(resolutions)).toEqual({
      [first.id]: {
        status: 'unavailable',
        reason: 'ambiguous-document',
        resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
      },
      [second.id]: {
        status: 'unavailable',
        reason: 'ambiguous-document',
        resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
      },
    });
  });

  it('allows one shared synthetic document URL only when each authorization is explicitly evidenced', () => {
    const first = exactProductFixture('SP-LINK-001');
    const second = exactProductFixture('SP-LINK-002', {
      cim: 'W00000002',
      authorizationNumber: '12345/2026/02',
    });
    const sharedScope = {
      productScope: 'explicit-shared-authorizations' as const,
      approvalScope: presentField('explicit-shared-authorization-direct-link'),
    };
    const firstDoc = linkedDocument(first.row, directLinkEvidence(sharedScope));
    const secondDoc = linkedDocument(
      second.row,
      directLinkEvidence({
        ...sharedScope,
        cim: presentField('W00000002'),
        authorizationNumber: presentField('12345/2026/02'),
      }),
    );
    expect(resolve(first.row, first.form.displayName, firstDoc)).toMatchObject({
      status: 'verified-authorized',
      url: RCP_URL,
    });
    expect(
      resolve(second.row, second.form.displayName, secondDoc),
    ).toMatchObject({
      status: 'verified-authorized',
      url: RCP_URL,
    });
  });

  it('requires the matching approval scope for a verified multi-product subdocument', () => {
    const { row, form } = exactProductFixture();
    const evidence = directLinkEvidence({
      productScope: 'explicit-multi-product-subdocument',
      approvalScope: presentField(
        'explicit-multi-product-subdocument-direct-link',
      ),
    });
    expect(
      resolve(row, form.displayName, linkedDocument(row, evidence)),
    ).toMatchObject({
      status: 'verified-authorized',
    });
    const wrongScope = {
      ...evidence,
      approvalScope: presentField('exact-product-direct-link'),
    };
    expect(
      resolve(row, form.displayName, linkedDocument(row, wrongScope)),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'approval-scope-mismatch',
    });
  });
});

describe('regulatory document direct-link serialization', () => {
  it('round-trips optional evidence and accepts legacy documents without it', () => {
    const { row } = exactProductFixture();
    const withEvidence = linkedDocument(row, directLinkEvidence());
    const legacy = document('RD-LEGACY', row.id);
    const linked = {
      ...row,
      regulatoryDocumentIds: [withEvidence.id, legacy.id],
    };
    const snapshot = sealCatalogue(
      emptyCatalogue({
        products: [linked],
        regulatoryDocuments: [withEvidence, legacy],
      }),
    );
    const json = serializeCatalogue(snapshot);
    expect(json).toContain('"directLink"');
    const parsed = deserializeCatalogue(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot).toEqual(snapshot);
    expect(parsed.snapshot.regulatoryDocuments[1]?.directLink).toBeUndefined();
  });

  it('rejects unknown and incomplete direct-link evidence keys', () => {
    const { row } = exactProductFixture();
    const linked = {
      ...row,
      regulatoryDocumentIds: [linkedDocument(row, directLinkEvidence()).id],
    };
    const snapshot = sealCatalogue(
      emptyCatalogue({
        products: [linked],
        regulatoryDocuments: [linkedDocument(row, directLinkEvidence())],
      }),
    );
    const payload = JSON.parse(serializeCatalogue(snapshot)) as {
      regulatoryDocuments: Record<string, unknown>[];
    };
    const doc = payload.regulatoryDocuments[0]!;
    const direct = doc.directLink as Record<string, unknown>;
    direct.unexpected = true;
    expect(deserializeCatalogue(JSON.stringify(payload)).ok).toBe(false);
    delete direct.unexpected;
    delete direct.matcherVersion;
    expect(deserializeCatalogue(JSON.stringify(payload)).ok).toBe(false);
  });
});
