import { describe, expect, it } from 'vitest';
import {
  createMedicationSearchIndex,
  createSlimMedicationSearchIndex,
  foldForMedicationSearch,
  normalizeMedicationSearchQuery,
  presentField,
  searchMedicationIndex,
  searchSlimMedicationIndex,
  toMedicationSearchIndexEntry,
  unknownField,
  type MedicationProduct,
  type MedicationSearchRecord,
} from '@intermed/domain';
import { product as makeProduct } from './builders';

function compareStable(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function searchRecord(
  key: string,
  commercialName: string,
  options: {
    readonly ingredients?: readonly string[];
    readonly atcCodes?: readonly string[];
    readonly manufacturerNames?: readonly string[];
    readonly cim?: MedicationProduct['cim'];
  } = {},
): MedicationSearchRecord {
  return {
    product: makeProduct(
      key,
      commercialName,
      options.cim !== undefined ? { cim: options.cim } : {},
    ),
    ingredientNames: options.ingredients ?? [],
    atcCodes: options.atcCodes ?? [],
    dosageFormName: null,
    manufacturerNames: options.manufacturerNames ?? [],
  };
}

describe('local medication search', () => {
  it('normalizes Romanian comma-below and legacy cedilla letters and whitespace', () => {
    expect(normalizeMedicationSearchQuery('  Fictășî   Fictăşî\n Ț  ')).toBe(
      'fictasi fictasi t',
    );
  });

  it('ranks exact before prefix before partial and keeps ingredient exact matches', () => {
    const index = createMedicationSearchIndex([
      searchRecord('partial', 'Ultra Fictivol'),
      searchRecord('prefix', 'Fictivol Plus'),
      searchRecord('exact', 'Fictivol'),
      searchRecord('ingredient', 'Other Brand', {
        ingredients: ['Fictivol'],
      }),
    ]);

    const page = searchMedicationIndex(index, 'FICTIVOL');

    expect(page.total).toBe(4);
    expect(
      page.matches.map((match) => match.record.product.sourceProductId),
    ).toEqual(['exact', 'ingredient', 'prefix', 'partial']);
    expect(page.matches.map((match) => match.rank)).toEqual([
      'exact',
      'exact',
      'prefix',
      'partial',
    ]);
  });

  it('searches active ingredient and manufacturer names and matches ATC by prefix only', () => {
    const index = createMedicationSearchIndex([
      searchRecord('matched', 'Brand Fictional', {
        ingredients: ['Imaginary Compound'],
        atcCodes: ['SYN-A10BC02'],
        manufacturerNames: ['Fictional Laboratories'],
      }),
    ]);

    expect(searchMedicationIndex(index, 'compound').total).toBe(1);
    expect(searchMedicationIndex(index, 'laborator').total).toBe(1);
    expect(searchMedicationIndex(index, 'syn-a10').total).toBe(1);
    expect(searchMedicationIndex(index, 'a10').total).toBe(0);
    expect(searchMedicationIndex(index, 'BC02').total).toBe(0);
  });

  it('keeps same-name products distinct and orders ties by folded name then product id', () => {
    const records = [
      searchRecord('same-b', 'Fictivol'),
      searchRecord('same-a', 'Fictivol'),
      searchRecord('accented', 'Fictívöl'),
    ];
    const expected = [...records]
      .sort((left, right) => {
        const leftName = normalizeMedicationSearchQuery(
          left.product.commercialName,
        );
        const rightName = normalizeMedicationSearchQuery(
          right.product.commercialName,
        );
        return (
          compareStable(leftName, rightName) ||
          compareStable(left.product.id, right.product.id)
        );
      })
      .map((record) => record.product.id);

    const page = searchMedicationIndex(
      createMedicationSearchIndex(records),
      'fictivol',
    );

    expect(page.total).toBe(3);
    expect(page.matches.map((match) => match.record.product.id)).toEqual(
      expected,
    );
  });

  it('caps results and reports the full match count when truncated', () => {
    const records = Array.from({ length: 55 }, (_, index) =>
      searchRecord(`product-${index.toString().padStart(2, '0')}`, 'Fictivol'),
    );

    const page = searchMedicationIndex(
      createMedicationSearchIndex(records),
      'fictivol',
      50,
    );

    expect(page.matches).toHaveLength(50);
    expect(page.total).toBe(55);
    expect(page.truncated).toBe(true);
    expect(
      searchMedicationIndex(
        createMedicationSearchIndex(records),
        'fictivol',
        100,
      ).matches,
    ).toHaveLength(50);
  });

  it('matches CIM codes by exact and prefix with case folding, avoids partial matches, and ignores missing or blank CIM fields', () => {
    const index = createMedicationSearchIndex([
      searchRecord('cim-exact', 'Fictivol 500 mg', {
        cim: presentField('FICT-CIM-5001'),
      }),
      searchRecord('cim-prefix', 'Placebex 250 mg', {
        cim: presentField('FICT-CIM-5002'),
      }),
      searchRecord('cim-missing', 'No Cim Product'),
      searchRecord('cim-unknown', 'Unknown Cim Product', {
        cim: unknownField('source-marked-unknown'),
      }),
      searchRecord('cim-blank', 'Blank Cim Product', {
        cim: presentField('   \t  '),
      }),
    ]);

    const exact = searchMedicationIndex(index, '  fict-cim-5001  ');
    expect(exact.total).toBe(1);
    expect(exact.matches[0]?.record.product.sourceProductId).toBe('cim-exact');
    expect(exact.matches[0]?.rank).toBe('exact');

    const prefix = searchMedicationIndex(index, 'fict-cim-500');
    expect(prefix.total).toBe(2);
    expect(
      prefix.matches.map((match) => match.record.product.sourceProductId),
    ).toEqual(['cim-exact', 'cim-prefix']);
    expect(prefix.matches.map((match) => match.rank)).toEqual([
      'prefix',
      'prefix',
    ]);

    // Partial substrings inside a CIM code (such as middle digits or trailing segments) must not match.
    expect(searchMedicationIndex(index, '5001').total).toBe(0);
    expect(searchMedicationIndex(index, 'cim-5001').total).toBe(0);
    // Numeric strength "500" matches only commercialName ("Fictivol 500 mg"), not Placebex's CIM "FICT-CIM-5002".
    const strength = searchMedicationIndex(index, '500');
    expect(
      strength.matches.map((match) => match.record.product.sourceProductId),
    ).toEqual(['cim-exact']);
    expect(strength.matches[0]?.rank).toBe('partial');

    // Missing, unknown, and blank CIM entries never throw or match.
    expect(
      index.entries.find(
        (entry) => entry.record.product.sourceProductId === 'cim-missing',
      )?.cimTerms,
    ).toEqual([]);
    expect(
      index.entries.find(
        (entry) => entry.record.product.sourceProductId === 'cim-unknown',
      )?.cimTerms,
    ).toEqual([]);
    expect(
      index.entries.find(
        (entry) => entry.record.product.sourceProductId === 'cim-blank',
      )?.cimTerms,
    ).toEqual([]);
  });

  it('keeps the best rank across text, ATC, and CIM matches while preserving alphabetical and ID tie-breaking', () => {
    const index = createMedicationSearchIndex([
      searchRecord('partial-text', 'Ultra W12345 Plus'),
      searchRecord('prefix-cim-b', 'Zeta Brand', {
        cim: presentField('W12345002'),
      }),
      searchRecord('prefix-cim-a', 'Alpha Brand', {
        cim: presentField('W12345001'),
      }),
      searchRecord('exact-cim', 'Omega Brand', {
        cim: presentField('W12345'),
      }),
    ]);

    const page = searchMedicationIndex(index, 'w12345');

    expect(page.total).toBe(4);
    expect(
      page.matches.map((match) => match.record.product.sourceProductId),
    ).toEqual(['exact-cim', 'prefix-cim-a', 'prefix-cim-b', 'partial-text']);
    expect(page.matches.map((match) => match.rank)).toEqual([
      'exact',
      'prefix',
      'prefix',
      'partial',
    ]);
  });

  it('returns an empty page for an empty normalized query', () => {
    const page = searchMedicationIndex(
      createMedicationSearchIndex([searchRecord('one', 'Fictivol')]),
      '   \n  ',
    );

    expect(page).toEqual({ matches: [], total: 0, truncated: false });
  });

  it('folds Romanian legacy cedilla and comma-below letters identically via direct NFD', () => {
    expect(foldForMedicationSearch('ȘșȚțĂăÂâÎî')).toBe('ssttaaaaii');
    expect(foldForMedicationSearch('ȘșȚț')).toBe('sstt');
    expect(foldForMedicationSearch('ŞşŢţ')).toBe('sstt');
    expect(foldForMedicationSearch('ĂăÂâÎî')).toBe('aaaaii');
    expect(foldForMedicationSearch('Fictăşî Ţiplex')).toBe(
      foldForMedicationSearch('Fictășî Țiplex'),
    );
  });

  it('produces identical ranked product IDs, ranks, totals, and truncation between full and slim indexes', () => {
    const records: MedicationSearchRecord[] = [
      searchRecord('partial', 'Ultra Fictivol'),
      searchRecord('prefix', 'Fictivol Plus'),
      searchRecord('exact', 'Fictivol'),
      searchRecord('ingredient', 'Other Brand', {
        ingredients: ['Fictivol'],
      }),
      searchRecord('accented', 'Fictívöl'),
      searchRecord('same-b', 'Fictivol'),
      searchRecord('same-a', 'Fictivol'),
      searchRecord('matched', 'Brand Fictional', {
        ingredients: ['Imaginary Compound'],
        atcCodes: ['SYN-A10BC02'],
        manufacturerNames: ['Fictional Laboratories'],
      }),
      searchRecord('cim-exact', 'Fictivol 500 mg', {
        cim: presentField('FICT-CIM-5001'),
      }),
      searchRecord('cim-prefix', 'Placebex 250 mg', {
        cim: presentField('FICT-CIM-5002'),
      }),
      searchRecord('exact-cim', 'Omega Brand', {
        cim: presentField('W12345'),
      }),
      searchRecord('prefix-cim-a', 'Alpha Brand', {
        cim: presentField('W12345001'),
      }),
      searchRecord('prefix-cim-b', 'Zeta Brand', {
        cim: presentField('W12345002'),
      }),
      searchRecord('partial-text', 'Ultra W12345 Plus'),
      ...Array.from({ length: 55 }, (_, index) =>
        searchRecord(
          `bulk-${index.toString().padStart(2, '0')}`,
          'BulkFictivol',
        ),
      ),
    ];

    const fullIndex = createMedicationSearchIndex(records);
    const slimIndex = createSlimMedicationSearchIndex(
      records.map(toMedicationSearchIndexEntry),
    );

    expect(slimIndex.size).toBe(fullIndex.size);

    const queries = [
      'FICTIVOL',
      'compound',
      'laborator',
      'syn-a10',
      'a10',
      '  fict-cim-5001  ',
      'fict-cim-500',
      '500',
      '5001',
      'w12345',
      'bulkfictivol',
      '   \n  ',
    ];

    for (const query of queries) {
      const fullPage = searchMedicationIndex(fullIndex, query);
      const slimPage = searchSlimMedicationIndex(slimIndex, query);

      expect(slimPage.total).toBe(fullPage.total);
      expect(slimPage.truncated).toBe(fullPage.truncated);
      expect(slimPage.matches).toEqual(
        fullPage.matches.map((match) => ({
          productId: match.record.product.id,
          rank: match.rank,
        })),
      );
    }
  });
});
