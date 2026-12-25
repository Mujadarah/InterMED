import { describe, expect, it } from 'vitest';
import {
  selectSmpcTargetSpan,
  type SmpcTargetProductIdentity,
} from '../../scripts/rcp-evidence-target.ts';

function page(pageNumber: number, lines: readonly string[]) {
  return { pageNumber, text: `${pageNumber}\n${lines.join('\n')}\n` };
}

function smpcPage(
  pageNumber: number,
  label: string,
  extraLines: readonly string[] = [],
) {
  return page(pageNumber, [
    '1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI',
    label,
    '2. COMPOZIŢIA CALITATIVĂ ŞI CANTITATIVĂ',
    ...extraLines,
  ]);
}

function packagingPage(pageNumber: number, label: string) {
  return page(pageNumber, [
    'INFORMAŢII CARE TREBUIE SĂ APARĂ PE AMBALAJUL SECUNDAR',
    '1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI',
    label,
    '2. DECLARAREA SUBSTANŢEI(LOR) ACTIVE',
  ]);
}

function product(
  overrides: Partial<SmpcTargetProductIdentity> = {},
): SmpcTargetProductIdentity {
  return {
    commercialName: 'FICT PRODUCT 2 mg',
    strength: '2mg',
    dosageForm: 'COMPR. FILM.',
    route: null,
    authorizationNumber: null,
    ...overrides,
  };
}

describe('SmPC target span selection', () => {
  it('selects the exact second target label and excludes repeated packaging headings', () => {
    const result = selectSmpcTargetSpan(
      [
        smpcPage(2, 'FICT PRODUCT 1 mg comprimate filmate'),
        page(3, ['continuarea primului rezumat fictiv']),
        smpcPage(4, 'FICT PRODUCT 2 mg comprimate filmate'),
        page(5, ['continuarea celui de-al doilea rezumat fictiv']),
        page(6, ['A. ETICHETAREA']),
        packagingPage(7, 'FICT PRODUCT 2 mg comprimate filmate'),
      ],
      product(),
    );
    expect(result.status).toBe('exact');
    expect(result.startPage).toBe(4);
    expect(result.endPage).toBe(5);
    expect(result.matchedLabel).toBe('FICT PRODUCT 2 mg comprimate filmate');
  });

  it('selects the exact first target label before a later neighboring SmPC', () => {
    const result = selectSmpcTargetSpan(
      [
        smpcPage(2, 'FICT PRODUCT 2 mg comprimate filmate'),
        page(3, ['continuarea primului rezumat fictiv']),
        smpcPage(4, 'FICT PRODUCT 1 mg comprimate filmate'),
      ],
      product(),
    );
    expect(result.status).toBe('exact');
    expect(result.startPage).toBe(2);
    expect(result.endPage).toBe(3);
  });

  it('selects a valid single-label document', () => {
    const result = selectSmpcTargetSpan(
      [smpcPage(1, 'FICT PRODUCT 2 mg comprimate filmate')],
      product(),
    );
    expect(result.status).toBe('exact');
    expect(result.startPage).toBe(1);
    expect(result.endPage).toBe(1);
  });

  it('reports a missing target when the strength does not match', () => {
    const result = selectSmpcTargetSpan(
      [smpcPage(2, 'FICT PRODUCT 1 mg comprimate filmate')],
      product(),
    );
    expect(result.status).toBe('missing-target-label');
  });

  it('reports a missing target when the dosage form does not match', () => {
    const result = selectSmpcTargetSpan(
      [smpcPage(2, 'FICT PRODUCT 2 mg granule pentru suspensie orală')],
      product(),
    );
    expect(result.status).toBe('missing-target-label');
  });

  it('reports duplicate exact target SmPC labels as ambiguous', () => {
    const result = selectSmpcTargetSpan(
      [
        smpcPage(2, 'FICT PRODUCT 2 mg comprimate filmate'),
        page(3, ['prima continuare fictivă']),
        smpcPage(4, 'FICT PRODUCT 2 mg comprimate filmate'),
      ],
      product(),
    );
    expect(result.status).toBe('ambiguous-target-label');
  });

  it('does not treat packaging-only repetitions as SmPC targets', () => {
    const result = selectSmpcTargetSpan(
      [packagingPage(8, 'FICT PRODUCT 2 mg comprimate filmate')],
      product(),
    );
    expect(result.status).toBe('missing-smpc-structure');
  });

  it('fails closed when required strength or form identity is unsubstantiated', () => {
    expect(
      selectSmpcTargetSpan(
        [smpcPage(2, 'FICT PRODUCT 2 mg comprimate filmate')],
        product({ strength: null }),
      ).status,
    ).toBe('unsupported-product-identity');
    expect(
      selectSmpcTargetSpan(
        [smpcPage(2, 'FICT PRODUCT 2 mg comprimate filmate')],
        product({ dosageForm: 'UNRECOGNIZED FORM' }),
      ).status,
    ).toBe('unsupported-product-identity');
  });

  it('fails closed when multiple SmPCs start on the same page', () => {
    const result = selectSmpcTargetSpan(
      [
        page(2, [
          '1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI',
          'FICT PRODUCT 1 mg comprimate filmate',
          '2. COMPOZIŢIA CALITATIVĂ ŞI CANTITATIVĂ',
          '1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI',
          'FICT PRODUCT 2 mg comprimate filmate',
          '2. COMPOZIŢIA CALITATIVĂ ŞI CANTITATIVĂ',
        ]),
      ],
      product(),
    );
    expect(result.status).toBe('structurally-unresolved');
  });

  it('fails closed when prior content shares a multi-SmPC target start page', () => {
    const result = selectSmpcTargetSpan(
      [
        smpcPage(2, 'FICT PRODUCT 1 mg comprimate filmate'),
        page(4, [
          'sfârşitul vecinului fictiv',
          '1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI',
          'FICT PRODUCT 2 mg comprimate filmate',
          '2. COMPOZIŢIA CALITATIVĂ ŞI CANTITATIVĂ',
        ]),
        page(5, ['continuarea celui de-al doilea rezumat fictiv']),
        page(6, ['A. ETICHETAREA']),
      ],
      product(),
    );
    expect(result.status).toBe('structurally-unresolved');
  });

  it('fails closed when the last multi-SmPC target has no packaging boundary', () => {
    const result = selectSmpcTargetSpan(
      [
        smpcPage(2, 'FICT PRODUCT 1 mg comprimate filmate'),
        page(3, ['continuarea primului rezumat fictiv']),
        smpcPage(4, 'FICT PRODUCT 2 mg comprimate filmate'),
        page(5, ['continuarea celui de-al doilea rezumat fictiv']),
      ],
      product(),
    );
    expect(result.status).toBe('structurally-unresolved');
  });

  it('treats annex and outer-packaging headings as boundaries', () => {
    const result = selectSmpcTargetSpan(
      [
        smpcPage(2, 'FICT PRODUCT 1 mg comprimate filmate'),
        smpcPage(4, 'FICT PRODUCT 2 mg comprimate filmate'),
        page(5, ['continuarea celui de-al doilea rezumat fictiv']),
        page(6, ['ANEXA III', 'ETICHETAREA ŞI PROSPECTUL']),
        packagingPage(7, 'FICT PRODUCT 2 mg comprimate filmate'),
      ],
      product(),
    );
    expect(result.status).toBe('exact');
    expect(result.endPage).toBe(5);
  });

  it('verifies a substantiated authorization identifier inside the target span', () => {
    const pages = [
      page(2, [
        'AUTORIZARE DE PUNERE PE PIATA NR. 15483/2024/01',
        '1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI',
        'FICT PRODUCT 2 mg comprimate filmate',
        '2. COMPOZIŢIA CALITATIVĂ ŞI CANTITATIVĂ',
      ]),
    ];
    expect(
      selectSmpcTargetSpan(
        pages,
        product({ authorizationNumber: '15483/2024/01' }),
      ).status,
    ).toBe('exact');
    expect(
      selectSmpcTargetSpan(
        pages,
        product({ authorizationNumber: '15483/2024/99' }),
      ).status,
    ).toBe('structurally-unresolved');
  });

  it('requires exact structured strength, brand, form, and authorization identity', () => {
    const exactPages = [
      smpcPage(2, 'FICT MED 5 mg comprimate filmate', [
        'Autorizaţie fictivă 15483/2024/01',
      ]),
    ];
    const exactProduct = product({
      commercialName: 'FICT MED',
      strength: '5mg',
      authorizationNumber: '15483/2024/01',
    });
    expect(selectSmpcTargetSpan(exactPages, exactProduct).status).toBe('exact');

    const wrongCases: readonly (readonly [
      Partial<SmpcTargetProductIdentity>,
      string,
    ])[] = [
      [
        {
          commercialName: 'FICT MED',
          strength: '5mg',
        },
        'FICT MED 2,5 mg comprimate filmate',
      ],
      [
        {
          commercialName: 'FICT MED 5 mg',
          strength: '5mg',
        },
        'FICT MED 5 mg/ml comprimate filmate',
      ],
      [
        {
          commercialName: 'FICT MED 5 mg',
          strength: '5mg',
          dosageForm: 'COMPR.',
        },
        'FICT MED 5 mg comprimate filmate',
      ],
      [
        {
          commercialName: 'FICT MED',
          strength: '5mg',
        },
        'FICT MED PLUS 5 mg comprimate filmate',
      ],
    ];
    for (const [overrides, label] of wrongCases) {
      expect(
        selectSmpcTargetSpan(
          [smpcPage(2, label)],
          product({
            authorizationNumber: null,
            ...overrides,
          }),
        ).status,
      ).toBe('missing-target-label');
    }
    expect(
      selectSmpcTargetSpan(
        [
          smpcPage(2, 'FICT MED 5 mg comprimate filmate', [
            'Autorizaţie fictivă 15483/2024/010',
          ]),
        ],
        exactProduct,
      ).status,
    ).toBe('structurally-unresolved');
  });

  it('does not let normalization sentinel characters forge numeric identity', () => {
    const result = selectSmpcTargetSpan(
      [smpcPage(2, 'FICT MED 2\uE0005 mg comprimate filmate')],
      product({
        commercialName: 'FICT MED',
        strength: '2.5mg',
        authorizationNumber: null,
      }),
    );
    expect(result.status).toBe('missing-target-label');
  });

  it('requires the complete combination strength including every denominator', () => {
    const exactPages = [smpcPage(2, 'FICT MED 5 mg/1 ml comprimate filmate')];
    const base = {
      commercialName: 'FICT MED',
      dosageForm: 'COMPR. FILM.',
      authorizationNumber: null,
    };
    expect(
      selectSmpcTargetSpan(
        exactPages,
        product({ ...base, strength: '5mg/1ml' }),
      ).status,
    ).toBe('exact');
    for (const strength of ['5mg', '5mg/2ml', '5mg/ml']) {
      expect(
        selectSmpcTargetSpan(exactPages, product({ ...base, strength })).status,
      ).toBe('missing-target-label');
    }
  });

  it('preserves valid decimal comma/dot and unit-spacing strength controls', () => {
    const pages = [smpcPage(2, 'FICT MED 2,5 mg comprimate filmate')];
    for (const strength of ['2,5mg', '2.5 mg', '2,5 mg']) {
      expect(
        selectSmpcTargetSpan(
          pages,
          product({
            commercialName: 'FICT MED',
            strength,
            authorizationNumber: null,
          }),
        ).status,
      ).toBe('exact');
    }
  });

  it('recognizes a complete SmPC label structure crossing a page boundary', () => {
    const result = selectSmpcTargetSpan(
      [
        page(2, ['1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI']),
        page(3, [
          'FICT PRODUCT 2 mg comprimate filmate',
          '2. COMPOZIŢIA CALITATIVĂ ŞI CANTITATIVĂ',
        ]),
      ],
      product({ authorizationNumber: null }),
    );
    expect(result.status).toBe('exact');
    expect(result.startPage).toBe(2);
  });

  it('fails closed instead of ignoring an incomplete non-packaging SmPC start', () => {
    const result = selectSmpcTargetSpan(
      [
        smpcPage(2, 'FICT PRODUCT 2 mg comprimate filmate'),
        page(3, ['continuarea rezumatului fictiv']),
        page(4, [
          '1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI',
          'FICT PRODUCT 9 mg comprimate filmate',
        ]),
      ],
      product({ authorizationNumber: null }),
    );
    expect(result.status).toBe('structurally-unresolved');
  });

  it('fails closed for wrong-language headings instead of guessing a target', () => {
    const result = selectSmpcTargetSpan(
      [
        page(2, [
          '1. NAME OF THE MEDICINAL PRODUCT',
          'FICT PRODUCT 2 mg film-coated tablets',
          '2. QUALITATIVE AND QUANTITATIVE COMPOSITION',
        ]),
      ],
      product(),
    );
    expect(result.status).toBe('missing-smpc-structure');
  });
});
