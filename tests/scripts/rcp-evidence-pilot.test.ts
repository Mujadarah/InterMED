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
      text: `1\n1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI\nFICT PRODUCT A 1 mg comprimate filmate\n2. COMPOZIŢIA CALITATIVĂ ŞI CANTITATIVĂ\nAutorizaţie fictivă FICT-APP-A\n\n4.5 Interacţiuni cu alte medicamente şi alte forme de interacţiune\n\n${body}\n\n4.6 Fertilitatea, sarcina și alăptarea\n`,
    },
  ];
}

function multiSmpcPages(targetBody: string) {
  return [
    {
      pageNumber: 2,
      text: `2
1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI
FICT PRODUCT A 2 mg comprimate filmate
2. COMPOZIŢIA CALITATIVĂ ŞI CANTITATIVĂ
Autorizaţie fictivă FICT-APP-A

4.5 Interacţiuni cu alte medicamente

Administrarea cu fictional beta a determinat modificarea expunerii în rezumatul vecin.

4.6 Fertilitatea
`,
    },
    {
      pageNumber: 3,
      text: `3
continuarea rezumatului vecin fictiv
`,
    },
    {
      pageNumber: 4,
      text: `4
1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI
FICT PRODUCT A 1 mg comprimate filmate
2. COMPOZIŢIA CALITATIVĂ ŞI CANTITATIVĂ
Autorizaţie fictivă FICT-APP-A
`,
    },
    {
      pageNumber: 5,
      text: `5
4.5 Interacţiuni cu alte medicamente

${targetBody}

4.6 Fertilitatea
`,
    },
    {
      pageNumber: 6,
      text: `6
A. ETICHETAREA
`,
    },
    {
      pageNumber: 7,
      text: `7
INFORMAŢII CARE TREBUIE SĂ APARĂ PE AMBALAJUL SECUNDAR
1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI
FICT PRODUCT A 1 mg comprimate filmate
2. DECLARAREA SUBSTANŢEI(LOR) ACTIVE
`,
    },
  ];
}

function fictionalIdentityEvidence(alias: string, authorityIdentifier: string) {
  return {
    alias,
    method: 'authority-exact-public-alias' as const,
    evidenceVersion: 'fictional-identity-evidence-v1',
    authoritySystem: 'fictional-authority',
    authorityIdentifier,
    reviewStatus: 'candidate-corroborated' as const,
    sources: [
      {
        url: 'https://example.invalid/fictional-identity.pdf',
        sha256: 'd'.repeat(64),
        retrievalTime: '2026-01-01T00:00:00.000Z',
        locator: 'fictional exact alias table',
      },
    ],
  };
}

function evidenceForTerms(
  terms: readonly string[],
  authorityIdentifier: string,
) {
  return terms.map((term) =>
    fictionalIdentityEvidence(term, authorityIdentifier),
  );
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
        identityEvidence: evidenceForTerms(
          ['fictional alpha', 'alfa fictivă'],
          'FICT-ING-A',
        ),
      },
      {
        key: 'ingredient:beta',
        label: 'fictional beta',
        aliases: ['fictional beta'],
        identityStatus: 'exact-authority' as const,
        authoritySystem: 'fictional-authority',
        authorityIdentifier: 'FICT-ING-B',
        kind: 'single-ingredient' as const,
        identityEvidence: evidenceForTerms(['fictional beta'], 'FICT-ING-B'),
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
        identityEvidence: evidenceForTerms(
          ['fictional salt combination'],
          'FICT-COMB-SALT',
        ),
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
      commercialName: 'FICT PRODUCT A 1 mg',
      mappingStatus: 'exact',
      cim: 'FICT-CIM-A',
      authorizationNumber: 'FICT-APP-A',
      strength: '1mg',
      dosageForm: 'COMPR. FILM.',
      route: null,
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

function inputWithDeltaFixture(
  documents: readonly RcpEvidenceDocumentInput[],
): RcpEvidenceInput {
  const input = inputFixture(documents);
  return {
    ...input,
    crosswalk: {
      ...input.crosswalk,
      entries: [
        ...input.crosswalk.entries,
        {
          key: 'ingredient:delta',
          label: 'fictional delta',
          aliases: ['fictional delta'],
          identityStatus: 'exact-authority' as const,
          authoritySystem: 'fictional-authority',
          authorityIdentifier: 'FICT-ING-D',
          kind: 'single-ingredient' as const,
          identityEvidence: evidenceForTerms(['fictional delta'], 'FICT-ING-D'),
        },
      ],
    },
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

  it('finds a genuine section heading after a same-page cross-reference to 4.5', () => {
    const result = extractSection45([
      {
        pageNumber: 1,
        text: `1
text fictiv din secțiunea 4.4; vezi 4.5 Interacţiuni cu alte medicamente pentru context

4.5 Interacţiuni cu alte medicamente

Fictional beta este menționat.

4.6 Fertilitatea`,
      },
    ]);
    expect(result.status).toBe('extracted');
    if (result.status === 'extracted') {
      expect(result.text).toContain('Fictional beta');
    }
  });

  it('fails closed when multiple genuine section 4.5 headings remain in scope', () => {
    const result = extractSection45([
      {
        pageNumber: 1,
        text: `1
4.5 Interacţiuni cu alte medicamente

primul text fictiv

4.6 Fertilitatea`,
      },
      {
        pageNumber: 2,
        text: `2
4.5 Interacţiuni cu alte medicamente

al doilea text fictiv

4.6 Fertilitatea`,
      },
    ]);
    expect(result.status).toBe('ambiguous-section');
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

  it('resolves heading and body alias overlaps within their disjoint source strings', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          `Efectul fictional alpha asupra expunerii

Administrarea cu fictional beta a determinat modificarea expunerii.`,
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(1);
    expect(registry.candidates[0]?.interactingIngredientKey).toBe(
      'ingredient:beta',
    );
  });

  it('keeps an independent repeated ingredient mention when an earlier occurrence is inside a combination', () => {
    const input = inputFixture([
      documentFixture(
        'fictional salt combination este menționat mai întâi. Ulterior fictional beta a determinat modificarea expunerii.',
      ),
    ]);
    const combination = input.crosswalk.entries.find(
      (entry) => entry.key === 'combination:salt',
    );
    if (!combination) throw new Error('fixture missing combination');
    const expandedInput: RcpEvidenceInput = {
      ...input,
      crosswalk: {
        ...input.crosswalk,
        entries: input.crosswalk.entries.map((entry) =>
          entry.key === 'combination:salt'
            ? { ...entry, label: 'fictional salt combination beta' }
            : entry,
        ),
      },
    };
    const registry = buildEvidenceRegistry(expandedInput);
    expect(
      registry.candidates.some(
        (row) => row.interactingIngredientKey === 'ingredient:beta',
      ),
    ).toBe(true);
  });

  it('does not carry a stale directional heading into a new unknown subsection', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          `Efectul fictional beta asupra fictional alpha

Administrarea concomitentă a determinat modificarea expunerii.

Interacţiuni cu alimente

Administrarea cu fictional gamma a fost descrisă în context fictiv.`,
        ),
      ]),
    );
    const gamma = registry.candidates.find(
      (row) => row.interactingIngredientKey === 'ingredient:gamma',
    );
    expect(gamma?.directionality).toBe('unresolved');
    expect(gamma?.exactExcerpt).not.toContain('Efectul fictional beta');
  });

  it('treats short semicolon-terminated list evidence as body, not a stale heading', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          `Efectul fictional beta asupra fictional alpha

Interacţiuni cu alimente

Administrarea cu fictional gamma a fost descrisă în context fictiv;`,
        ),
      ]),
    );
    const gamma = registry.candidates.find(
      (row) => row.interactingIngredientKey === 'ingredient:gamma',
    );
    expect(gamma).toBeDefined();
    expect(gamma?.directionality).toBe('unresolved');
    expect(gamma?.exactExcerpt).not.toContain('Efectul fictional beta');
  });

  it('selects the exact target SmPC span instead of the first neighboring section', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture('Text fictiv fără termeni de interacţiune.', {
          pages: multiSmpcPages('Text fictiv fără termeni de interacţiune.'),
        }),
      ]),
    );
    expect(registry.documents[0]?.targetSpan.status).toBe('exact');
    expect(registry.documents[0]?.targetSpan.startPage).toBe(4);
    expect(registry.documents[0]?.sectionLocator.startPage).toBe(5);
    expect(registry.candidates).toHaveLength(0);
  });

  it('extracts evidence from the exact second target SmPC when unambiguous', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture('ignored', {
          pages: multiSmpcPages(
            'Administrarea cu fictional beta a determinat modificarea expunerii în ţinta exactă.',
          ),
        }),
      ]),
    );
    expect(registry.candidates).toHaveLength(1);
    expect(registry.candidates[0]?.locator.startPage).toBe(5);
    expect(registry.documents[0]?.targetSpan.matchedLabel).toBe(
      'FICT PRODUCT A 1 mg comprimate filmate',
    );
  });

  it('does not generate target-attributed evidence when product mapping is unresolved', () => {
    const document = documentFixture('ignored', {
      pages: multiSmpcPages(
        'Administrarea cu fictional beta a determinat modificarea expunerii în ţinta exactă.',
      ),
    });
    const unresolved: RcpEvidenceDocumentInput = {
      ...document,
      product: {
        ...document.product,
        mappingStatus: 'unresolved',
        cim: null,
        authorizationNumber: null,
      },
    };
    const registry = buildEvidenceRegistry(inputFixture([unresolved]));
    expect(registry.documents[0]?.targetSpan.status).toBe('exact');
    expect(registry.candidates).toHaveLength(0);
  });

  it('invalidates review identity when the selected target span changes', () => {
    const first = buildEvidenceRegistry(
      inputFixture([
        documentFixture('ignored', {
          pages: multiSmpcPages('Text fictiv fără termeni.'),
        }),
      ]),
    );
    const changedBase = documentFixture('ignored', {
      pages: multiSmpcPages('Text fictiv fără termeni.'),
    });
    const changedProduct: RcpEvidenceDocumentInput = {
      ...changedBase,
      product: {
        ...changedBase.product,
        commercialName: 'FICT PRODUCT A 2 mg',
        strength: '2mg',
      },
    };
    const second = buildEvidenceRegistry(inputFixture([changedProduct]));
    expect(first.documents[0]?.reviewIdentity).not.toBe(
      second.documents[0]?.reviewIdentity,
    );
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
        'Nu au fost observate interacţiuni semnificative clinic între fictional alpha și fictional beta în studiul fictiv descris.',
        'scoped-negative',
      ],
      [
        'La pacienţii adulţi, administrarea cu fictional beta a fost descrisă în studiul fictiv.',
        'adult-only-scope',
      ],
      [
        'Administrarea cu fictional beta este enumerată în contextul unui mecanism neprecizat.',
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

  it('requires source and interacting identity status before exact claim semantics or pair retrieval', () => {
    const base = inputFixture([
      documentFixture(
        'Administrarea concomitentă a determinat modificarea expunerii la fictional beta.',
      ),
    ]);
    for (const sourceStatus of [
      'candidate-unverified',
      'unsupported',
    ] as const) {
      const input: RcpEvidenceInput = {
        ...base,
        crosswalk: {
          ...base.crosswalk,
          entries: base.crosswalk.entries.map((entry) =>
            entry.key === 'ingredient:alpha'
              ? { ...entry, identityStatus: sourceStatus }
              : entry,
          ),
        },
      };
      const registry = buildEvidenceRegistry(input);
      const row = registry.candidates[0];
      expect(row?.sourceCrosswalkStatus).toBe(sourceStatus);
      expect(row?.identityReviewRequired).toBe(true);
      expect(row?.status).toBe('unresolved');
      if (sourceStatus === 'unsupported') expect(row?.pairKey).toBeNull();
      else expect(row?.pairKey).not.toBeNull();
    }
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

  it('fails closed when document reference validation reports unresolved issues', () => {
    const document = documentFixture('Fictional beta este menționat.', {
      documentReferenceIssues: ['ema-document-reference-unresolved'],
    });
    const registry = buildEvidenceRegistry(inputFixture([document]));
    expect(registry.documents[0]?.provenanceStatus).toBe('invalid');
    expect(registry.candidates).toHaveLength(0);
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

  it('invalidates review identity when the crosswalk version changes', () => {
    const input = inputFixture([
      documentFixture('Fictional beta este menționat.'),
    ]);
    const first = buildEvidenceRegistry(input);
    const second = buildEvidenceRegistry({
      ...input,
      crosswalk: { ...input.crosswalk, version: 'fictional-crosswalk-v2' },
    });
    expect(second.documents[0]?.reviewIdentity).not.toBe(
      first.documents[0]?.reviewIdentity,
    );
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
          'Administrarea concomitentă a determinat modificarea expunerii la fictional beta; fictive-secret-prose.',
        ),
      ]),
    );
    const aggregate = JSON.stringify(summarizeRegistry(registry));
    expect(aggregate).not.toContain('fictive-secret-prose');
    expect(aggregate).not.toContain('exactExcerpt');
    expect(aggregate).not.toContain('draftSynthesis');
    expect(summarizeRegistry(registry).totals.candidates).toBe(1);
  });

  it('uses exact case-insensitive whole-token aliases without blanket accent folding', () => {
    const mismatched = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea cu fictional betă a determinat modificarea expunerii.',
        ),
      ]),
    );
    expect(mismatched.candidates).toHaveLength(0);
    const control = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea cu fictional beta a determinat modificarea expunerii.',
        ),
      ]),
    );
    expect(control.candidates).toHaveLength(1);
    expect(control.candidates[0]?.interactingIngredientKey).toBe(
      'ingredient:beta',
    );
  });

  it('does not honor an exact-authority claim when any matching term lacks provenance', () => {
    const input = inputFixture([
      documentFixture(
        'Administrarea cu fictional beta a determinat modificarea expunerii.',
      ),
    ]);
    const withoutEvidence: RcpEvidenceInput = {
      ...input,
      crosswalk: {
        ...input.crosswalk,
        entries: input.crosswalk.entries.map((entry) =>
          entry.key === 'ingredient:beta'
            ? { ...entry, identityEvidence: [] }
            : entry,
        ),
      },
    };
    const registry = buildEvidenceRegistry(withoutEvidence);
    expect(registry.candidates[0]?.crosswalkStatus).toBe(
      'candidate-unverified',
    );
    expect(registry.candidates[0]?.status).toBe('unresolved');
  });

  it('excludes a background regimen component while retaining the legitimate direct counterpart', () => {
    const input = inputFixture([
      documentFixture(
        `Fictional beta: in vitro, fictional alpha inhibă metabolismul. Administrarea concomitentă a unei doze unice de fictional beta (0,5 mg) la pacienții cu HIV care au primit combinația de fictional alpha / fictional gamma / fictional delta (600 mg / 50 mg / 300 mg o dată pe zi) a condus la creșterea expunerii la fictional beta în comparație cu valorile istorice la subiecți sănătoși.`,
      ),
    ]);
    const exactGammaInput: RcpEvidenceInput = {
      ...input,
      crosswalk: {
        ...input.crosswalk,
        entries: input.crosswalk.entries.map((entry) =>
          entry.key === 'ingredient:gamma'
            ? {
                ...entry,
                identityStatus: 'exact-authority' as const,
                identityEvidence: evidenceForTerms(
                  ['fictional gamma'],
                  'FICT-ING-G',
                ),
              }
            : entry,
        ),
      },
    };
    const registry = buildEvidenceRegistry(exactGammaInput);
    expect(
      registry.candidates.map((row) => row.interactingIngredientKey),
    ).toEqual(['ingredient:beta']);
    const beta = registry.candidates[0];
    expect(beta?.roleAssessment.role).toBe('direct-counterpart-candidate');
    expect(beta?.status).toBe('reported-interaction-candidate');
    expect(beta?.evidenceQualifiers).toEqual(
      expect.arrayContaining([
        'combination-regimen-evidence',
        'non-isolated-source-attribution',
        'single-dose',
        'hiv-population',
        'historical-healthy-comparator',
      ]),
    );
    expect(registry.exclusions).toHaveLength(1);
    expect(registry.exclusions[0]?.interactingIngredientKey).toBe(
      'ingredient:gamma',
    );
    expect(registry.exclusions[0]?.reason).toBe(
      'background-regimen-component-not-counterpart',
    );
    expect(registry.exclusions[0]?.exactExcerpt).toContain(
      'combinația de fictional alpha / fictional gamma',
    );
    expect(registry.exclusions[0]?.clinicalUseApproved).toBe(false);
    expect(summarizeRegistry(registry).totals.exclusions).toBe(1);
  });

  it('keeps uncertain unheaded mentions out of candidate rows with review provenance', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Fictional beta este enumerat într-o listă auxiliară fără relație farmacologică.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(0);
    expect(registry.exclusions).toHaveLength(1);
    expect(registry.exclusions[0]?.reason).toBe(
      'role-uncertain-review-required',
    );
    expect(registry.exclusions[0]?.locator.section).toBe('4.5');
  });

  it('assesses an uncertain earlier mention without losing the later direct interaction occurrence', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Fictional beta este enumerat într-o listă auxiliară. Administrarea cu fictional beta a determinat modificarea expunerii.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(1);
    expect(registry.candidates[0]?.roleAssessment.role).toBe(
      'direct-counterpart-candidate',
    );
    expect(registry.candidates[0]?.occurrence.source).toBe('body');
    expect(registry.exclusions).toHaveLength(1);
    expect(registry.exclusions[0]?.reason).toBe(
      'role-uncertain-review-required',
    );
    expect(registry.exclusions[0]?.occurrence.source).toBe('body');
    expect(registry.candidates[0]?.occurrence.characterStart).toBeGreaterThan(
      registry.exclusions[0]?.occurrence.characterStart ?? -1,
    );
    expect(registry.candidates[0]?.candidateId).not.toBe(
      registry.exclusions[0]?.exclusionId,
    );
  });

  it('keeps direct evidence and a later uncertain exclusion separate in reverse occurrence order', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea cu fictional beta a determinat modificarea expunerii. Ulterior fictional beta este enumerat într-o listă auxiliară.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(1);
    expect(registry.exclusions).toHaveLength(1);
    expect(registry.candidates[0]?.occurrence.characterStart).toBeLessThan(
      registry.exclusions[0]?.occurrence.characterStart ?? 0,
    );
    expect(registry.exclusions[0]?.reason).toBe(
      'role-uncertain-review-required',
    );
  });

  it('consolidates repeated direct mentions in one source row while preserving every direct occurrence position', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea cu fictional beta a determinat modificarea expunerii. Fictional beta a crescut ASC.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(1);
    expect(registry.candidates[0]?.directOccurrences).toHaveLength(2);
    expect(
      registry.candidates[0]?.directOccurrences[0]?.characterStart,
    ).not.toBe(registry.candidates[0]?.directOccurrences[1]?.characterStart);
    expect(registry.exclusions).toHaveLength(0);
  });

  it('gives repeated uncertain occurrences separate provenance and exclusion identities', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Fictional beta este enumerat într-o listă auxiliară. Fictional beta apare din nou fără context farmacologic.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(0);
    expect(registry.exclusions).toHaveLength(2);
    expect(registry.exclusions[0]?.exclusionId).not.toBe(
      registry.exclusions[1]?.exclusionId,
    );
    expect(registry.exclusions[0]?.occurrence.characterStart).not.toBe(
      registry.exclusions[1]?.occurrence.characterStart,
    );
  });

  it.each([
    ['combinația without connector', 'În combinația'],
    ['combinația with de', 'În combinația de'],
    ['combinație with cu', 'În combinație cu'],
    ['regimul without connector', 'În regimul'],
    ['regimul with cu', 'În regimul cu'],
    ['regim with de', 'În regim de'],
  ])(
    'keeps a first non-source %s regimen component out of direct evidence while retaining the separate counterpart',
    (_name, lead) => {
      const registry = buildEvidenceRegistry(
        inputWithDeltaFixture([
          documentFixture(
            `${lead} fictional beta / fictional gamma (10 mg / 5 mg), administrarea de fictional delta (0,5 mg) a determinat modificarea expunerii.`,
          ),
        ]),
      );
      expect(
        registry.candidates.map((row) => row.interactingIngredientKey),
      ).toEqual(['ingredient:delta']);
      expect(registry.candidates[0]?.roleAssessment.role).toBe(
        'direct-counterpart-candidate',
      );
      expect(
        Object.fromEntries(
          registry.exclusions.map((row) => [
            row.interactingIngredientKey,
            row.reason,
          ]),
        ),
      ).toEqual({
        'ingredient:beta': 'background-regimen-component-not-counterpart',
        'ingredient:gamma': 'background-regimen-component-not-counterpart',
      });
    },
  );

  it('does not infer regimen membership from a partial keyword stem', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'În combinațional fictional beta / fictional gamma (10 mg / 5 mg), informația este separată.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(0);
    expect(
      Object.fromEntries(
        registry.exclusions.map((row) => [
          row.interactingIngredientKey,
          row.reason,
        ]),
      ),
    ).toEqual({
      'ingredient:beta': 'role-uncertain-review-required',
      'ingredient:gamma': 'role-uncertain-review-required',
    });
  });

  it('keeps an ambiguous connector-less regimen mention review-only outside the bounded list', () => {
    const registry = buildEvidenceRegistry(
      inputWithDeltaFixture([
        documentFixture(
          'În combinația fictional beta / fictional gamma (10 mg / 5 mg), informația este separată. Fictional delta este enumerat fără context farmacologic.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(0);
    expect(
      Object.fromEntries(
        registry.exclusions.map((row) => [
          row.interactingIngredientKey,
          row.reason,
        ]),
      ),
    ).toEqual({
      'ingredient:beta': 'background-regimen-component-not-counterpart',
      'ingredient:gamma': 'background-regimen-component-not-counterpart',
      'ingredient:delta': 'role-uncertain-review-required',
    });
  });

  it('does not treat a separately dosed direct counterpart beside an unrelated combination as a regimen member', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'În combinația de fictional alpha / fictional gamma (10 mg / 5 mg), administrarea de fictional beta (0,5 mg) a determinat modificarea expunerii.',
        ),
      ]),
    );
    expect(
      registry.candidates.map((row) => row.interactingIngredientKey),
    ).toEqual(['ingredient:beta']);
    expect(registry.candidates[0]?.roleAssessment.role).toBe(
      'direct-counterpart-candidate',
    );
    expect(
      registry.exclusions.map((row) => row.interactingIngredientKey),
    ).toEqual(['ingredient:gamma']);
    expect(registry.exclusions[0]?.reason).toBe(
      'background-regimen-component-not-counterpart',
    );
  });

  it('does not treat a reversed direct mention outside the bounded regimen as a regimen member', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea de fictional beta (0,5 mg) a determinat modificarea expunerii la pacienți. În combinația de fictional alpha / fictional gamma (10 mg / 5 mg), expunerea este descrisă separat.',
        ),
      ]),
    );
    expect(
      registry.candidates.map((row) => row.interactingIngredientKey),
    ).toEqual(['ingredient:beta']);
    expect(registry.candidates[0]?.roleAssessment.role).toBe(
      'direct-counterpart-candidate',
    );
    expect(
      registry.exclusions.map((row) => row.interactingIngredientKey),
    ).toEqual(['ingredient:gamma']);
  });

  it('keeps an unclear mention near a dose-qualified regimen review-only rather than assigning a regimen role by proximity', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'În combinația de fictional alpha / fictional gamma (10 mg / 5 mg), informația este separată. Fictional beta este enumerat fără context farmacologic.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(0);
    const betaExclusion = registry.exclusions.find(
      (row) => row.interactingIngredientKey === 'ingredient:beta',
    );
    expect(betaExclusion?.reason).toBe('role-uncertain-review-required');
  });

  it('labels an explicit comparison to historical healthy-subject data', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Fictional beta: în comparație cu date istorice de la subiecți sănătoși, expunerea a fost modificată.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(1);
    expect(registry.candidates[0]?.evidenceQualifiers).toEqual(
      expect.arrayContaining([
        'healthy-population-scope',
        'historical-healthy-comparator',
      ]),
    );
  });

  it.each([
    [
      'healthy participants alone',
      'Fictional beta: studiul la subiecți sănătoși a condus la modificarea expunerii.',
    ],
    [
      'historical data alone',
      'Fictional beta: datele istorice privind expunerea au condus la o comparație nespecificată.',
    ],
    [
      'explicit contemporaneous comparator',
      'Fictional beta: în comparație cu un comparator contemporan la subiecți sănătoși, expunerea a fost modificată.',
    ],
    [
      'mixed contemporaneous comparator and separate historical wording',
      'Fictional beta: în comparație cu un comparator contemporan la subiecți sănătoși, datele istorice separate au fost discutate, iar expunerea a fost modificată.',
    ],
  ])('does not label %s as a historical healthy comparison', (name, text) => {
    const registry = buildEvidenceRegistry(
      inputFixture([documentFixture(text)]),
    );
    expect(registry.candidates).toHaveLength(1);
    expect(registry.candidates[0]?.evidenceQualifiers).not.toContain(
      'historical-healthy-comparator',
    );
    if (name === 'historical data alone') {
      expect(registry.candidates[0]?.evidenceQualifiers).not.toContain(
        'healthy-population-scope',
      );
    } else {
      expect(registry.candidates[0]?.evidenceQualifiers).toContain(
        'healthy-population-scope',
      );
    }
  });

  it('keeps historical healthy comparison when fără modifies dose adjustment rather than comparison', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Fictional beta: fără ajustarea dozei, în comparație cu date istorice la subiecți sănătoși, expunerea a fost modificată.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(1);
    expect(registry.candidates[0]?.evidenceQualifiers).toContain(
      'historical-healthy-comparator',
    );
  });

  it.each([
    'fără comparație cu date istorice la subiecți sănătoși',
    'fără o comparație cu date istorice la subiecți sănătoși',
    'fără nicio comparație cu date istorice la subiecți sănătoși',
    'fără vreo comparație cu date istorice la subiecți sănătoși',
  ])(
    'does not label an explicitly absent comparison as historical healthy evidence: %s',
    (negatedComparison) => {
      const registry = buildEvidenceRegistry(
        inputFixture([
          documentFixture(
            `Fictional beta: ${negatedComparison}, expunerea a fost descrisă separat.`,
          ),
        ]),
      );
      expect(registry.candidates).toHaveLength(1);
      expect(registry.candidates[0]?.evidenceQualifiers).not.toContain(
        'historical-healthy-comparator',
      );
    },
  );

  it.each([
    [
      'separate historical clause plus placebo healthy comparator',
      'Administrarea cu fictional beta a determinat modificarea expunerii. Datele istorice au fost descrise separat. În comparație cu placebo la voluntari sănătoși, expunerea a crescut.',
    ],
    [
      'separate healthy clause plus historical patient comparator',
      'Administrarea cu fictional beta a determinat modificarea expunerii. La voluntari sănătoși s-au efectuat studii. În comparație cu date istorice la pacienții cu boală, expunerea a crescut.',
    ],
  ])(
    'does not link historical and healthy evidence across separate clauses: %s',
    (_name, text) => {
      const registry = buildEvidenceRegistry(
        inputFixture([documentFixture(text)]),
      );
      expect(registry.candidates).toHaveLength(1);
      expect(registry.candidates[0]?.evidenceQualifiers).toContain(
        'healthy-population-scope',
      );
      expect(registry.candidates[0]?.evidenceQualifiers).not.toContain(
        'historical-healthy-comparator',
      );
    },
  );

  it('classifies deterministic pharmacokinetic change wording as a reported candidate while preserving scope qualifiers', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Fictional beta: metabolismul fictional alpha este modificat de fictional beta, determinând o creștere a ASC a fictional alpha.',
        ),
      ]),
    );
    expect(registry.candidates).toHaveLength(1);
    expect(registry.candidates[0]?.status).toBe(
      'reported-interaction-candidate',
    );
    expect(registry.candidates[0]?.evidenceQualifiers).toContain(
      'directional-pharmacokinetic-effects-described',
    );
  });

  it('does not inherit interaction context across sentence boundaries', () => {
    const registry = buildEvidenceRegistry(
      inputFixture([
        documentFixture(
          'Administrarea cu fictional beta a determinat modificarea expunerii. Ulterior fictional gamma este enumerat într-o listă auxiliară.',
        ),
      ]),
    );
    expect(
      registry.candidates.map((row) => row.interactingIngredientKey),
    ).toEqual(['ingredient:beta']);
    expect(registry.exclusions).toHaveLength(1);
    expect(registry.exclusions[0]?.interactingIngredientKey).toBe(
      'ingredient:gamma',
    );
    expect(registry.exclusions[0]?.reason).toBe(
      'role-uncertain-review-required',
    );
  });

  it('preserves class-level no-study evidence without inferring members or pair safety', () => {
    const input = inputFixture([
      documentFixture(
        'Fictional class: membrii fictional class sunt metabolizați pe o cale comună. Interacțiunea cu fictional alpha este posibilă, dar nu a fost studiată.',
      ),
    ]);
    const classInput: RcpEvidenceInput = {
      ...input,
      crosswalk: {
        ...input.crosswalk,
        entries: [
          ...input.crosswalk.entries,
          {
            key: 'class:fictional',
            label: 'fictional class',
            aliases: ['fictional class'],
            identityStatus: 'candidate-unverified' as const,
            authoritySystem: null,
            authorityIdentifier: null,
            kind: 'class' as const,
          },
        ],
      },
    };
    const registry = buildEvidenceRegistry(classInput);
    const row = registry.candidates.find(
      (candidate) => candidate.interactingIngredientKey === 'class:fictional',
    );
    expect(row?.status).toBe('unresolved');
    expect(row?.interactingTerm.kind).toBe('class');
    expect(row?.evidenceQualifiers).toEqual(
      expect.arrayContaining([
        'class-level-no-member-inference',
        'not-studied',
      ]),
    );
    expect(row?.clinicalUseApproved).toBe(false);
  });
});
