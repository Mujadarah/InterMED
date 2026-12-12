import { describe, expect, it, vi } from 'vitest';
import {
  deriveStableId,
  MISSING,
  presentField,
  type ActiveIngredient,
  type ActiveIngredientId,
  type DataSourceId,
  type DatasetVersionId,
  type GenerationReader,
  type LocalDatasetGeneration,
  type MedicationIngredient,
  type MedicationProduct,
  type MedicationProductId,
} from '@intermed/domain';
import {
  createSyntheticInteractionProvider,
  SYNTHETIC_INTERACTION_PROVIDER_ID,
  SYNTHETIC_INTERACTION_PROVIDER_NAME,
  syntheticInteractionProvider,
} from '@intermed/data-access';
import {
  createInteractionCheckService,
  MAX_INTERACTION_ITEMS,
} from './interactions';

const SOURCE_KEY = 'source.synthetic';
const SOURCE_ID = mustId('DataSource', 'intermed', SOURCE_KEY);
const GENERATION_ID = mustId('DatasetVersion', SOURCE_KEY, 'synthetic-v1');
const INSTANT = '2026-10-06T00:00:00.000Z';

function mustId<
  K extends
    | 'DataSource'
    | 'DatasetVersion'
    | 'MedicationProduct'
    | 'ActiveIngredient'
    | 'MedicationIngredient',
>(kind: K, source: string, key: string) {
  const result = deriveStableId(kind, source, key);
  if (!result.ok) throw new Error(`Invalid id: ${kind} ${key}`);
  return result.id;
}

const generation: LocalDatasetGeneration = {
  generationId: GENERATION_ID,
  dataset: 'synthetic-medication-catalogue',
  version: 'synthetic-v1',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: [SOURCE_ID],
  publishedAt: INSTANT,
  importedAt: INSTANT,
  downloadedAt: '2026-10-10T00:00:00.000Z',
  checksum: 'syn-checksum',
  coverage: 'Synthetic test catalogue.',
  recordCounts: { products: 3 },
  synthetic: true,
};

function makeIngredient(
  key: string,
  name: string,
  reviewStatus: 'reviewed' | 'unreviewed' = 'reviewed',
): ActiveIngredient {
  return {
    id: mustId('ActiveIngredient', SOURCE_KEY, key),
    preferredName: name,
    originalNames: [name],
    dci: presentField(name),
    saltOrForm: MISSING,
    synonyms: [],
    externalMappings: [
      {
        sourceId: SOURCE_ID as DataSourceId,
        sourceIngredientId: `MAP-${key}`,
        mappingVersion: 'synthetic-1',
        reviewStatus,
      },
    ],
    sourceId: SOURCE_ID as DataSourceId,
    sourceVersion: 'synthetic-1',
    datasetVersionId: GENERATION_ID as DatasetVersionId,
    sourceRecordKey: key,
  };
}

function makeProduct(key: string, name: string): MedicationProduct {
  return {
    id: mustId('MedicationProduct', SOURCE_KEY, key),
    sourceId: SOURCE_ID as DataSourceId,
    sourceProductId: key,
    cim: MISSING,
    commercialName: name,
    originalDciText: MISSING,
    strengthText: presentField('500 mg'),
    dosageFormId: MISSING,
    route: presentField('oral-fictional'),
    atcCodeIds: [],
    manufacturerIds: [],
    marketingAuthorizationHolderId: MISSING,
    authorizationNumber: MISSING,
    authorizationDate: MISSING,
    authorizationStatus: MISSING,
    presentationOrPackDescription: MISSING,
    regulatoryDocumentIds: [],
    sourceVersion: 'synthetic-1',
    datasetVersionId: GENERATION_ID as DatasetVersionId,
    firstSeenAt: INSTANT,
    lastSeenAt: INSTANT,
    status: 'active',
  };
}

function makeJoin(
  key: string,
  productId: MedicationProductId,
  ingredient: ActiveIngredient | null,
  mappingStatus: 'confirmed' | 'unresolved' = 'confirmed',
): MedicationIngredient {
  return {
    id: mustId('MedicationIngredient', SOURCE_KEY, key),
    productId,
    ingredientId: ingredient ? presentField(ingredient.id) : MISSING,
    sourceIngredientText: ingredient?.preferredName ?? 'Unresolved substance',
    strengthValue: MISSING,
    strengthValueNormalized: MISSING,
    strengthUnit: MISSING,
    denominatorValue: MISSING,
    denominatorValueNormalized: MISSING,
    denominatorUnit: MISSING,
    strengthOriginalText: MISSING,
    mappingStatus,
    mappingVersion: 'synthetic-1',
    sourceId: SOURCE_ID as DataSourceId,
    datasetVersionId: GENERATION_ID as DatasetVersionId,
    sourceRecordKey: key,
  };
}

function createFixtureReader(options?: {
  readonly reviewStatus?: 'reviewed' | 'unreviewed';
  readonly extraIngredients?: readonly ActiveIngredient[];
}) {
  const reviewStatus = options?.reviewStatus ?? 'reviewed';
  const ingFict = makeIngredient(
    'AI-FICTIVOLINUM',
    'Fictivolinum',
    reviewStatus,
  );
  const ingPlacebex = makeIngredient(
    'AI-PLACEBEXIUM',
    'Placebexium',
    reviewStatus,
  );
  const ingSynth = makeIngredient(
    'AI-SYNTHETINUM',
    'Synthetinum',
    reviewStatus,
  );
  const ingFictovol = makeIngredient('AI-FICTOVOL', 'Fictovolol', reviewStatus);
  const ingQuantix = makeIngredient('AI-QUANTIX', 'Quantixium', reviewStatus);
  const ingUnitox = makeIngredient('AI-UNITOX', 'Unitoxinum', reviewStatus);

  const prodFictivol = makeProduct('SP-FICTIVOL', 'Fictivol 500 mg');
  const prodPlacebex = makeProduct('SP-PLACEBEX', 'Placebex Combo');
  const prodFictivolDup = makeProduct('SP-FICTIVOL-DUP', 'Fictivol Forte');
  const prodQuantix = makeProduct('SP-QUANTIX', 'Quantix');
  const prodUnitox = makeProduct('SP-UNITOX', 'Unitox');
  const prodUnresolved = makeProduct('SP-VACANTOL', 'Vacantol');

  const products = new Map<MedicationProductId, MedicationProduct>([
    [prodFictivol.id, prodFictivol],
    [prodPlacebex.id, prodPlacebex],
    [prodFictivolDup.id, prodFictivolDup],
    [prodQuantix.id, prodQuantix],
    [prodUnitox.id, prodUnitox],
    [prodUnresolved.id, prodUnresolved],
  ]);

  const allIngredients = [
    ingFict,
    ingPlacebex,
    ingSynth,
    ingFictovol,
    ingQuantix,
    ingUnitox,
    ...(options?.extraIngredients ?? []),
  ];
  const ingredients = new Map<ActiveIngredientId, ActiveIngredient>(
    allIngredients.map((item) => [item.id, item]),
  );

  const joinsByProduct = new Map<
    MedicationProductId,
    readonly MedicationIngredient[]
  >([
    [prodFictivol.id, [makeJoin('MI-1', prodFictivol.id, ingFict)]],
    [
      prodPlacebex.id,
      [
        makeJoin('MI-2A', prodPlacebex.id, ingPlacebex),
        makeJoin('MI-2B', prodPlacebex.id, ingSynth),
        makeJoin('MI-2C', prodPlacebex.id, ingFictovol),
      ],
    ],
    [prodFictivolDup.id, [makeJoin('MI-3', prodFictivolDup.id, ingFict)]],
    [prodQuantix.id, [makeJoin('MI-4', prodQuantix.id, ingQuantix)]],
    [prodUnitox.id, [makeJoin('MI-5', prodUnitox.id, ingUnitox)]],
    [
      prodUnresolved.id,
      [makeJoin('MI-6', prodUnresolved.id, null, 'unresolved')],
    ],
  ]);

  const release = vi.fn();
  const reader: GenerationReader = {
    generationId: GENERATION_ID,
    generation,
    product: async (id) => products.get(id) ?? null,
    ingredient: async (id) => ingredients.get(id) ?? null,
    productIngredients: async (id) => joinsByProduct.get(id) ?? [],
    productDetail: async () => null,
    productsByNamePrefix: async () => [...products.values()],
    ingredientsByDciPrefix: async () => [...ingredients.values()],
    productsByAtcCode: async () => [],
    productIds: async () => [...products.keys()],
    searchRecords: async () => [],
    release,
  };

  return {
    reader,
    release,
    products: {
      prodFictivol,
      prodPlacebex,
      prodFictivolDup,
      prodQuantix,
      prodUnitox,
      prodUnresolved,
    },
    ingredients: {
      ingFict,
      ingPlacebex,
      ingSynth,
      ingFictovol,
      ingQuantix,
      ingUnitox,
    },
  };
}

describe('createInteractionCheckService', () => {
  it('manages ephemeral in-memory session selection up to the 40-item limit', () => {
    const fixture = createFixtureReader();
    const service = createInteractionCheckService({
      activeGenerationId: () => GENERATION_ID,
      openReader: async () => fixture.reader,
      provider: syntheticInteractionProvider,
      providerDisplayName: SYNTHETIC_INTERACTION_PROVIDER_NAME,
      synthetic: true,
      clinicallyApproved: false,
    });
    const listener = vi.fn();
    const unsubscribe = service.subscribeSelection(listener);

    expect(service.providerInfo()?.descriptor.providerId).toBe(
      SYNTHETIC_INTERACTION_PROVIDER_ID,
    );
    expect(service.providerInfo()?.synthetic).toBe(true);
    expect(service.providerInfo()?.clinicallyApproved).toBe(false);

    expect(
      service.addProduct({
        productId: fixture.products.prodFictivol.id,
        label: 'Fictivol 500 mg',
        datasetVersionId: GENERATION_ID,
      }),
    ).toEqual({ status: 'added', count: 1 });
    expect(
      service.addProduct({
        productId: fixture.products.prodFictivol.id,
        label: 'Fictivol 500 mg',
        datasetVersionId: GENERATION_ID,
      }),
    ).toEqual({ status: 'already-selected', count: 1 });
    expect(listener).toHaveBeenCalledTimes(1);

    for (let i = 1; i < MAX_INTERACTION_ITEMS; i += 1) {
      const id = mustId('ActiveIngredient', SOURCE_KEY, `AI-CAP-${i}`);
      expect(
        service.addIngredient({
          ingredientId: id,
          label: `Substance ${i}`,
          datasetVersionId: GENERATION_ID,
        }),
      ).toEqual({ status: 'added', count: i + 1 });
    }
    expect(
      service.addIngredient({
        ingredientId: mustId('ActiveIngredient', SOURCE_KEY, 'AI-CAP-OVER'),
        label: 'Overflow',
        datasetVersionId: GENERATION_ID,
      }),
    ).toEqual({ status: 'limit-reached', count: MAX_INTERACTION_ITEMS });

    service.removeItem('product', fixture.products.prodFictivol.id);
    expect(service.getSelection()).toHaveLength(MAX_INTERACTION_ITEMS - 1);
    service.clearSelection();
    expect(service.getSelection()).toHaveLength(0);
    unsubscribe();
  });

  it('expands combination products and reports synthetic interactions with provenance', async () => {
    const fixture = createFixtureReader();
    const service = createInteractionCheckService({
      activeGenerationId: () => GENERATION_ID,
      openReader: async () => fixture.reader,
      provider: syntheticInteractionProvider,
      providerDisplayName: SYNTHETIC_INTERACTION_PROVIDER_NAME,
      synthetic: true,
      clinicallyApproved: false,
      now: () => '2026-10-12T00:00:00.000Z',
    });

    service.addProduct({
      productId: fixture.products.prodFictivol.id,
      label: fixture.products.prodFictivol.commercialName,
      datasetVersionId: GENERATION_ID,
    });
    service.addProduct({
      productId: fixture.products.prodPlacebex.id,
      label: fixture.products.prodPlacebex.commercialName,
      datasetVersionId: GENERATION_ID,
    });

    const outcome = await service.evaluate({ online: true });
    expect(outcome.kind).toBe('evaluated');
    if (outcome.kind !== 'evaluated') return;

    expect(outcome.evaluation.status).toBe('reported');
    expect(outcome.evaluation.coverageComplete).toBe(true);
    expect(outcome.evaluation.evaluatedIngredientIds).toHaveLength(4);
    expect(outcome.evaluation.evaluatedPairCoverage).toHaveLength(6);
    expect(outcome.evaluation.interactions).toHaveLength(2);
    expect(
      outcome.evaluation.selectedProductToIngredientMappings.find(
        (m) => m.productId === fixture.products.prodPlacebex.id,
      )?.ingredientIds,
    ).toHaveLength(3);
    expect(fixture.release).toHaveBeenCalledOnce();
  });

  it('flags duplicate ingredient exposure separately and returns no-reported-record for covered pairs without findings', async () => {
    const fixture = createFixtureReader();
    const service = createInteractionCheckService({
      activeGenerationId: () => GENERATION_ID,
      openReader: async () => fixture.reader,
      provider: syntheticInteractionProvider,
      providerDisplayName: SYNTHETIC_INTERACTION_PROVIDER_NAME,
      synthetic: true,
      clinicallyApproved: false,
    });

    service.addProduct({
      productId: fixture.products.prodQuantix.id,
      label: fixture.products.prodQuantix.commercialName,
      datasetVersionId: GENERATION_ID,
    });
    service.addProduct({
      productId: fixture.products.prodUnitox.id,
      label: fixture.products.prodUnitox.commercialName,
      datasetVersionId: GENERATION_ID,
    });
    service.addIngredient({
      ingredientId: fixture.ingredients.ingQuantix.id,
      label: fixture.ingredients.ingQuantix.preferredName,
      datasetVersionId: GENERATION_ID,
    });

    const outcome = await service.evaluate({ online: true });
    expect(outcome.kind).toBe('evaluated');
    if (outcome.kind !== 'evaluated') return;

    expect(outcome.evaluation.status).toBe('no-reported-record');
    expect(outcome.evaluation.coverageComplete).toBe(true);
    expect(outcome.evaluation.duplicateExposure).toEqual([
      {
        ingredientId: fixture.ingredients.ingQuantix.id,
        productIds: [fixture.products.prodQuantix.id],
        directInput: true,
      },
    ]);
  });

  it('returns explicit incomplete state without silent truncation when pair limit is exceeded', async () => {
    const fixture = createFixtureReader();
    const service = createInteractionCheckService({
      activeGenerationId: () => GENERATION_ID,
      openReader: async () => fixture.reader,
      provider: syntheticInteractionProvider,
      providerDisplayName: SYNTHETIC_INTERACTION_PROVIDER_NAME,
      synthetic: true,
      clinicallyApproved: false,
      maxPairs: 2,
    });

    service.addProduct({
      productId: fixture.products.prodFictivol.id,
      label: fixture.products.prodFictivol.commercialName,
      datasetVersionId: GENERATION_ID,
    });
    service.addProduct({
      productId: fixture.products.prodPlacebex.id,
      label: fixture.products.prodPlacebex.commercialName,
      datasetVersionId: GENERATION_ID,
    });

    const outcome = await service.evaluate({ online: true });
    expect(outcome.kind).toBe('evaluated');
    if (outcome.kind !== 'evaluated') return;

    expect(outcome.evaluation.status).toBe('incomplete');
    expect(outcome.evaluation.coverageComplete).toBe(false);
    expect(outcome.evaluation.incompleteReasons).toContain(
      'pair-limit-exceeded',
    );
    expect(outcome.evaluation.pairLimit).toEqual({
      status: 'too-many-pairs',
      ingredientCount: 4,
      pairCount: 6,
      maxPairs: 2,
      pairs: [],
    });
  });

  it('returns unavailable when an online-only provider is evaluated offline', async () => {
    const fixture = createFixtureReader();
    const onlineOnlyProvider = createSyntheticInteractionProvider({
      availability: 'online-only',
    });
    const service = createInteractionCheckService({
      activeGenerationId: () => GENERATION_ID,
      openReader: async () => fixture.reader,
      provider: onlineOnlyProvider,
      providerDisplayName: SYNTHETIC_INTERACTION_PROVIDER_NAME,
      synthetic: true,
      clinicallyApproved: false,
    });

    service.addProduct({
      productId: fixture.products.prodFictivol.id,
      label: fixture.products.prodFictivol.commercialName,
      datasetVersionId: GENERATION_ID,
    });
    service.addProduct({
      productId: fixture.products.prodQuantix.id,
      label: fixture.products.prodQuantix.commercialName,
      datasetVersionId: GENERATION_ID,
    });

    const outcome = await service.evaluate({ online: false });
    expect(outcome.kind).toBe('evaluated');
    if (outcome.kind !== 'evaluated') return;

    expect(outcome.evaluation.status).toBe('unavailable');
    expect(outcome.evaluation.unavailableReason).toBe('online-required');
  });
});
