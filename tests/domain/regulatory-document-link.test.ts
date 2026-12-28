import { describe, expect, it } from 'vitest';
import {
  createRegulatoryDocumentLinkContext,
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
import {
  document as buildDocument,
  dosageForm,
  emptyCatalogue,
  product,
} from './builders';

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
    formDisplay: string;
    route: string;
  }> = {},
) {
  const values = {
    cim: 'W00000001',
    authorizationNumber: '12345/2026/01',
    commercialName: 'Fictivol',
    strength: '500 mg',
    form: 'fictional tablet',
    formDisplay: 'fictional tablet',
    route: 'oral',
    ...identity,
  };
  const form = {
    ...dosageForm(`DF-${sourceProductId}`, values.formDisplay),
    originalSourceText: values.form,
  };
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
  regulatoryDocument: RegulatoryDocument,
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
    documentId: presentField(regulatoryDocument.id),
    documentSourceId: presentField(regulatoryDocument.sourceId),
    documentSourceRecordKey: presentField(regulatoryDocument.sourceRecordKey),
    documentSourceVersion: presentField(regulatoryDocument.sourceVersion),
    subdocumentReference: { status: 'missing' },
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
  directOverrides: Partial<RegulatoryDocumentDirectLink> = {},
  overrides: Partial<RegulatoryDocument> = {},
): RegulatoryDocument {
  const base = {
    ...buildDocument(`RD-${row.sourceProductId}`, row.id),
    type: 'RCP' as const,
    url: RCP_URL,
    language: presentField('ro'),
    documentVersion: presentField(DOCUMENT_VERSION),
  };
  return {
    ...base,
    directLink: directLinkEvidence(base, directOverrides),
    ...overrides,
  };
}

function contextFor(
  products: readonly MedicationProduct[],
  forms: readonly ReturnType<typeof dosageForm>[],
  documents: readonly RegulatoryDocument[],
) {
  return createRegulatoryDocumentLinkContext({
    products,
    dosageForms: forms,
    regulatoryDocuments: documents,
  });
}

function resolve(
  row: MedicationProduct,
  form: ReturnType<typeof dosageForm>,
  regulatoryDocument: RegulatoryDocument,
  overrides: Partial<Parameters<typeof resolveRegulatoryDocumentLink>[0]> = {},
) {
  return resolveRegulatoryDocumentLink({
    product: row,
    regulatoryDocument,
    context: contextFor([row], [form], [regulatoryDocument]),
    now: NOW,
    ...overrides,
  });
}

function verifiedFields(url = RCP_URL, approvalScope = APPROVAL_SCOPE) {
  return {
    status: 'verified-authorized' as const,
    resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    url,
    approvalReference: APPROVAL_REFERENCE,
    approvalScope,
    approvalExpiresAt: '2027-01-01T00:00:00.000Z',
    freshnessExpiresAt: '2026-12-01T00:00:00.000Z',
  };
}

function declaredOwner(
  row: MedicationProduct,
  documents: readonly RegulatoryDocument[],
): MedicationProduct {
  return {
    ...row,
    regulatoryDocumentIds: documents.map(
      (regulatoryDocument) => regulatoryDocument.id,
    ),
  };
}

function secondLinkedDocument(row: MedicationProduct): RegulatoryDocument {
  const base = {
    ...linkedDocument(row),
    id: buildDocument('RD-LINK-SECOND', row.id).id,
    sourceRecordKey: 'RD-LINK-SECOND',
  };
  return { ...base, directLink: directLinkEvidence(base) };
}

describe('regulatory document direct-link resolver', () => {
  it('verifies an exact synthetic RCP product authorization link', () => {
    const { row, form } = exactProductFixture();
    const regulatoryDocument = linkedDocument(row);
    expect(resolve(row, form, regulatoryDocument)).toEqual(verifiedFields());
  });

  it('rejects a document owned by a different product ID', () => {
    const owner = exactProductFixture('SP-OWNER-01');
    const other = exactProductFixture('SP-OWNER-02', {
      cim: 'W00000002',
      authorizationNumber: '12345/2026/02',
    });
    const regulatoryDocument = linkedDocument(owner.row);
    const context = contextFor(
      [owner.row, other.row],
      [owner.form, other.form],
      [regulatoryDocument],
    );
    expect(
      resolveRegulatoryDocumentLink({
        product: other.row,
        regulatoryDocument,
        context,
        now: NOW,
      }),
    ).toMatchObject({ status: 'unavailable', reason: 'document-mismatch' });
  });

  it('uses the original dosage form resolved by exact ID, never a display label', () => {
    const { row, form } = exactProductFixture('SP-FORM-ORIGINAL', {
      form: 'COMPR. FICT. ORIGINAL',
      formDisplay: 'Comprimat fictiv elegant',
    });
    const positive = linkedDocument(row, {
      dosageForm: presentField('COMPR. FICT. ORIGINAL'),
    });
    expect(resolve(row, form, positive)).toEqual(verifiedFields());
    const displayLabelEvidence = linkedDocument(row, {
      dosageForm: presentField('Comprimat fictiv elegant'),
    });
    expect(resolve(row, form, displayLabelEvidence)).toMatchObject({
      status: 'unavailable',
      reason: 'product-identity-mismatch',
    });
  });

  it('keeps a document without direct-link evidence missing rather than guessing', () => {
    const { row, form } = exactProductFixture();
    const legacy = { ...linkedDocument(row) };
    delete legacy.directLink;
    expect(resolve(row, form, legacy)).toEqual({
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
      'generic Nomenclator destination',
      { url: presentField('https://nomenclator.anm.ro/medicamente') },
      'unsafe-url',
      'https://nomenclator.anm.ro/medicamente',
    ],
    [
      'unnormalized dot path',
      { url: presentField('https://www.anm.ro/_/_RCP/a/..') },
      'unsafe-url',
      'https://www.anm.ro/_/_RCP/a/..',
    ],
    [
      'encoded dot traversal',
      { url: presentField('https://www.anm.ro/_/_RCP/%2E%2E/x.pdf') },
      'unsafe-url',
      'https://www.anm.ro/_/_RCP/%2E%2E/x.pdf',
    ],
    [
      'backslash path',
      { url: presentField('https://www.anm.ro/_/_RCP/a\\b.pdf') },
      'unsafe-url',
      'https://www.anm.ro/_/_RCP/a\\b.pdf',
    ],
    [
      'encoded NUL',
      { url: presentField('https://www.anm.ro/_/_RCP/a%00.pdf') },
      'unsafe-url',
      'https://www.anm.ro/_/_RCP/a%00.pdf',
    ],
    [
      'arbitrary official-host path',
      { url: presentField('https://www.anm.ro/medicamente/FICT.pdf') },
      'unsafe-url',
      'https://www.anm.ro/medicamente/FICT.pdf',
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
      'wrong document id evidence',
      { documentId: presentField('rd\u001fsource.synthetic\u001fOTHER') },
      'document-mismatch',
    ],
    [
      'wrong document source id evidence',
      { documentSourceId: presentField('ds\u001fintermed\u001fother.source') },
      'document-mismatch',
    ],
    [
      'wrong document source record evidence',
      { documentSourceRecordKey: presentField('OTHER-RECORD') },
      'document-mismatch',
    ],
    [
      'changed document source version',
      { documentSourceVersion: presentField('synthetic-2') },
      'document-mismatch',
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
      'blank full authorization evidence',
      { authorizationNumber: presentField('   ') },
      'missing-evidence',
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
      'canonically equivalent commercial name',
      { commercialName: presentField('Fictiva\u0306') },
      'product-identity-mismatch',
    ],
    [
      'missing approval',
      { approvalReference: { status: 'missing' as const } },
      'approval-missing',
    ],
    [
      'blank approval reference',
      { approvalReference: presentField(' \t ') },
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
  ] as [
    string,
    Partial<RegulatoryDocumentDirectLink>,
    string,
    (string | undefined)?,
  ][])('fails closed for %s', (_name, directOverride, reason, documentUrl) => {
    const { row, form } = exactProductFixture();
    const overrides =
      typeof documentUrl === 'string' ? { url: documentUrl } : {};
    const regulatoryDocument = linkedDocument(row, directOverride, overrides);
    expect(resolve(row, form, regulatoryDocument)).toEqual({
      status: 'unavailable',
      reason,
      resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    });
  });

  it('rejects a combined EMA product-information family without exact subdocument scope', () => {
    const emaUrl =
      'https://www.ema.europa.eu/en/documents/product-information/fictional-product-information_ro.pdf';
    const { row, form } = exactProductFixture();
    const singleScope = linkedDocument(
      row,
      { url: presentField(emaUrl) },
      { url: emaUrl },
    );
    expect(resolve(row, form, singleScope)).toMatchObject({
      status: 'unavailable',
      reason: 'unsafe-url',
    });

    const multiWithoutSection = linkedDocument(
      row,
      {
        url: presentField(emaUrl),
        documentType: presentField('SmPC'),
        productScope: 'explicit-multi-product-subdocument',
        approvalScope: presentField(
          'explicit-multi-product-subdocument-direct-link',
        ),
      },
      { url: emaUrl, type: 'SmPC' },
    );
    expect(resolve(row, form, multiWithoutSection)).toMatchObject({
      status: 'unavailable',
      reason: 'missing-evidence',
    });

    const exactSubdocument = linkedDocument(
      row,
      {
        url: presentField(emaUrl),
        documentType: presentField('SmPC'),
        productScope: 'explicit-multi-product-subdocument',
        subdocumentReference: presentField(
          'synthetic exact 500 mg fictional tablet presentation section',
        ),
        approvalScope: presentField(
          'explicit-multi-product-subdocument-direct-link',
        ),
      },
      { url: emaUrl, type: 'SmPC' },
    );
    expect(resolve(row, form, exactSubdocument)).toEqual(
      verifiedFields(emaUrl, 'explicit-multi-product-subdocument-direct-link'),
    );
  });

  it('rejects a document owned by another product even when identity evidence matches the caller', () => {
    const first = exactProductFixture('SP-OWNER-001');
    const second = exactProductFixture('SP-OWNER-002', {
      cim: 'W00000002',
      authorizationNumber: '12345/2026/02',
    });
    const foreign = linkedDocument(first.row);
    const context = contextFor(
      [first.row, second.row],
      [first.form, second.form],
      [foreign],
    );
    expect(
      resolveRegulatoryDocumentLink({
        product: second.row,
        regulatoryDocument: foreign,
        context,
        now: NOW,
      }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'document-mismatch',
    });
  });

  it('ignores stale caller objects and resolves against the exact sealed catalogue records', () => {
    const { row, form } = exactProductFixture();
    const regulatoryDocument = linkedDocument(row);
    const context = contextFor([row], [form], [regulatoryDocument]);
    const staleProduct = { ...row, commercialName: 'Stale wrong name' };
    expect(
      resolveRegulatoryDocumentLink({
        product: staleProduct,
        regulatoryDocument,
        context,
        now: NOW,
      }),
    ).toEqual(verifiedFields());
  });

  it('fails closed when the caller clock is not a canonical UTC instant', () => {
    const { row, form } = exactProductFixture();
    const regulatoryDocument = linkedDocument(row);
    expect(
      resolve(row, form, regulatoryDocument, { now: 'not-a-date' }),
    ).toEqual({
      status: 'unavailable',
      reason: 'invalid-clock',
      resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    });
  });

  it('fails closed when exact product identity is unavailable', () => {
    const { row, form } = exactProductFixture();
    const incomplete = { ...row, strengthText: { status: 'missing' as const } };
    const regulatoryDocument = linkedDocument(row);
    const context = contextFor([incomplete], [form], [regulatoryDocument]);
    expect(
      resolveRegulatoryDocumentLink({
        product: incomplete,
        regulatoryDocument,
        context,
        now: NOW,
      }),
    ).toEqual({
      status: 'unavailable',
      reason: 'missing-product-identity',
      resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    });
  });

  it('fails closed when exact CIM and authorization identity are duplicated across products', () => {
    const first = exactProductFixture('SP-DUP-001');
    const second = exactProductFixture('SP-DUP-002');
    const regulatoryDocument = linkedDocument(first.row);
    const context = contextFor(
      [first.row, second.row],
      [first.form, second.form],
      [regulatoryDocument],
    );
    expect(
      resolveRegulatoryDocumentLink({
        product: first.row,
        regulatoryDocument,
        context,
        now: NOW,
      }),
    ).toEqual({
      status: 'unavailable',
      reason: 'duplicate-product-identity',
      resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
    });
  });

  it('enforces approval and freshness deadlines at exact current-clock boundaries', () => {
    const { row, form } = exactProductFixture();
    const approvalFirst = linkedDocument(row, {
      approvedAt: presentField('2026-01-01T00:00:00.000Z'),
      approvalExpiresAt: presentField('2026-06-01T00:00:10.000Z'),
      verifiedAt: presentField('2026-05-01T00:00:00.000Z'),
      freshnessExpiresAt: presentField('2026-06-01T00:00:30.000Z'),
    });
    expect(
      resolve(row, form, approvalFirst, { now: '2026-06-01T00:00:09.999Z' }),
    ).toMatchObject({ status: 'verified-authorized' });
    expect(
      resolve(row, form, approvalFirst, { now: '2026-06-01T00:00:10.000Z' }),
    ).toMatchObject({ status: 'unavailable', reason: 'approval-expired' });
    expect(
      resolve(row, form, approvalFirst, { now: '2026-06-01T00:00:11.000Z' }),
    ).toMatchObject({ status: 'unavailable', reason: 'approval-expired' });

    const freshnessFirst = linkedDocument(row, {
      approvedAt: presentField('2026-01-01T00:00:00.000Z'),
      approvalExpiresAt: presentField('2026-06-01T00:00:30.000Z'),
      verifiedAt: presentField('2026-05-01T00:00:00.000Z'),
      freshnessExpiresAt: presentField('2026-06-01T00:00:10.000Z'),
    });
    expect(
      resolve(row, form, freshnessFirst, { now: '2026-06-01T00:00:09.999Z' }),
    ).toMatchObject({ status: 'verified-authorized' });
    expect(
      resolve(row, form, freshnessFirst, { now: '2026-06-01T00:00:10.000Z' }),
    ).toMatchObject({ status: 'unavailable', reason: 'verification-stale' });
  });

  it('does not allow a direct link before approval or after approval expiry', () => {
    const { row, form } = exactProductFixture();
    const regulatoryDocument = linkedDocument(row);
    expect(
      resolve(row, form, regulatoryDocument, {
        now: '2025-12-31T23:59:59.999Z',
      }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'approval-not-active',
    });
    expect(
      resolve(row, form, regulatoryDocument, {
        now: '2027-01-01T00:00:00.000Z',
      }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'approval-expired',
    });
  });

  it('marks two verified same-type candidates ambiguous instead of choosing one', () => {
    const { row, form } = exactProductFixture();
    const first = linkedDocument(row);
    const second = secondLinkedDocument(row);
    const owner = declaredOwner(row, [first, second]);
    const context = contextFor([owner], [form], [first, second]);
    const resolutions = resolveRegulatoryDocumentLinks(
      owner,
      [first, second],
      context,
      NOW,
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

  it('derives same-type ambiguity from sealed declared candidates rather than a caller subset', () => {
    const { row, form } = exactProductFixture();
    const first = linkedDocument(row);
    const second = secondLinkedDocument(row);
    const owner = declaredOwner(row, [first, second]);
    const context = contextFor([owner], [form], [first, second]);
    const resolutions = resolveRegulatoryDocumentLinks(
      owner,
      [first],
      context,
      NOW,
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

  it.each([
    ['original order', false],
    ['reversed order', true],
  ] as const)(
    'uses sealed document types rather than stale caller types in %s',
    (_label, reverse) => {
      const { row, form } = exactProductFixture();
      const first = linkedDocument(row);
      const second = secondLinkedDocument(row);
      const owner = declaredOwner(row, [first, second]);
      const context = contextFor([owner], [form], [first, second]);
      const staleFirst = { ...first, type: 'PIL' as const };
      const input = reverse ? [second, staleFirst] : [staleFirst, second];
      const resolutions = resolveRegulatoryDocumentLinks(
        owner,
        input,
        context,
        NOW,
      );
      for (const regulatoryDocument of [first, second]) {
        expect(resolutions.get(regulatoryDocument.id)).toEqual({
          status: 'unavailable',
          reason: 'ambiguous-document',
          resolverVersion: PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
        });
      }
    },
  );

  it('keeps positive declared distinct document types available', () => {
    const { row, form } = exactProductFixture();
    const rcp = linkedDocument(row);
    const pilBase = {
      ...secondLinkedDocument(row),
      type: 'PIL' as const,
      url: 'https://www.anm.ro/_/_PRO/FICT-PRODUCT.pdf',
    };
    const pil = {
      ...pilBase,
      directLink: directLinkEvidence(pilBase, {
        documentType: presentField('PIL'),
        url: presentField('https://www.anm.ro/_/_PRO/FICT-PRODUCT.pdf'),
      }),
    };
    const owner = declaredOwner(row, [rcp, pil]);
    const context = contextFor([owner], [form], [rcp, pil]);
    const resolutions = resolveRegulatoryDocumentLinks(
      owner,
      [pil],
      context,
      NOW,
    );
    expect(resolutions.get(rcp.id)).toMatchObject({
      status: 'verified-authorized',
    });
    expect(resolutions.get(pil.id)).toMatchObject({
      status: 'verified-authorized',
    });
  });

  it('uses the sealed same-ID replacement document and destination rather than a stale caller copy', () => {
    const { row, form } = exactProductFixture();
    const stale = linkedDocument(row);
    const currentBase = {
      ...stale,
      url: 'https://www.anm.ro/_/_RCP/FICT-CURRENT.pdf',
      documentVersion: presentField('synthetic-rcp-v2'),
    };
    const current = {
      ...currentBase,
      directLink: directLinkEvidence(currentBase, {
        url: presentField('https://www.anm.ro/_/_RCP/FICT-CURRENT.pdf'),
        documentVersion: presentField('synthetic-rcp-v2'),
      }),
    };
    const owner = declaredOwner(row, [current]);
    const context = contextFor([owner], [form], [current]);
    const resolutions = resolveRegulatoryDocumentLinks(
      owner,
      [stale],
      context,
      NOW,
    );
    expect(resolutions.get(current.id)).toEqual(
      verifiedFields('https://www.anm.ro/_/_RCP/FICT-CURRENT.pdf'),
    );
  });

  it('deduplicates repeated byte-exact declared IDs while canonically distinct IDs remain separate', () => {
    const { row, form } = exactProductFixture();
    const makeUnicodeDocument = (
      id: RegulatoryDocument['id'],
      recordKey: string,
      url: string,
      version: string,
    ) => {
      const base = {
        ...linkedDocument(row),
        id,
        sourceRecordKey: recordKey,
        url,
        documentVersion: presentField(version),
      };
      return {
        ...base,
        directLink: directLinkEvidence(base, {
          url: presentField(url),
          documentVersion: presentField(version),
        }),
      };
    };
    const composedRecordKey = 'RD-Fictivă';
    const decomposedRecordKey = 'RD-Fictiva\u0306';
    const composed = makeUnicodeDocument(
      buildDocument(composedRecordKey, row.id).id,
      composedRecordKey,
      'https://www.anm.ro/_/_RCP/FICT-COMPOSED.pdf',
      'unicode-composed-v1',
    );
    const decomposed = makeUnicodeDocument(
      buildDocument(decomposedRecordKey, row.id).id,
      decomposedRecordKey,
      'https://www.anm.ro/_/_RCP/FICT-DECOMPOSED.pdf',
      'unicode-decomposed-v1',
    );

    const repeatedOwner = {
      ...row,
      regulatoryDocumentIds: [composed.id, composed.id],
    };
    const repeatedContext = contextFor([repeatedOwner], [form], [composed]);
    const repeated = resolveRegulatoryDocumentLinks(
      repeatedOwner,
      [],
      repeatedContext,
      NOW,
    );
    expect([...repeated.keys()]).toEqual([composed.id]);
    expect(repeated.get(composed.id)).toMatchObject({
      status: 'verified-authorized',
    });

    for (const reverse of [false, true]) {
      const ordered = reverse ? [decomposed, composed] : [composed, decomposed];
      const owner = {
        ...row,
        regulatoryDocumentIds: ordered.map(
          (regulatoryDocument) => regulatoryDocument.id,
        ),
      };
      const context = contextFor([owner], [form], ordered);
      const resolutions = resolveRegulatoryDocumentLinks(
        owner,
        [],
        context,
        NOW,
      );
      expect([...resolutions.keys()]).toEqual(
        ordered.map((regulatoryDocument) => regulatoryDocument.id),
      );
      for (const regulatoryDocument of ordered) {
        expect(resolutions.get(regulatoryDocument.id)).toMatchObject({
          status: 'unavailable',
          reason: 'ambiguous-document',
        });
      }
    }
  });

  function sharedFixture(scope: 'correct' | 'single' | 'mixed') {
    const form = dosageForm('DF-SHARED', 'fictional tablet');
    const products: MedicationProduct[] = [];
    const documents: RegulatoryDocument[] = [];
    for (const suffix of ['01', '02', '03', '04', '05', '06']) {
      const fixture = exactProductFixture(`SP-SHARED-${suffix}`, {
        cim: `W434510${suffix}`,
        authorizationNumber: `7321/2015/${suffix}`,
      });
      const productScope =
        scope === 'single' || (scope === 'mixed' && suffix === '02')
          ? 'single-product'
          : 'explicit-shared-authorizations';
      const approvalScope =
        productScope === 'single-product'
          ? 'exact-product-direct-link'
          : 'explicit-shared-authorization-direct-link';
      const regulatoryDocument = linkedDocument(fixture.row, {
        productScope,
        approvalScope: presentField(approvalScope),
        cim: presentField(`W434510${suffix}`),
        authorizationNumber: presentField(`7321/2015/${suffix}`),
      });
      documents.push(regulatoryDocument);
      products.push({
        ...fixture.row,
        regulatoryDocumentIds: [regulatoryDocument.id],
      });
    }
    return {
      products,
      forms: [
        form,
        ...products.map((row) => ({
          ...form,
          id:
            row.dosageFormId.status === 'present'
              ? row.dosageFormId.value
              : form.id,
        })),
      ],
      documents,
    };
  }

  it('retains six exact shared-authorization links only with explicit evidence for every participant', () => {
    const fixture = sharedFixture('correct');
    const context = contextFor(
      fixture.products,
      fixture.forms,
      fixture.documents,
    );
    for (const [index, row] of fixture.products.entries()) {
      expect(
        resolveRegulatoryDocumentLink({
          product: row,
          regulatoryDocument: fixture.documents[index]!,
          context,
          now: NOW,
        }),
      ).toEqual(
        verifiedFields(RCP_URL, 'explicit-shared-authorization-direct-link'),
      );
    }
  });

  it.each(['single', 'mixed'] as const)(
    'rejects a shared destination with %s product scope evidence',
    (scope) => {
      const fixture = sharedFixture(scope);
      const context = contextFor(
        fixture.products,
        fixture.forms,
        fixture.documents,
      );
      for (const [index, row] of fixture.products.entries()) {
        expect(
          resolveRegulatoryDocumentLink({
            product: row,
            regulatoryDocument: fixture.documents[index]!,
            context,
            now: NOW,
          }),
        ).toMatchObject({
          status: 'unavailable',
          reason: 'approval-scope-mismatch',
        });
      }
    },
  );

  it('does not trust a shared destination when one participant is missing full authorization evidence', () => {
    const fixture = sharedFixture('correct');
    const incomplete = {
      ...fixture.documents[0]!,
      directLink: {
        ...fixture.documents[0]!.directLink!,
        authorizationNumber: { status: 'missing' as const },
      },
    };
    const documents = [incomplete, ...fixture.documents.slice(1)];
    const context = contextFor(fixture.products, fixture.forms, documents);
    expect(
      resolveRegulatoryDocumentLink({
        product: fixture.products[0]!,
        regulatoryDocument: incomplete,
        context,
        now: NOW,
      }),
    ).toMatchObject({ status: 'unavailable', reason: 'missing-evidence' });
    expect(
      resolveRegulatoryDocumentLink({
        product: fixture.products[1]!,
        regulatoryDocument: fixture.documents[1]!,
        context,
        now: NOW,
      }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'approval-scope-mismatch',
    });
  });

  it.each(['cim', 'authorizationNumber'] as const)(
    'rejects every shared participant when one owner is missing actual %s',
    (field) => {
      const fixture = sharedFixture('correct');
      const damagedOwner = {
        ...fixture.products[0]!,
        [field]: { status: 'missing' as const },
      } as MedicationProduct;
      const products = [damagedOwner, ...fixture.products.slice(1)];
      const context = contextFor(products, fixture.forms, fixture.documents);
      expect(
        resolveRegulatoryDocumentLink({
          product: damagedOwner,
          regulatoryDocument: fixture.documents[0]!,
          context,
          now: NOW,
        }),
      ).toMatchObject({
        status: 'unavailable',
        reason: 'missing-product-identity',
      });
      expect(
        resolveRegulatoryDocumentLink({
          product: fixture.products[1]!,
          regulatoryDocument: fixture.documents[1]!,
          context,
          now: NOW,
        }),
      ).toMatchObject({
        status: 'unavailable',
        reason: 'approval-scope-mismatch',
      });
    },
  );

  it('does not skip an unknown participant when all declarations are single-product', () => {
    const fixture = sharedFixture('correct');
    const singleDocuments = fixture.documents.map((regulatoryDocument) => ({
      ...regulatoryDocument,
      directLink: {
        ...regulatoryDocument.directLink!,
        productScope: 'single-product' as const,
        approvalScope: presentField('exact-product-direct-link'),
      },
    }));
    const damagedOwner = {
      ...fixture.products[1]!,
      authorizationNumber: { status: 'missing' as const },
    } as MedicationProduct;
    const products = [
      fixture.products[0]!,
      damagedOwner,
      ...fixture.products.slice(2),
    ];
    const context = contextFor(products, fixture.forms, singleDocuments);
    expect(
      resolveRegulatoryDocumentLink({
        product: damagedOwner,
        regulatoryDocument: singleDocuments[1]!,
        context,
        now: NOW,
      }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'missing-product-identity',
    });
    expect(
      resolveRegulatoryDocumentLink({
        product: fixture.products[0]!,
        regulatoryDocument: singleDocuments[0]!,
        context,
        now: NOW,
      }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'approval-scope-mismatch',
    });
  });

  it('rejects every shared participant when one approval scope is wrong', () => {
    const fixture = sharedFixture('correct');
    const wrongApproval = {
      ...fixture.documents[0]!,
      directLink: {
        ...fixture.documents[0]!.directLink!,
        approvalScope: presentField('exact-product-direct-link'),
      },
    };
    const documents = [wrongApproval, ...fixture.documents.slice(1)];
    const context = contextFor(fixture.products, fixture.forms, documents);
    for (const [index, row] of fixture.products.entries()) {
      expect(
        resolveRegulatoryDocumentLink({
          product: row,
          regulatoryDocument: documents[index]!,
          context,
          now: NOW,
        }),
      ).toMatchObject({
        status: 'unavailable',
        reason: 'approval-scope-mismatch',
      });
    }
  });

  it('rejects every shared participant when one approval reference is missing', () => {
    const fixture = sharedFixture('correct');
    const missingApproval = {
      ...fixture.documents[0]!,
      directLink: {
        ...fixture.documents[0]!.directLink!,
        approvalReference: { status: 'missing' as const },
      },
    };
    const documents = [missingApproval, ...fixture.documents.slice(1)];
    const context = contextFor(fixture.products, fixture.forms, documents);
    expect(
      resolveRegulatoryDocumentLink({
        product: fixture.products[0]!,
        regulatoryDocument: missingApproval,
        context,
        now: NOW,
      }),
    ).toMatchObject({ status: 'unavailable', reason: 'approval-missing' });
    expect(
      resolveRegulatoryDocumentLink({
        product: fixture.products[1]!,
        regulatoryDocument: fixture.documents[1]!,
        context,
        now: NOW,
      }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'approval-scope-mismatch',
    });
  });

  it.each([
    [
      'approval is expired',
      { approvalExpiresAt: presentField('2026-05-01T00:00:00.000Z') },
      'approval-expired',
    ],
    [
      'verification is stale',
      { freshnessExpiresAt: presentField('2026-05-15T00:00:00.000Z') },
      'verification-stale',
    ],
  ] as const)(
    'rejects every shared participant when one participant %s at use time',
    (_label, directOverride, firstReason) => {
      const fixture = sharedFixture('correct');
      const staleParticipant = {
        ...fixture.documents[0]!,
        directLink: {
          ...fixture.documents[0]!.directLink!,
          ...directOverride,
        },
      };
      const documents = [staleParticipant, ...fixture.documents.slice(1)];
      const context = contextFor(fixture.products, fixture.forms, documents);
      expect(
        resolveRegulatoryDocumentLink({
          product: fixture.products[0]!,
          regulatoryDocument: staleParticipant,
          context,
          now: NOW,
        }),
      ).toMatchObject({ status: 'unavailable', reason: firstReason });
      expect(
        resolveRegulatoryDocumentLink({
          product: fixture.products[1]!,
          regulatoryDocument: fixture.documents[1]!,
          context,
          now: NOW,
        }),
      ).toMatchObject({
        status: 'unavailable',
        reason: 'approval-scope-mismatch',
      });
    },
  );

  it.each([
    ['approval', 'approvalExpiresAt'],
    ['freshness', 'freshnessExpiresAt'],
  ] as const)(
    'returns the earliest shared participant %s deadline while preserving selected provenance',
    (_label, field) => {
      const fixture = sharedFixture('correct');
      const peerExpiry = '2026-06-01T00:00:10.000Z';
      const selectedExpiry = '2026-06-01T00:00:30.000Z';
      const documents = fixture.documents.map((regulatoryDocument, index) => ({
        ...regulatoryDocument,
        directLink: {
          ...regulatoryDocument.directLink!,
          [field]: presentField(
            index === 0
              ? peerExpiry
              : index === 1
                ? selectedExpiry
                : '2027-01-01T00:00:00.000Z',
          ),
        },
      }));
      const context = contextFor(fixture.products, fixture.forms, documents);
      const resolveSelected = (now: string) =>
        resolveRegulatoryDocumentLink({
          product: fixture.products[1]!,
          regulatoryDocument: documents[1]!,
          context,
          now,
        });

      const before = resolveSelected('2026-06-01T00:00:09.000Z');
      expect(before).toMatchObject({
        status: 'verified-authorized',
        approvalReference: APPROVAL_REFERENCE,
        approvalScope: 'explicit-shared-authorization-direct-link',
        [field]: peerExpiry,
      });
      for (const now of [
        '2026-06-01T00:00:10.000Z',
        '2026-06-01T00:00:11.000Z',
      ]) {
        const resolution = resolveSelected(now);
        expect(resolution).toMatchObject({ status: 'unavailable' });
        expect(resolution).not.toHaveProperty('url');
      }
    },
  );

  it('indexes the canonical URL destination even when document metadata differs', () => {
    const first = exactProductFixture('SP-URL-SHARE-01', {
      cim: 'W43452001',
      authorizationNumber: '7322/2015/01',
    });
    const second = exactProductFixture('SP-URL-SHARE-02', {
      cim: 'W43452002',
      authorizationNumber: '7322/2015/02',
    });
    const firstDocument = linkedDocument(
      first.row,
      {
        documentVersion: presentField('synthetic-shared-v1'),
        cim: presentField('W43452001'),
        authorizationNumber: presentField('7322/2015/01'),
      },
      { documentVersion: presentField('synthetic-shared-v1') },
    );
    const secondDocument = linkedDocument(
      second.row,
      {
        documentVersion: presentField('synthetic-shared-v2'),
        cim: presentField('W43452002'),
        authorizationNumber: presentField('7322/2015/02'),
      },
      { documentVersion: presentField('synthetic-shared-v2') },
    );
    const context = contextFor(
      [first.row, second.row],
      [first.form, second.form],
      [firstDocument, secondDocument],
    );
    for (const [row, regulatoryDocument] of [
      [first.row, firstDocument],
      [second.row, secondDocument],
    ] as const) {
      expect(
        resolveRegulatoryDocumentLink({
          product: row,
          regulatoryDocument,
          context,
          now: NOW,
        }),
      ).toMatchObject({
        status: 'unavailable',
        reason: 'approval-scope-mismatch',
      });
    }
  });

  it('does not let another same-presentation product inherit copied shared evidence', () => {
    const fixture = sharedFixture('correct');
    const other = exactProductFixture('SP-SHARED-07', {
      cim: 'W43451007',
      authorizationNumber: '7321/2015/07',
    });
    const copied = linkedDocument(other.row, {
      productScope: 'explicit-shared-authorizations',
      approvalScope: presentField('explicit-shared-authorization-direct-link'),
      cim: presentField('W43451001'),
      authorizationNumber: presentField('7321/2015/01'),
    });
    const products = [...fixture.products, other.row];
    const forms = [...fixture.forms, other.form];
    const documents = [...fixture.documents, copied];
    const context = contextFor(products, forms, documents);
    expect(
      resolveRegulatoryDocumentLink({
        product: other.row,
        regulatoryDocument: copied,
        context,
        now: NOW,
      }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'product-identity-mismatch',
    });
    expect(
      resolveRegulatoryDocumentLink({
        product: fixture.products[0]!,
        regulatoryDocument: fixture.documents[0]!,
        context,
        now: NOW,
      }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'approval-scope-mismatch',
    });
  });

  it('keeps canonically distinct document IDs and versions byte-exact in both orders', () => {
    const composedName = 'Fictivol\u0103';
    const decomposedName = 'Fictivol\u0061\u0306';
    const first = exactProductFixture('SP-UNICODE-COMPOSED', {
      commercialName: composedName,
    });
    const second = exactProductFixture('SP-UNICODE-DECOMPOSED', {
      commercialName: decomposedName,
      cim: 'W00000002',
      authorizationNumber: '12345/2026/02',
    });
    const composedDocument = linkedDocument(
      first.row,
      {
        commercialName: presentField(composedName),
        documentVersion: presentField('versiune\u0103'),
        url: presentField('https://www.anm.ro/_/_RCP/FICT-COMPOSED.pdf'),
      },
      {
        documentVersion: presentField('versiune\u0103'),
        url: 'https://www.anm.ro/_/_RCP/FICT-COMPOSED.pdf',
      },
    );
    const decomposedDocument = linkedDocument(
      second.row,
      {
        commercialName: presentField(decomposedName),
        documentVersion: presentField('versiunea\u0306'),
        cim: presentField('W00000002'),
        authorizationNumber: presentField('12345/2026/02'),
        url: presentField('https://www.anm.ro/_/_RCP/FICT-DECOMPOSED.pdf'),
      },
      {
        documentVersion: presentField('versiunea\u0306'),
        url: 'https://www.anm.ro/_/_RCP/FICT-DECOMPOSED.pdf',
      },
    );
    const context = contextFor(
      [first.row, second.row],
      [first.form, second.form],
      [composedDocument, decomposedDocument],
    );
    for (const [row, regulatoryDocument] of [
      [first.row, composedDocument],
      [second.row, decomposedDocument],
    ] as const) {
      expect(
        resolveRegulatoryDocumentLink({
          product: row,
          regulatoryDocument,
          context,
          now: NOW,
        }),
      ).toMatchObject({ status: 'verified-authorized' });
    }
    const mismatchedDocument = {
      ...composedDocument,
      directLink: {
        ...composedDocument.directLink!,
        commercialName: presentField(decomposedName),
      },
    };
    const mismatchedContext = contextFor(
      [first.row, second.row],
      [first.form, second.form],
      [mismatchedDocument, decomposedDocument],
    );
    expect(
      resolveRegulatoryDocumentLink({
        product: first.row,
        regulatoryDocument: mismatchedDocument,
        context: mismatchedContext,
        now: NOW,
      }),
    ).toMatchObject({
      status: 'unavailable',
      reason: 'product-identity-mismatch',
    });
  });
});

describe('regulatory document direct-link serialization', () => {
  it('round-trips optional evidence and accepts legacy documents without it', () => {
    const { row } = exactProductFixture();
    const withEvidence = linkedDocument(row);
    const legacy = buildDocument('RD-LEGACY', row.id);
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

  it('rejects unknown, incomplete, and blank direct-link evidence keys', () => {
    const { row } = exactProductFixture();
    const linkedDocumentValue = linkedDocument(row);
    const linked = {
      ...row,
      regulatoryDocumentIds: [linkedDocumentValue.id],
    };
    const snapshot = sealCatalogue(
      emptyCatalogue({
        products: [linked],
        regulatoryDocuments: [linkedDocumentValue],
      }),
    );
    const payload = JSON.parse(serializeCatalogue(snapshot)) as {
      regulatoryDocuments: Record<string, unknown>[];
    };
    const regulatoryDocument = payload.regulatoryDocuments[0]!;
    const direct = regulatoryDocument.directLink as Record<string, unknown>;
    direct.unexpected = true;
    expect(deserializeCatalogue(JSON.stringify(payload)).ok).toBe(false);
    delete direct.unexpected;
    delete direct.matcherVersion;
    expect(deserializeCatalogue(JSON.stringify(payload)).ok).toBe(false);

    const blankPayload = JSON.parse(serializeCatalogue(snapshot)) as {
      regulatoryDocuments: Record<string, unknown>[];
    };
    const blankDirect = blankPayload.regulatoryDocuments[0]!
      .directLink as Record<string, unknown>;
    blankDirect.approvalReference = { status: 'present', value: '   ' };
    expect(deserializeCatalogue(JSON.stringify(blankPayload)).ok).toBe(false);
  });
});
