import { expect, it } from 'vitest';
import { presentField } from '@intermed/domain';
import { product as makeProduct } from '../../../../tests/domain/builders';
import type { MedicationSearchMatch } from '@intermed/domain';
import { createDisambiguatedSearchResults } from './search-disambiguation';

function candidate(
  sourceProductId: string,
  overrides: Parameters<typeof makeProduct>[2] = {},
  ingredientNames: readonly string[] = ['Fictivolinum'],
): MedicationSearchMatch {
  return {
    record: {
      product: makeProduct(sourceProductId, 'Fictivol', overrides),
      ingredientNames,
      atcCodes: [],
      dosageFormName: 'fictional tablet',
      manufacturerNames: ['Synthetica Laboratories'],
    },
    rank: 'exact',
  };
}

it('uses sorted verbatim ingredients to distinguish otherwise matching candidates', () => {
  const rows = createDisambiguatedSearchResults([
    candidate('SP-INGREDIENT-A', {}, ['Zetium', 'Fictivolinum']),
    candidate('SP-INGREDIENT-B', {}, ['Placebexium', 'Fictivolinum']),
  ]);

  expect(rows.map((row) => row.ingredients)).toEqual([
    'Fictivolinum, Zetium',
    'Fictivolinum, Placebexium',
  ]);
  expect(rows.every((row) => !row.sourceProductIdSuffix)).toBe(true);
});

it('shows pack and CIM without adding identity suffixes when they distinguish rows', () => {
  const rows = createDisambiguatedSearchResults([
    candidate('SP-PACK-10', {
      presentationOrPackDescription: presentField('10 tablets'),
      cim: presentField('CIM-10'),
    }),
    candidate('SP-PACK-100', {
      presentationOrPackDescription: presentField('100 tablets'),
      cim: presentField('CIM-100'),
    }),
  ]);

  expect(rows.map((row) => [row.pack, row.cim])).toEqual([
    ['10 tablets', 'CIM-10'],
    ['100 tablets', 'CIM-100'],
  ]);
  expect(rows.every((row) => !row.sourceProductIdSuffix)).toBe(true);
});

it('adds source product ids when every visible source field collides', () => {
  const rows = createDisambiguatedSearchResults([
    candidate('SP-SAME-A'),
    candidate('SP-SAME-B'),
  ]);

  expect(rows.map((row) => row.sourceProductIdSuffix)).toEqual([
    'SP-SAME-A',
    'SP-SAME-B',
  ]);
});

it('adds product ids when source product ids also collide', () => {
  const rows = createDisambiguatedSearchResults([
    candidate('SP-SAME', { id: makeProduct('PRODUCT-A', 'Fictivol').id }),
    candidate('SP-SAME', { id: makeProduct('PRODUCT-B', 'Fictivol').id }),
  ]);

  expect(rows.map((row) => row.sourceProductIdSuffix)).toEqual([
    'SP-SAME',
    'SP-SAME',
  ]);
  expect(rows.map((row) => row.productIdSuffix)).toEqual([
    makeProduct('PRODUCT-A', 'Fictivol').id,
    makeProduct('PRODUCT-B', 'Fictivol').id,
  ]);
});

it('builds concise summaries and aria-labels without repeating Not provided by source', () => {
  const [active, unresolved] = createDisambiguatedSearchResults([
    candidate('SP-ACTIVE', {
      strengthText: presentField('500 mg'),
      route: presentField('oral-fictional'),
      cim: presentField('FICT-CIM-0001'),
    }),
    {
      record: {
        product: makeProduct('SP-VACANTOL', 'Vacantol', {
          status: 'unresolved',
        }),
        ingredientNames: [],
        atcCodes: [],
        dosageFormName: null,
        manufacturerNames: [],
      },
      rank: 'prefix',
    },
  ]);

  expect(active?.summary).toBe('Fictivolinum · 500 mg · fictional tablet');
  expect(active?.warning).toBeNull();
  expect(active?.promotedFields).toEqual([]);
  expect(active?.meta).toContain('Synthetica Laboratories');
  expect(active?.meta).toContain('2 source fields: Not provided by source');
  expect(active?.meta).not.toContain('Present in local dataset');
  expect(active?.ariaLabel.length).toBeLessThan(140);
  expect(active?.ariaLabel).not.toContain('Not provided by source');

  expect(unresolved?.summary).toBeNull();
  expect(unresolved?.warning).toBe(
    'Active ingredient, strength, and dosage form: Not provided by source',
  );
  expect(unresolved?.meta).toBe(
    '5 source fields not provided · Full details on product page',
  );
  expect(unresolved?.ariaLabel).toContain('Unresolved product record');
  expect(
    unresolved?.ariaLabel.match(/Not provided by source/gi)?.length ?? 0,
  ).toBe(1);
});

it('promotes only the differing secondary field when summary fields collide', () => {
  const rows = createDisambiguatedSearchResults([
    candidate('SP-PACK-10', {
      strengthText: presentField('500 mg'),
      route: presentField('oral'),
      presentationOrPackDescription: presentField('10 tablets'),
    }),
    candidate('SP-PACK-100', {
      strengthText: presentField('500 mg'),
      route: presentField('oral'),
      presentationOrPackDescription: presentField('100 tablets'),
    }),
  ]);

  expect(rows[0]?.promotedFields).toEqual([
    { key: 'pack', label: 'Pack', value: '10 tablets' },
  ]);
  expect(rows[1]?.promotedFields).toEqual([
    { key: 'pack', label: 'Pack', value: '100 tablets' },
  ]);
  expect(rows[0]?.meta).not.toContain('Route:');
  expect(rows[0]?.ariaLabel).toContain('Pack: 10 tablets');
  expect(rows[1]?.ariaLabel).toContain('Pack: 100 tablets');
});

it('promotes CIM when the active query matches the product CIM code', () => {
  const [row] = createDisambiguatedSearchResults(
    [candidate('SP-CIM', { cim: presentField('FICT-CIM-0001') })],
    'fict-cim',
  );

  expect(row?.promotedFields).toEqual([
    { key: 'cim', label: 'CIM', value: 'FICT-CIM-0001' },
  ]);
  expect(row?.meta).toContain('CIM: FICT-CIM-0001');
});
