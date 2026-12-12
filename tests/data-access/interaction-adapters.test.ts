import { describe, expect, it, vi } from 'vitest';
import {
  createOfflineSnapshotInteractionProvider,
  createOnlineProxyInteractionProvider,
  createUnavailableInteractionProvider,
  syntheticMedicationFixture,
  validateCatalogueSource,
  type OfflineInteractionSnapshot,
  type ReviewedIngredientCrosswalk,
} from '@intermed/data-access';
import {
  canonicalPair,
  deriveStableId,
  evaluateInteractions,
  type ActiveIngredientId,
  type DataSourceId,
  type DatasetVersionId,
} from '@intermed/domain';

function idOf<K extends 'DataSource' | 'DatasetVersion' | 'ActiveIngredient'>(
  kind: K,
  source: string,
  key: string,
) {
  const result = deriveStableId(kind, source, key);
  if (!result.ok) throw new Error(`Invalid id for ${kind}`);
  return result.id;
}

const SOURCE_ID: DataSourceId = idOf(
  'DataSource',
  'licensed-ddi-provider',
  'licensed-ddi-provider',
);
const DATASET_VERSION_ID: DatasetVersionId = idOf(
  'DatasetVersion',
  'anmdmr-nomenclator',
  '2026.06',
);
const ING_WARFARIN: ActiveIngredientId = idOf(
  'ActiveIngredient',
  'anmdmr-nomenclator',
  'warfarin',
);
const ING_ASPIRIN: ActiveIngredientId = idOf(
  'ActiveIngredient',
  'anmdmr-nomenclator',
  'aspirin',
);
const ING_UNMAPPED: ActiveIngredientId = idOf(
  'ActiveIngredient',
  'anmdmr-nomenclator',
  'unmapped-dci',
);

const REVIEWED_CROSSWALK: readonly ReviewedIngredientCrosswalk[] = [
  {
    ingredientId: ING_WARFARIN,
    providerIngredientId: 'prov:warfarin',
    mappingVersion: '1.0.0',
    reviewStatus: 'reviewed',
  },
  {
    ingredientId: ING_ASPIRIN,
    providerIngredientId: 'prov:aspirin',
    mappingVersion: '1.0.0',
    reviewStatus: 'reviewed',
  },
];

function offlineSnapshot(
  overrides: Partial<OfflineInteractionSnapshot> = {},
): OfflineInteractionSnapshot {
  return {
    providerId: 'offline-licensed-ddi',
    sourceId: SOURCE_ID,
    sourceVersion: '2026.06',
    rightsStatus: 'permitted',
    permissionExpiresAt: '2027-06-01T00:00:00.000Z',
    retrievedAt: '2026-06-01T00:00:00.000Z',
    coveredProviderIngredientIds: ['prov:warfarin', 'prov:aspirin'],
    records: [
      {
        id: 'ddi_warfarin_aspirin',
        ingredientAId: ING_WARFARIN,
        ingredientBId: ING_ASPIRIN,
        severity: 'Major',
        clinicalEffect: 'Increased risk of bleeding',
        mechanism: 'Additive antiplatelet and anticoagulant effect',
        evidenceLevel: 'Established',
        contextLimitations: [],
        evidenceIds: ['ev_1'],
        sourceId: SOURCE_ID,
        sourceVersion: '2026.06',
        datasetVersionId: DATASET_VERSION_ID,
        lastUpdated: '2026-06-01T00:00:00.000Z',
        recordStatus: 'current',
        updateHistory: [],
      },
    ],
    evidence: [
      {
        id: 'ev_1',
        interactionId: 'ddi_warfarin_aspirin',
        sourceId: SOURCE_ID,
        title: 'Anticoagulant-antiplatelet bleeding risk review',
        evidenceLevel: 'Established',
        sourceVersion: '2026.06',
        retrievedAt: '2026-06-01T00:00:00.000Z',
        reviewStatus: 'reviewed',
      },
    ],
    ...overrides,
  };
}

describe('validateCatalogueSource', () => {
  it('validates synthetic fixtures through the generalized catalogue validator', () => {
    const result = validateCatalogueSource(syntheticMedicationFixture);
    expect(result.ok).toBe(true);
  });

  it('rejects production datasets whose regulatory documents include cachedContentReference without permitted cache rights', () => {
    const prodFixture = {
      ...syntheticMedicationFixture,
      synthetic: false,
      dataSource: {
        ...syntheticMedicationFixture.dataSource,
        rightsStatus: 'granted' as const,
        allowedUses: [
          'server-storage',
          'transformation',
          'display',
          'redistribution',
          'offline-cache',
        ],
      },
      atcCodes: syntheticMedicationFixture.atcCodes.map((atc) => ({
        ...atc,
        codeSystem: 'who-atc' as const,
        illustrative: false,
      })),
      regulatoryDocuments: syntheticMedicationFixture.regulatoryDocuments.map(
        (doc, index) =>
          index === 0
            ? {
                ...doc,
                cacheRightsStatus: 'prohibited' as const,
                cachedContentReference: {
                  status: 'present' as const,
                  value: 'cached://pdf/1',
                },
              }
            : doc,
      ),
    };
    const result = validateCatalogueSource(prodFixture);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.issues.some((i) =>
          i.message.includes('cacheRightsStatus=permitted'),
        ),
      ).toBe(true);
    }
  });
});

describe('Phase 1 unavailable interaction provider', () => {
  it('reports honest unavailable status without blocking', async () => {
    const provider = createUnavailableInteractionProvider();
    expect(provider.describe().rightsStatus).toBe('not-permitted');
    const result = await provider.evaluate({
      ingredientIds: [ING_WARFARIN, ING_ASPIRIN],
      pairs: [canonicalPair(ING_WARFARIN, ING_ASPIRIN)],
      context: { requiredContextLimitations: [] },
      datasetVersionId: DATASET_VERSION_ID,
      online: true,
    });
    expect(result.status).toBe('unavailable');
    expect(result.reason).toBe('no-approved-provider');
    expect(result.records).toEqual([]);
  });
});

describe('Phase 2 offline-licensed snapshot interaction provider', () => {
  it('evaluates reviewed crosswalk pairs offline and preserves native severity and evidence', async () => {
    const provider = createOfflineSnapshotInteractionProvider({
      snapshot: offlineSnapshot(),
      crosswalk: REVIEWED_CROSSWALK,
      now: () => '2026-06-15T00:00:00.000Z',
    });
    expect(provider.describe().availability).toBe('offline-licensed');
    expect(provider.describe().rightsStatus).toBe('permitted');

    const pair = canonicalPair(ING_WARFARIN, ING_ASPIRIN);
    const unmappedPair = canonicalPair(ING_WARFARIN, ING_UNMAPPED);
    const result = await provider.evaluate({
      ingredientIds: [ING_WARFARIN, ING_ASPIRIN, ING_UNMAPPED],
      pairs: [pair, unmappedPair],
      context: { requiredContextLimitations: [] },
      datasetVersionId: DATASET_VERSION_ID,
      online: false,
    });

    expect(result.status).toBe('available');
    expect(result.records).toHaveLength(1);
    expect(result.records[0]?.severity).toBe('Major');
    expect(result.evidence).toHaveLength(1);
    expect(result.pairCoverage).toEqual([
      expect.objectContaining({ pair, status: 'reported' }),
      expect.objectContaining({
        pair: unmappedPair,
        status: 'not-covered',
        reason: 'unmapped-ingredient',
      }),
    ]);
  });

  it('refuses evaluation when snapshot permission has expired', async () => {
    const provider = createOfflineSnapshotInteractionProvider({
      snapshot: offlineSnapshot({
        permissionExpiresAt: '2026-06-01T00:00:00.000Z',
      }),
      crosswalk: REVIEWED_CROSSWALK,
      now: () => '2026-06-15T00:00:00.000Z',
    });
    expect(provider.describe().rightsStatus).toBe('not-permitted');
    const result = await provider.evaluate({
      ingredientIds: [ING_WARFARIN, ING_ASPIRIN],
      pairs: [canonicalPair(ING_WARFARIN, ING_ASPIRIN)],
      context: { requiredContextLimitations: [] },
      datasetVersionId: DATASET_VERSION_ID,
      online: false,
    });
    expect(result.status).toBe('unavailable');
    expect(result.reason).toBe('rights-not-permitted');
  });
});

describe('Phase 2 online-only proxy interaction provider', () => {
  it('rejects non-HTTPS or credential-bearing proxy URLs', () => {
    for (const proxyEndpoint of [
      'http://proxy.intermed.ro/interactions',
      'https://user:secret@proxy.intermed.ro/interactions',
    ]) {
      expect(() =>
        createOnlineProxyInteractionProvider({
          providerId: 'online-ddi',
          sourceId: SOURCE_ID,
          sourceVersion: '2026.06',
          rightsStatus: 'permitted',
          proxyEndpoint,
          crosswalk: REVIEWED_CROSSWALK,
          fetchLike: vi.fn(),
        }),
      ).toThrow();
    }
  });

  it('returns unavailable when offline without issuing a network request', async () => {
    const fetchLike = vi.fn();
    const provider = createOnlineProxyInteractionProvider({
      providerId: 'online-ddi',
      sourceId: SOURCE_ID,
      sourceVersion: '2026.06',
      rightsStatus: 'permitted',
      proxyEndpoint: 'https://proxy.intermed.ro/v1/interactions',
      crosswalk: REVIEWED_CROSSWALK,
      fetchLike,
    });

    const result = await provider.evaluate({
      ingredientIds: [ING_WARFARIN, ING_ASPIRIN],
      pairs: [canonicalPair(ING_WARFARIN, ING_ASPIRIN)],
      context: { requiredContextLimitations: [] },
      datasetVersionId: DATASET_VERSION_ID,
      online: false,
    });

    expect(result.status).toBe('unavailable');
    expect(result.reason).toBe('online-required');
    expect(fetchLike).not.toHaveBeenCalled();
  });

  it('sends Cache-Control: no-store and cache: no-store and fails closed on malformed proxy responses', async () => {
    const fetchLike = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ unexpected: true }),
    });
    const provider = createOnlineProxyInteractionProvider({
      providerId: 'online-ddi',
      sourceId: SOURCE_ID,
      sourceVersion: '2026.06',
      rightsStatus: 'permitted',
      proxyEndpoint: 'https://proxy.intermed.ro/v1/interactions',
      crosswalk: REVIEWED_CROSSWALK,
      fetchLike,
    });

    const result = await provider.evaluate({
      ingredientIds: [ING_WARFARIN, ING_ASPIRIN],
      pairs: [canonicalPair(ING_WARFARIN, ING_ASPIRIN)],
      context: { requiredContextLimitations: [] },
      datasetVersionId: DATASET_VERSION_ID,
      online: true,
    });

    expect(fetchLike).toHaveBeenCalledWith(
      'https://proxy.intermed.ro/v1/interactions',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        headers: expect.objectContaining({
          'Cache-Control': 'no-store',
        }),
      }),
    );
    expect(result.status).toBe('unavailable');
    expect(result.reason).toBe('invalid-proxy-response');
  });

  it('integrates with domain evaluateInteractions for honest unavailable handling', async () => {
    const validated = validateCatalogueSource(syntheticMedicationFixture);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const evaluation = await evaluateInteractions(
      {
        snapshot: validated.snapshot,
        datasetVersionId: validated.snapshot.datasetVersions[0]!.id,
        productIds: validated.snapshot.products.slice(0, 2).map((p) => p.id),
      },
      createUnavailableInteractionProvider(),
      { online: true },
    );
    expect(evaluation.status).toBe('unavailable');
  });
});
