import { describe, expect, it } from 'vitest';
import {
  buildEvidenceRegistry,
  extractSection45,
  lookupPair,
  renderCandidateReviewExport,
  summarizeRegistry,
  validateReviewedVersion,
  type RcpEvidenceDocumentInput,
  type RcpEvidenceInput,
} from '../../scripts/rcp-evidence-core.ts';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

function sectionPages(body: string) {
  return [
    {
      pageNumber: 1,
      text: `1\n4.5 Interacţiuni cu alte medicamente şi alte forme de interacţiune\n\n${body}\n\n4.6 Fertilitatea, sarcina și alăptarea\n`,
    },
  ];
}

function crosswalk() {
  return {
    version: 'fictional-crosswalk-v1',
    entries: [
      {
        key: 'ingredient:alpha',
        label: 'fictional alpha',
        aliases: ['fictional alpha', 'alfa fictivă'],
        identityStatus: 'exact-authority' as const,
        authoritySystem: 'fictional-authority',
        authorityIdentifier: 'FICT-ING-A',
        kind: 'single-ingredient' as const,
      },
      {
        key: 'ingredient:beta',
        label: 'fictional beta',
        aliases: ['fictional beta'],
        identityStatus: 'exact-authority' as const,
        authoritySystem: 'fictional-authority',
        authorityIdentifier: 'FICT-ING-B',
        kind: 'single-ingredient' as const,
      },
      {
        key: 'ingredient:gamma',
        label: 'fictional gamma',
        aliases: ['fictional gamma'],
        identityStatus: 'candidate-unverified' as const,
        authoritySystem: 'fictional-authority',
        authorityIdentifier: 'FICT-ING-G',
        kind: 'single-ingredient' as const,
      },
      {
        key: 'combination:salt',
        label: 'fictional salt combination',
        aliases: ['fictional salt combination'],
        identityStatus: 'exact-authority' as const,
        authoritySystem: 'fictional-authority',
        authorityIdentifier: 'FICT-COMB-SALT',
        kind: 'combination' as const,
      },
    ],
  };
}

function gates() {
  return {
    rights: {
      privateLocalAssessment: 'approved' as const,
      redistribution: 'unresolved' as const,
      translation: 'unresolved' as const,
      commercialUse: 'unresolved' as const,
      thirdPartyContent: 'unresolved' as const,
    },
    clinicalReview: {
      status: 'not-reviewed' as const,
    },
  };
}

function documentFixture(
  body: string,
  overrides: Partial<RcpEvidenceDocumentInput> = {},
): RcpEvidenceDocumentInput {
  return {
    documentId: 'fictional-document-a',
    regulator: 'ANMDMR',
    jurisdiction: 'RO',
    documentType: 'RCP',
    language: 'ro',
    officialUrl: 'https://example.invalid/fictional-a.pdf',
    retrievalTime: '2026-01-01T00:00:00.000Z',
    documentVersionOrDate: 'fictional-document-v1',
    sha256: SHA_A,
    product: {
      commercialName: 'FICT PRODUCT A',
      mappingStatus: 'exact',
      cim: 'FICT-CIM-A',
      authorizationNumber: 'FICT-APP-A',
      strength: '1 mg',
      dosageForm: 'fictional tablet',
      route: 'fictional oral route',
      mappingEvidenceRefs: ['fictional-workbook-row', 'fictional-index-row'],
    },
    sourceProductIngredientKeys: ['ingredient:alpha'],
    pages: sectionPages(body),
    ...overrides,
  };
}

function inputFixture(
  documents: readonly RcpEvidenceDocumentInput[],
): RcpEvidenceInput {
  return {
    crosswalk: crosswalk(),
    gates: gates(),
    documents,
  };
}

describe('RCP evidence section extraction', () => {
  it('extracts bounded section 4.5 with page locators and references', () => {
    const result = extractSection45(
      sectionPages(
        'Fictional beta este menționat în acest paragraf (vezi pct. 4.4 şi 5.2).',
      ),
    );
    expect(result.status).toBe('extracted');
    if (result.status !== 'extracted') return;
    expect(result.startPage).toBe(1);
    expect(result.endPage).toBe(1);
    expect(result.references.map((item) => item.section)).toEqual([
      '4.4',
      '5.2',
    ]);
    expect(result.text).toContain('Fictional beta');
    expect(result.text).not.toContain('Fertilitatea');
  });

  it('does not include the section 4.6 heading when extraction starts late in a page', () => {
    const prefix = 'fictional page header padding '.repeat(4);
    const result = extractSection45([
      {
        pageNumber: 1,
        text: `${prefix}
4.5 Interacţiuni cu alte medicamente

abc

4.6 Fertilitatea`,
      },
    ]);
    expect(result.status).toBe('extracted');
    if (result.status === 'extracted') {
      expect(result.text).toBe('abc');
    }
  });

  it('reports missing section 4.5 without manufacturing an empty result', () => {
    const result = extractSection45([
      { pageNumber: 1, text: '1\n4.4 Attentionări speciale\n4.6 Fertilitatea' },
    ]);
    expect(result.status).toBe('missing-section');
  });

  it('reports an empty section separately from no-studies and negative evidence', () => {
    const result = extractSection45(sectionPages(''));
    expect(result.status).toBe('empty-section');
  });

  it('reports unreadable input separately when no page text is available', () => {
    expect(extractSection45([]).status).toBe('unreadable-section');
  });
});

describe('RCP evidence registry', () => {
  it('creates positive candidates only as unreviewed review rows with exact excerpts', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea concomitentă a determinat modificarea expunerii la fictional beta; poate fi necesară monitorizarea.',
        ),
      ]),
    );
    expect(registry.activation.status).toBe('blocked');
    expect(registry.candidates).toHaveLength(1);
    const row = registry.candidates[0];
    expect(row?.status).toBe('reported-interaction-candidate');
    expect(row?.exactExcerpt).toContain('fictional beta');
    expect(row?.locator.section).toBe('4.5');
    expect(row?.locator.sectionTerm).toEqual({
      system: 'EMA-QRD',
      termId: '200000029809',
    });
    expect(row?.clinicalUseApproved).toBe(false);
    expect(row?.automaticallySelected).toBe(false);
    expect(row?.draftSynthesis).toContain('nevalidat clinic');
  });

  it('uses unordered pair keys only for retrieval while preserving direction on reversed lookup', () => {
    const directionalBody =
      'Efectul fictional beta asupra fictional alpha\n\nAdministrarea concomitentă a determinat modificarea expunerii.';
    const registry = buildEvidenceRegistry(
      inputFixture([documentFixture(directionalBody)]),
    );
    const forward = lookupPair(registry, 'ingredient:alpha', 'ingredient:beta');
    const reverse = lookupPair(registry, 'ingredient:beta', 'ingredient:alpha');
    expect(reverse.rows.map((row) => row.candidateId)).toEqual(
      forward.rows.map((row) => row.candidateId),
    );
    expect(reverse.rows[0]?.directionality).toBe(
      'interacting-affects-source-product',
    );
    expect(reverse.rows[0]?.sourceProductIngredientKey).toBe(
      'ingredient:alpha',
    );
    expect(reverse.rows[0]?.interactingIngredientKey).toBe('ingredient:beta');
  });

  it('preserves independent conflicting source claims separately and reports pair conflict', () => {
    const positive = documentFixture(
      'Administrarea concomitentă a determinat modificarea expunerii la fictional beta.',
    );
    const negative = documentFixture(
      'Nu s-au observat interacţiuni relevante clinic cu fictional beta în studiul fictiv descris.',
      {
        documentId: 'fictional-document-b',
        officialUrl: 'https://example.invalid/fictional-b.pdf',
        sha256: SHA_B,
      },
    );
    const registry = buildEvidenceRegistry(inputFixture([positive, negative]));
    const pair = lookupPair(registry, 'ingredient:alpha', 'ingredient:beta');
    expect(pair.status).toBe('conflicting');
    expect(pair.rows).toHaveLength(2);
    expect(pair.rows.map((row) => row.status).sort()).toEqual([
      'reported-interaction-candidate',
      'scoped-negative',
    ]);
    expect(new Set(pair.rows.map((row) => row.documentId)).size).toBe(2);
  });

  it('keeps conflicting directional claims as separate rows instead of merging direction', () => {
    const forward = documentFixture(
      'Efectul fictional beta asupra fictional alpha\n\nAdministrarea concomitentă a determinat modificarea expunerii.',
    );
    const reverse = documentFixture(
      'Efectul fictional alpha asupra fictional beta\n\nAdministrarea concomitentă a determinat modificarea expunerii.',
      {
        documentId: 'fictional-document-c',
        officialUrl: 'https://example.invalid/fictional-c.pdf',
        sha256: 'c'.repeat(64),
      },
    );
    const registry = buildEvidenceRegistry(inputFixture([forward, reverse]));
    const pair = lookupPair(registry, 'ingredient:beta', 'ingredient:alpha');
    expect(pair.rows).toHaveLength(2);
    expect(new Set(pair.rows.map((row) => row.directionality))).toEqual(
      new Set([
        'interacting-affects-source-product',
        'source-product-affects-interacting',
      ]),
    );
  });

  it('distinguishes no-studies, scoped-negative, adult-only scope, and unresolved rows', () => {
    const cases = [
      [
        'Nu au fost efectuate studii de interacţiune cu fictional beta.',
        'no-studies',
      ],
      [
        'Nu s-au observat interacţiuni relevante clinic cu fictional beta în studiul fictiv descris.',
        'scoped-negative',
      ],
      [
        'La pacienţii adulţi, administrarea cu fictional beta a fost descrisă în studiul fictiv.',
        'adult-only-scope',
      ],
      [
        'Fictional beta este enumerat în contextul unui mecanism neprecizat.',
        'unresolved',
      ],
    ] as const;
    for (const [body, expected] of cases) {
      const registry = buildEvidenceRegistry(
        inputFixture([documentFixture(body)]),
      );
      expect(registry.candidates[0]?.status).toBe(expected);
    }
  });

  it('does not treat an empty section as no-studies or evidence of absence', () => {
    const registry = buildEvidenceRegistry(inputFixture([documentFixture('')]));
    expect(registry.candidates).toHaveLength(0);
    expect(registry.documents[0]?.sectionStatus).toBe('empty-section');
    expect(registry.activation.status).toBe('blocked');
  });

  it('marks candidate-unverified crosswalk rows for review but keeps them out of authority-exact retrieval claims', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea concomitentă a determinat modificarea expunerii la fictional gamma.',
        ),
      ]),
    );
    const row = registry.candidates[0];
    expect(row?.crosswalkStatus).toBe('candidate-unverified');
    expect(row?.identityReviewRequired).toBe(true);
    expect(row?.status).toBe('unresolved');
  });

  it('does not create pair retrieval for unsupported crosswalk identities', () => {
    const input = inputFixture([
      documentFixture(
        'Administrarea concomitentă a determinat modificarea expunerii la fictional gamma.',
      ),
    ]);
    const gamma = input.crosswalk.entries.find(
      (entry) => entry.key === 'ingredient:gamma',
    );
    if (!gamma) throw new Error('fixture missing gamma');
    const unsupportedInput: RcpEvidenceInput = {
      ...input,
      crosswalk: {
        ...input.crosswalk,
        entries: input.crosswalk.entries.map((entry) =>
          entry.key === 'ingredient:gamma'
            ? { ...entry, identityStatus: 'unsupported' as const }
            : entry,
        ),
      },
    };
    expect(gamma.identityStatus).toBe('candidate-unverified');
    const registry = buildEvidenceRegistry(unsupportedInput);
    expect(registry.candidates[0]?.pairKey).toBeNull();
    expect(
      lookupPair(registry, 'ingredient:alpha', 'ingredient:gamma').rows,
    ).toHaveLength(0);
    expect(registry.candidates[0]?.status).toBe('unresolved');
  });

  it('matches a combination or salt alias as one exact mention without silently splitting it', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea concomitentă cu fictional salt combination a determinat modificarea expunerii.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(1);
    expect(registry.candidates[0]?.interactingTerm.exactMention).toBe(
      'fictional salt combination',
    );
    expect(registry.candidates[0]?.interactingTerm.kind).toBe('combination');
  });

  it('marks overlong exact excerpts as truncated instead of silently clipping them', () => {
    const longBody = `Fictional beta ${'context '.repeat(600)}a determinat modificarea expunerii.`;
    const registry = buildEvidenceRegistry(
      inputFixture([documentFixture(longBody)]),
    );
    expect(registry.candidates[0]?.exactExcerptTruncated).toBe(true);
    expect(registry.candidates[0]?.exactExcerpt.length).toBeLessThanOrEqual(
      4000,
    );
  });

  it('fails closed on missing required provenance instead of inventing it', () => {
    const missing = documentFixture('Fictional beta este menționat.', {
      retrievalTime: '',
    });
    const registry = buildEvidenceRegistry(inputFixture([missing]));
    expect(registry.documents[0]?.provenanceStatus).toBe('invalid');
    expect(registry.candidates).toHaveLength(0);
    expect(registry.activation.reasons).toContain(
      'missing-or-invalid-provenance',
    );
  });

  it('fails closed when an exact product mapping lacks either CIM or authorization identity', () => {
    const missingCimBase = documentFixture('Fictional beta este menționat.');
    const missingCim: RcpEvidenceDocumentInput = {
      ...missingCimBase,
      product: { ...missingCimBase.product, cim: null },
    };
    const missingAuthorization = documentFixture(
      'Fictional beta este menționat.',
      {
        documentId: 'fictional-document-no-authorization',
      },
    );
    const missingAuthorizationWithNull: RcpEvidenceDocumentInput = {
      ...missingAuthorization,
      product: { ...missingAuthorization.product, authorizationNumber: null },
    };
    const registry = buildEvidenceRegistry(
      inputFixture([missingCim, missingAuthorizationWithNull]),
    );
    expect(
      registry.documents.map((document) => document.provenanceStatus),
    ).toEqual(['invalid', 'invalid']);
    expect(registry.candidates).toHaveLength(0);
  });

  it('invalidates review identity when source hash or document version changes', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([documentFixture('Fictional beta este menționat.')]),
    );
    const document = registry.documents[0];
    expect(document).toBeDefined();
    if (!document) return;
    expect(
      validateReviewedVersion(
        registry,
        document.documentId,
        document.reviewIdentity,
      ),
    ).toBe(true);
    const changed = buildEvidenceRegistry(
      inputFixture([
        documentFixture('Fictional beta este menționat.', { sha256: SHA_B }),
      ]),
    );
    expect(changed.documents[0]?.reviewIdentity).not.toBe(
      document.reviewIdentity,
    );
    expect(
      validateReviewedVersion(
        changed,
        document.documentId,
        document.reviewIdentity,
      ),
    ).toBe(false);
  });

  it('never activates candidates when redistribution/translation or clinical review gates are unresolved', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea concomitentă a determinat modificarea expunerii la fictional beta.',
        ),
      ]),
    );
    expect(registry.activation.status).toBe('blocked');
    expect(registry.activation.reasons).toEqual(
      expect.arrayContaining([
        'rights-redistribution-unresolved',
        'rights-translation-unresolved',
        'clinical-review-not-reviewed',
      ]),
    );
    expect(registry.candidates[0]?.clinicalUseApproved).toBe(false);
  });

  it('keeps activation blocked when private local assessment itself is not approved', () => {
    const input = inputFixture([
      documentFixture('Fictional beta este menționat.'),
    ]);
    const registry = buildEvidenceRegistry({
      ...input,
      gates: {
        ...input.gates,
        rights: {
          ...input.gates.rights,
          privateLocalAssessment: 'unresolved',
        },
      },
    });
    expect(registry.activation.status).toBe('blocked');
    expect(registry.activation.reasons).toContain(
      'rights-private-local-assessment-unresolved',
    );
  });

  it('renders deterministic local review exports independent of document input order', () => {
    const first = documentFixture(
      'Administrarea concomitentă a determinat modificarea expunerii la fictional beta.',
    );
    const second = documentFixture(
      'Nu au fost efectuate studii de interacţiune cu fictional gamma.',
      {
        documentId: 'fictional-document-b',
        officialUrl: 'https://example.invalid/fictional-b.pdf',
        sha256: SHA_B,
      },
    );
    const forward = renderCandidateReviewExport(
      buildEvidenceRegistry(inputFixture([first, second])),
    );
    const reverse = renderCandidateReviewExport(
      buildEvidenceRegistry(inputFixture([second, first])),
    );
    expect(forward).toBe(reverse);
    expect(forward).toContain('fictional beta');
    expect(forward).toContain('exactExcerpt');
  });

  it('keeps aggregate output free of exact excerpts and clinical prose', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea concomitentă a determinat modificarea expunerii la fictional beta; fictive-secret-prose',
        ),
      ]),
    );
    const aggregate = JSON.stringify(summarizeRegistry(registry));
    expect(aggregate).not.toContain('fictive-secret-prose');
    expect(aggregate).not.toContain('exactExcerpt');
    expect(aggregate).not.toContain('draftSynthesis');
    expect(summarizeRegistry(registry).totals.candidates).toBe(1);
  });
});
