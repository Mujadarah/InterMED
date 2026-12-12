import { describe, expect, it, vi } from 'vitest';
import {
  MISSING,
  deriveStableId,
  presentField,
  unknownField,
  type ActiveIngredientId,
  type AtcCodeId,
  type DataSourceId,
  type DatasetVersionId,
  type DosageFormId,
  type ManufacturerId,
  type MarketingAuthorizationHolderId,
  type MedicationCatalogueSnapshot,
  type MedicationIngredient,
  type MedicationIngredientId,
  type MedicationProduct,
  type MedicationProductId,
  type RegulatoryDocumentId,
  type UnitField,
} from '@intermed/domain';
import {
  diffProducts,
  type LargeRemovalThresholds,
} from '../../packages/importer/src/diff';

function mustId<K extends Parameters<typeof deriveStableId>[0]>(
  kind: K,
  sourceId: string,
  key: string,
) {
  const result = deriveStableId(kind, sourceId, key);
  if (!result.ok) throw new Error(`Failed to derive ${kind} id for ${key}`);
  return result.id;
}

const SOURCE_KEY = 'source.fictivol';
const SOURCE_ID: DataSourceId = mustId('DataSource', 'intermed', SOURCE_KEY);
const DV_V1: DatasetVersionId = mustId('DatasetVersion', 'intermed', 'v1');
const DV_V2: DatasetVersionId = mustId('DatasetVersion', 'intermed', 'v2');
const DF_TAB: DosageFormId = mustId('DosageForm', SOURCE_KEY, 'DF-TAB');
const DF_CAP: DosageFormId = mustId('DosageForm', SOURCE_KEY, 'DF-CAP');
const ATC_1: AtcCodeId = mustId('AtcCode', SOURCE_KEY, 'N02BE01');
const ATC_2: AtcCodeId = mustId('AtcCode', SOURCE_KEY, 'N02BA01');
const MF_1: ManufacturerId = mustId('Manufacturer', SOURCE_KEY, 'MF-1');
const MF_2: ManufacturerId = mustId('Manufacturer', SOURCE_KEY, 'MF-2');
const MAH_1: MarketingAuthorizationHolderId = mustId(
  'MarketingAuthorizationHolder',
  SOURCE_KEY,
  'MAH-1',
);
const MAH_2: MarketingAuthorizationHolderId = mustId(
  'MarketingAuthorizationHolder',
  SOURCE_KEY,
  'MAH-2',
);
const RD_1: RegulatoryDocumentId = mustId(
  'RegulatoryDocument',
  SOURCE_KEY,
  'RD-1',
);
const RD_2: RegulatoryDocumentId = mustId(
  'RegulatoryDocument',
  SOURCE_KEY,
  'RD-2',
);
const AI_1: ActiveIngredientId = mustId('ActiveIngredient', SOURCE_KEY, 'AI-1');
const AI_2: ActiveIngredientId = mustId('ActiveIngredient', SOURCE_KEY, 'AI-2');

const DEFAULT_THRESHOLDS: LargeRemovalThresholds = {
  largeRemovalCount: 10,
  largeRemovalPercent: 25,
};

function makeProduct(
  sourceProductId: string,
  overrides: Partial<MedicationProduct> = {},
): MedicationProduct {
  const id: MedicationProductId = mustId(
    'MedicationProduct',
    SOURCE_KEY,
    sourceProductId,
  );
  return {
    id,
    sourceId: SOURCE_ID,
    sourceProductId,
    cim: presentField(`W-${sourceProductId}`),
    commercialName: `Fictivol ${sourceProductId}`,
    originalDciText: presentField('Fictivolinum'),
    strengthText: presentField('500 mg'),
    dosageFormId: presentField(DF_TAB),
    route: presentField('oral'),
    atcCodeIds: [ATC_1],
    manufacturerIds: [MF_1],
    marketingAuthorizationHolderId: presentField(MAH_1),
    authorizationNumber: presentField('AUTH-1'),
    authorizationDate: presentField('2026-01-01'),
    authorizationStatus: presentField('valid'),
    presentationOrPackDescription: presentField('Box x 20'),
    regulatoryDocumentIds: [RD_1],
    sourceVersion: 'v1',
    datasetVersionId: DV_V1,
    firstSeenAt: '2026-01-01T00:00:00Z',
    lastSeenAt: '2026-01-01T00:00:00Z',
    status: 'active',
    ...overrides,
  };
}

function makeJoin(
  productId: MedicationProductId,
  sourceRecordKey: string,
  overrides: Partial<MedicationIngredient> = {},
): MedicationIngredient {
  const id: MedicationIngredientId = mustId(
    'MedicationIngredient',
    SOURCE_KEY,
    sourceRecordKey,
  );
  return {
    id,
    productId,
    ingredientId: presentField(AI_1),
    sourceIngredientText: 'Fictivolinum',
    strengthValue: presentField('500'),
    strengthValueNormalized: presentField('500'),
    strengthUnit: { status: 'present', sourceText: 'mg' },
    denominatorValue: MISSING,
    denominatorValueNormalized: MISSING,
    denominatorUnit: MISSING,
    strengthOriginalText: presentField('500 mg'),
    mappingStatus: 'confirmed',
    mappingVersion: '1',
    sourceId: SOURCE_ID,
    datasetVersionId: DV_V1,
    sourceRecordKey,
    ...overrides,
  };
}

function makeSnapshot(
  products: readonly MedicationProduct[],
  medicationIngredients: readonly MedicationIngredient[] = [],
): MedicationCatalogueSnapshot {
  return {
    dataSources: [],
    datasetVersions: [],
    products,
    activeIngredients: [],
    medicationIngredients,
    atcCodes: [],
    dosageForms: [],
    manufacturers: [],
    marketingAuthorizationHolders: [],
    regulatoryDocuments: [],
  };
}

describe('diffProducts', () => {
  it('treats all candidate products as added when baseline is undefined', () => {
    const p1 = makeProduct('P-1');
    const p2 = makeProduct('P-2');
    const result = diffProducts(
      undefined,
      makeSnapshot([p1, p2], [makeJoin(p1.id, 'J-1')]),
      DEFAULT_THRESHOLDS,
    );
    expect(result).toEqual({
      diff: {
        added: 2,
        changed: 0,
        renamed: 0,
        removed: 0,
        netProducts: 2,
      },
      largeRemovalRequired: false,
    });
  });

  it('classifies added, removed, renamed, changed, and unchanged products accurately', () => {
    const pUnchanged = makeProduct('P-UNCHANGED');
    const pRenamed = makeProduct('P-RENAMED');
    const pChanged = makeProduct('P-CHANGED');
    const pRemoved = makeProduct('P-REMOVED');
    const pAdded = makeProduct('P-ADDED', { datasetVersionId: DV_V2 });

    const baseline = makeSnapshot(
      [pUnchanged, pRenamed, pChanged, pRemoved],
      [
        makeJoin(pUnchanged.id, 'J-U1'),
        makeJoin(pRenamed.id, 'J-R1'),
        makeJoin(pChanged.id, 'J-C1'),
      ],
    );

    const candidate = makeSnapshot(
      [
        makeProduct('P-UNCHANGED', { datasetVersionId: DV_V2 }),
        makeProduct('P-RENAMED', {
          commercialName: 'Fictivol Renamed',
          datasetVersionId: DV_V2,
        }),
        makeProduct('P-CHANGED', {
          strengthText: presentField('1000 mg'),
          datasetVersionId: DV_V2,
        }),
        pAdded,
      ],
      [
        makeJoin(pUnchanged.id, 'J-U1', { datasetVersionId: DV_V2 }),
        makeJoin(pRenamed.id, 'J-R1', { datasetVersionId: DV_V2 }),
        makeJoin(pChanged.id, 'J-C1', { datasetVersionId: DV_V2 }),
      ],
    );

    const result = diffProducts(baseline, candidate, {
      largeRemovalCount: 10,
      largeRemovalPercent: 50,
    });
    expect(result).toEqual({
      diff: {
        added: 1,
        changed: 1,
        renamed: 1,
        removed: 1,
        netProducts: 4,
      },
      largeRemovalRequired: false,
    });
  });

  it('counts a product with both commercialName and semantic or join changes as changed, not renamed', () => {
    const p1 = makeProduct('P-1');
    const p2 = makeProduct('P-2');
    const baseline = makeSnapshot(
      [p1, p2],
      [makeJoin(p1.id, 'J-1'), makeJoin(p2.id, 'J-2')],
    );
    const candidate = makeSnapshot(
      [
        makeProduct('P-1', {
          commercialName: 'New Name 1',
          route: presentField('iv'),
        }),
        makeProduct('P-2', {
          commercialName: 'New Name 2',
        }),
      ],
      [
        makeJoin(p1.id, 'J-1'),
        makeJoin(p2.id, 'J-2', { strengthValue: presentField('750') }),
      ],
    );

    const result = diffProducts(baseline, candidate, DEFAULT_THRESHOLDS);
    expect(result.diff).toEqual({
      added: 0,
      changed: 2,
      renamed: 0,
      removed: 0,
      netProducts: 2,
    });
  });

  it('compares unsorted joins by sourceRecordKey without mutating input arrays', () => {
    const p = makeProduct('P-1');
    const jA = makeJoin(p.id, 'J-A', { sourceIngredientText: 'Alpha' });
    const jB = makeJoin(p.id, 'J-B', { sourceIngredientText: 'Beta' });
    const jC = makeJoin(p.id, 'J-C', { sourceIngredientText: 'Gamma' });

    const baselineJoins = [jC, jA, jB];
    const candidateJoins = [
      { ...jB, datasetVersionId: DV_V2 },
      { ...jC, datasetVersionId: DV_V2 },
      { ...jA, datasetVersionId: DV_V2 },
    ];
    const baselineOrderBefore = baselineJoins.map((j) => j.sourceRecordKey);
    const candidateOrderBefore = candidateJoins.map((j) => j.sourceRecordKey);

    const result = diffProducts(
      makeSnapshot([p], baselineJoins),
      makeSnapshot([{ ...p, datasetVersionId: DV_V2 }], candidateJoins),
      DEFAULT_THRESHOLDS,
    );

    expect(result.diff).toEqual({
      added: 0,
      changed: 0,
      renamed: 0,
      removed: 0,
      netProducts: 1,
    });
    expect(baselineJoins.map((j) => j.sourceRecordKey)).toEqual(
      baselineOrderBefore,
    );
    expect(candidateJoins.map((j) => j.sourceRecordKey)).toEqual(
      candidateOrderBefore,
    );
  });

  it('preserves stable ordering for duplicate sourceRecordKey joins and detects order differences', () => {
    const p = makeProduct('P-1');
    const first = makeJoin(p.id, 'J-DUP', { sourceIngredientText: 'First' });
    const second = makeJoin(p.id, 'J-DUP', { sourceIngredientText: 'Second' });
    const third = makeJoin(p.id, 'J-AAA', { sourceIngredientText: 'Third' });

    const unchanged = diffProducts(
      makeSnapshot([p], [first, third, second]),
      makeSnapshot([p], [third, first, second]),
      DEFAULT_THRESHOLDS,
    );
    expect(unchanged.diff.changed).toBe(0);

    const swapped = diffProducts(
      makeSnapshot([p], [first, third, second]),
      makeSnapshot([p], [second, third, first]),
      DEFAULT_THRESHOLDS,
    );
    expect(swapped.diff.changed).toBe(1);
  });

  it('detects join length mismatches (0 vs 1, 1 vs 2)', () => {
    const p1 = makeProduct('P-1');
    const p2 = makeProduct('P-2');

    const result = diffProducts(
      makeSnapshot([p1, p2], [makeJoin(p2.id, 'J-2A')]),
      makeSnapshot(
        [p1, p2],
        [
          makeJoin(p1.id, 'J-1A'),
          makeJoin(p2.id, 'J-2A'),
          makeJoin(p2.id, 'J-2B'),
        ],
      ),
      DEFAULT_THRESHOLDS,
    );
    expect(result.diff.changed).toBe(2);
  });

  it('detects single-field edits across every semantic MedicationProduct property', () => {
    const base = makeProduct('P-1');
    const altId = mustId('MedicationProduct', SOURCE_KEY, 'P-ALT');

    const mutations: Array<{
      name: string;
      patch: Partial<MedicationProduct>;
      expected: 'changed' | 'renamed' | 'unchanged';
    }> = [
      { name: 'id', patch: { id: altId }, expected: 'changed' },
      {
        name: 'cim (value)',
        patch: { cim: presentField('W-OTHER') },
        expected: 'changed',
      },
      { name: 'cim (missing)', patch: { cim: MISSING }, expected: 'changed' },
      {
        name: 'cim (unknown)',
        patch: { cim: unknownField('source-marked-unknown') },
        expected: 'changed',
      },
      {
        name: 'commercialName',
        patch: { commercialName: 'Fictivol Renamed' },
        expected: 'renamed',
      },
      {
        name: 'originalDciText',
        patch: { originalDciText: presentField('OtherDci') },
        expected: 'changed',
      },
      {
        name: 'strengthText',
        patch: { strengthText: presentField('250 mg') },
        expected: 'changed',
      },
      {
        name: 'dosageFormId',
        patch: { dosageFormId: presentField(DF_CAP) },
        expected: 'changed',
      },
      {
        name: 'route',
        patch: { route: presentField('iv') },
        expected: 'changed',
      },
      {
        name: 'atcCodeIds (element)',
        patch: { atcCodeIds: [ATC_2] },
        expected: 'changed',
      },
      {
        name: 'atcCodeIds (length)',
        patch: { atcCodeIds: [ATC_1, ATC_2] },
        expected: 'changed',
      },
      {
        name: 'manufacturerIds',
        patch: { manufacturerIds: [MF_2] },
        expected: 'changed',
      },
      {
        name: 'marketingAuthorizationHolderId',
        patch: { marketingAuthorizationHolderId: presentField(MAH_2) },
        expected: 'changed',
      },
      {
        name: 'authorizationNumber',
        patch: { authorizationNumber: presentField('AUTH-2') },
        expected: 'changed',
      },
      {
        name: 'authorizationDate',
        patch: { authorizationDate: presentField('2026-06-01') },
        expected: 'changed',
      },
      {
        name: 'authorizationStatus',
        patch: { authorizationStatus: presentField('suspended') },
        expected: 'changed',
      },
      {
        name: 'presentationOrPackDescription',
        patch: { presentationOrPackDescription: presentField('Box x 30') },
        expected: 'changed',
      },
      {
        name: 'regulatoryDocumentIds',
        patch: { regulatoryDocumentIds: [RD_2] },
        expected: 'changed',
      },
      {
        name: 'sourceVersion',
        patch: { sourceVersion: 'v2' },
        expected: 'changed',
      },
      {
        name: 'datasetVersionId',
        patch: { datasetVersionId: DV_V2 },
        expected: 'unchanged',
      },
      {
        name: 'firstSeenAt',
        patch: { firstSeenAt: '2026-02-01T00:00:00Z' },
        expected: 'changed',
      },
      {
        name: 'lastSeenAt',
        patch: { lastSeenAt: '2026-02-01T00:00:00Z' },
        expected: 'changed',
      },
      { name: 'status', patch: { status: 'unresolved' }, expected: 'changed' },
    ];

    for (const { name, patch, expected } of mutations) {
      const result = diffProducts(
        makeSnapshot([base]),
        makeSnapshot([{ ...base, ...patch }]),
        DEFAULT_THRESHOLDS,
      );
      expect(
        {
          field: name,
          changed: result.diff.changed,
          renamed: result.diff.renamed,
        },
        `Unexpected diff for product field ${name}`,
      ).toEqual({
        field: name,
        changed: expected === 'changed' ? 1 : 0,
        renamed: expected === 'renamed' ? 1 : 0,
      });
    }
  });

  it('detects single-field edits across every semantic MedicationIngredient property and UnitField variant', () => {
    const product = makeProduct('P-1');
    const baseJoin = makeJoin(product.id, 'J-1', {
      denominatorValue: unknownField('not-a-decimal'),
      denominatorUnit: {
        status: 'invalid',
        sourceText: 'tabs',
        reason: 'unrecognized-unit',
      },
    });
    const altJoinId = mustId('MedicationIngredient', SOURCE_KEY, 'J-ALT');
    const altSourceId = mustId('DataSource', 'intermed', 'source.other');

    const mutations: Array<{
      name: string;
      patch: Partial<MedicationIngredient>;
      expectedChanged: number;
    }> = [
      { name: 'id', patch: { id: altJoinId }, expectedChanged: 1 },
      {
        name: 'ingredientId',
        patch: { ingredientId: presentField(AI_2) },
        expectedChanged: 1,
      },
      {
        name: 'sourceIngredientText',
        patch: { sourceIngredientText: 'OtherText' },
        expectedChanged: 1,
      },
      {
        name: 'strengthValue',
        patch: { strengthValue: presentField('250') },
        expectedChanged: 1,
      },
      {
        name: 'strengthValueNormalized',
        patch: { strengthValueNormalized: presentField('250.0') },
        expectedChanged: 1,
      },
      {
        name: 'strengthUnit (present sourceText)',
        patch: { strengthUnit: { status: 'present', sourceText: 'g' } },
        expectedChanged: 1,
      },
      {
        name: 'strengthUnit (missing)',
        patch: { strengthUnit: MISSING },
        expectedChanged: 1,
      },
      {
        name: 'strengthUnit (unknown)',
        patch: {
          strengthUnit: { status: 'unknown', reason: 'source-marked-unknown' },
        },
        expectedChanged: 1,
      },
      {
        name: 'denominatorValue (unknown reason)',
        patch: { denominatorValue: unknownField('ambiguous-decimal') },
        expectedChanged: 1,
      },
      {
        name: 'denominatorValueNormalized',
        patch: { denominatorValueNormalized: presentField('5') },
        expectedChanged: 1,
      },
      {
        name: 'denominatorUnit (invalid reason)',
        patch: {
          denominatorUnit: {
            status: 'invalid',
            sourceText: 'tabs',
            reason: 'not-a-unit-token',
          },
        },
        expectedChanged: 1,
      },
      {
        name: 'denominatorUnit (invalid sourceText)',
        patch: {
          denominatorUnit: {
            status: 'invalid',
            sourceText: 'caps',
            reason: 'unrecognized-unit',
          },
        },
        expectedChanged: 1,
      },
      {
        name: 'denominatorUnit (same invalid value)',
        patch: {
          denominatorUnit: {
            status: 'invalid',
            sourceText: 'tabs',
            reason: 'unrecognized-unit',
          } satisfies UnitField,
        },
        expectedChanged: 0,
      },
      {
        name: 'strengthOriginalText',
        patch: { strengthOriginalText: presentField('500mg') },
        expectedChanged: 1,
      },
      {
        name: 'mappingStatus',
        patch: { mappingStatus: 'unresolved' },
        expectedChanged: 1,
      },
      {
        name: 'mappingVersion',
        patch: { mappingVersion: '2' },
        expectedChanged: 1,
      },
      {
        name: 'sourceId',
        patch: { sourceId: altSourceId },
        expectedChanged: 1,
      },
      {
        name: 'datasetVersionId',
        patch: { datasetVersionId: DV_V2 },
        expectedChanged: 0,
      },
      {
        name: 'sourceRecordKey',
        patch: { sourceRecordKey: 'J-2' },
        expectedChanged: 1,
      },
    ];

    for (const { name, patch, expectedChanged } of mutations) {
      const result = diffProducts(
        makeSnapshot([product], [baseJoin]),
        makeSnapshot([product], [{ ...baseJoin, ...patch }]),
        DEFAULT_THRESHOLDS,
      );
      expect(
        { field: name, changed: result.diff.changed },
        `Unexpected diff for ingredient field ${name}`,
      ).toEqual({ field: name, changed: expectedChanged });
    }
  });

  it('evaluates largeRemovalRequired on inclusive count and percentage thresholds', () => {
    const baseline = makeSnapshot([
      makeProduct('P-1'),
      makeProduct('P-2'),
      makeProduct('P-3'),
      makeProduct('P-4'),
    ]);

    // 0 removed -> never large removal even if thresholds are 0
    expect(
      diffProducts(baseline, baseline, {
        largeRemovalCount: 0,
        largeRemovalPercent: 0,
      }).largeRemovalRequired,
    ).toBe(false);

    // 1 of 4 removed (25%): hits inclusive percent threshold 25
    const oneRemoved = makeSnapshot([
      makeProduct('P-1'),
      makeProduct('P-2'),
      makeProduct('P-3'),
    ]);
    expect(
      diffProducts(baseline, oneRemoved, {
        largeRemovalCount: 10,
        largeRemovalPercent: 25,
      }).largeRemovalRequired,
    ).toBe(true);
    expect(
      diffProducts(baseline, oneRemoved, {
        largeRemovalCount: 10,
        largeRemovalPercent: 26,
      }).largeRemovalRequired,
    ).toBe(false);

    // 2 of 4 removed: hits inclusive count threshold 2
    const twoRemoved = makeSnapshot([makeProduct('P-1'), makeProduct('P-2')]);
    expect(
      diffProducts(baseline, twoRemoved, {
        largeRemovalCount: 2,
        largeRemovalPercent: 90,
      }).largeRemovalRequired,
    ).toBe(true);
  });

  it('makes zero Object.keys calls during diffProducts', () => {
    const p1 = makeProduct('P-1');
    const p2 = makeProduct('P-2');
    const baseline = makeSnapshot(
      [p1, p2],
      [
        makeJoin(p1.id, 'J-1B'),
        makeJoin(p1.id, 'J-1A'),
        makeJoin(p2.id, 'J-2A'),
      ],
    );
    const candidate = makeSnapshot(
      [
        makeProduct('P-1', { datasetVersionId: DV_V2 }),
        makeProduct('P-2', {
          commercialName: 'Fictivol Renamed',
          datasetVersionId: DV_V2,
        }),
      ],
      [
        makeJoin(p1.id, 'J-1A', { datasetVersionId: DV_V2 }),
        makeJoin(p1.id, 'J-1B', { datasetVersionId: DV_V2 }),
        makeJoin(p2.id, 'J-2A', { datasetVersionId: DV_V2 }),
      ],
    );

    const spy = vi.spyOn(Object, 'keys');
    try {
      const result = diffProducts(baseline, candidate, DEFAULT_THRESHOLDS);
      expect(result.diff).toEqual({
        added: 0,
        changed: 0,
        renamed: 1,
        removed: 0,
        netProducts: 2,
      });
      expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      spy.mockRestore();
    }
  });
});
