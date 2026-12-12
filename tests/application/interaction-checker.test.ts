import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  canonicalPair,
  deriveStableId,
  type ActiveIngredientId,
  type DataSourceId,
} from '@intermed/domain';
import {
  buildSyntheticCatalogueBundle,
  createLocalDatasetStore,
  createMemoryEventBus,
  SYNTHETIC_DATASET,
} from '@intermed/local-store';
import { createSyntheticInteractionProvider } from '@intermed/data-access';
import { createInteractionCheckerService } from '../../apps/web/src/application/interaction-checker';

function mustId<K extends 'DataSource' | 'ActiveIngredient'>(
  kind: K,
  source: string,
  key: string,
) {
  const result = deriveStableId(kind, source, key);
  if (!result.ok) throw new Error(`Invalid id ${kind}:${key}`);
  return result.id;
}

describe('createInteractionCheckerService', () => {
  it('expands combination products, reports duplicate exposure, reported interactions, and covered-no-record pairs', async () => {
    const store = createLocalDatasetStore({
      name: `interaction-checker-${crypto.randomUUID()}`,
      dataset: SYNTHETIC_DATASET,
      events: createMemoryEventBus(),
      lockStrategy: 'marker',
    });
    try {
      const bundle = await buildSyntheticCatalogueBundle({
        label: 'ddi-test',
        ingredients: [
          { key: 'AI-WARFARIN', name: 'Warfarin' },
          { key: 'AI-AMOXICILLIN', name: 'Amoxicillin' },
          { key: 'AI-CLAVULANIC', name: 'Clavulanic acid' },
        ],
        products: [
          {
            key: 'SP-WARFARIN',
            name: 'Warfarin Sodium',
            ingredientKeys: ['AI-WARFARIN'],
          },
          {
            key: 'SP-COAMOX',
            name: 'Co-Amoxiclav',
            ingredientKeys: ['AI-AMOXICILLIN', 'AI-CLAVULANIC'],
          },
          {
            key: 'SP-AMOX',
            name: 'Amoxicillin',
            ingredientKeys: ['AI-AMOXICILLIN'],
          },
        ],
      });
      await store.updates.stageAndActivate(bundle.manifest, bundle.text);

      const provider = createSyntheticInteractionProvider({
        now: () => '2026-10-09T00:00:00.000Z',
      });
      const checker = createInteractionCheckerService({
        activeGenerationId: () => {
          const s = store.getState();
          return 'generation' in s
            ? (s.generation?.generationId ?? null)
            : null;
        },
        openReader: () => store.openReader(),
        provider,
        now: () => '2026-10-09T00:00:00.000Z',
      });

      const status = checker.getProviderStatus();
      expect(status).toMatchObject({
        status: 'available',
        providerId: 'synthetic-ddi-local',
        sourceVersion: 'Synthetic DDI Fixture v1.0',
        rightsStatus: 'permitted',
        synthetic: true,
        clinicalReleaseApproved: false,
      });

      const outcome = await checker.evaluate({
        productIds: [
          bundle.productIds['SP-WARFARIN']!,
          bundle.productIds['SP-COAMOX']!,
          bundle.productIds['SP-AMOX']!,
        ],
        online: false,
      });

      expect(outcome.status).toBe('ready');
      if (outcome.status !== 'ready') return;
      expect(outcome.evaluation.status).toBe('reported');
      expect(outcome.evaluation.evaluatedIngredientIds).toHaveLength(3);
      expect(outcome.evaluation.duplicateExposure).toHaveLength(1);
      expect(outcome.evaluation.interactions).toHaveLength(1);
      expect(outcome.evaluation.interactions[0]?.severity).toBe('Major');
      expect(
        outcome.evaluation.evaluatedPairCoverage.filter(
          (entry) => entry.status === 'covered-no-record',
        ),
      ).toHaveLength(2);
    } finally {
      store.close();
    }
  });

  async function withEdgeTestStore(
    run: (ctx: {
      activeId: () => string | null;
      openReader: () => ReturnType<
        ReturnType<typeof createLocalDatasetStore>['openReader']
      >;
      productIds: readonly [
        ReturnType<typeof buildSyntheticCatalogueBundle> extends Promise<
          infer B
        >
          ? B extends { productIds: Record<string, infer P> }
            ? P
            : never
          : never,
        ReturnType<typeof buildSyntheticCatalogueBundle> extends Promise<
          infer B
        >
          ? B extends { productIds: Record<string, infer P> }
            ? P
            : never
          : never,
      ];
    }) => Promise<void>,
  ) {
    const store = createLocalDatasetStore({
      name: `interaction-checker-edge-${crypto.randomUUID()}`,
      dataset: SYNTHETIC_DATASET,
      events: createMemoryEventBus(),
      lockStrategy: 'marker',
    });
    try {
      const bundle = await buildSyntheticCatalogueBundle({
        label: 'ddi-edge',
      });
      await store.updates.stageAndActivate(bundle.manifest, bundle.text);
      const activeId = () => {
        const s = store.getState();
        return 'generation' in s ? (s.generation?.generationId ?? null) : null;
      };
      await run({
        activeId,
        openReader: () => store.openReader(),
        productIds: [
          bundle.productIds['SP-FICTIVOL']!,
          bundle.productIds['SP-PLACEBEX']!,
        ],
      });
    } finally {
      store.close();
    }
  }

  it('reports pair-limit errors without silent truncation and surfaces provider disagreements', async () => {
    await withEdgeTestStore(async ({ activeId, openReader, productIds }) => {
      const primary = createSyntheticInteractionProvider({
        now: () => '2026-10-09T00:00:00.000Z',
      });
      const ingA = mustId(
        'ActiveIngredient',
        'source.synthetic',
        'AI-FICTIVOLINUM',
      ) as ActiveIngredientId;
      const ingB = mustId(
        'ActiveIngredient',
        'source.synthetic',
        'AI-PLACEBEXIUM',
      ) as ActiveIngredientId;
      const secondary = createSyntheticInteractionProvider({
        providerId: 'synthetic-ddi-secondary',
        sourceId: mustId(
          'DataSource',
          'intermed',
          'source.synthetic.ddi.secondary',
        ) as DataSourceId,
        sourceVersion: 'Synthetic Secondary v2.0',
        rules: [
          {
            id: 'syn-sec-1',
            pair: canonicalPair(ingA, ingB),
            severity: 'Moderate',
            clinicalEffect: 'Secondary severity differs.',
            lastUpdated: '2026-10-08T00:00:00.000Z',
            evidenceTitle: 'Secondary ref',
          },
        ],
      });

      const checker = createInteractionCheckerService({
        activeGenerationId: activeId,
        openReader,
        provider: primary,
        secondaryProviders: [secondary],
      });

      // Pair limit exceeded (4 unique ingredients = 6 pairs, limit = 2)
      const limited = await checker.evaluate({
        productIds: [...productIds],
        online: false,
        maxPairs: 2,
      });
      expect(limited.status).toBe('ready');
      if (limited.status === 'ready') {
        expect(limited.evaluation.status).toBe('incomplete');
        expect(limited.evaluation.pairLimit).toMatchObject({
          status: 'too-many-pairs',
          pairCount: 6,
          maxPairs: 2,
        });
      }

      // Disagreement surfaced across primary and secondary providers
      const disagreed = await checker.evaluate({
        productIds: [...productIds],
        online: false,
      });
      expect(disagreed.status).toBe('ready');
      if (disagreed.status === 'ready') {
        expect(disagreed.disagreements).toHaveLength(1);
        expect(disagreed.disagreements[0]?.reasons).toEqual([
          'severity-terms-differ',
        ]);
      }
    });
  });

  it('reports online-only providers as unavailable while offline', async () => {
    await withEdgeTestStore(async ({ activeId, openReader, productIds }) => {
      const onlineOnlyChecker = createInteractionCheckerService({
        activeGenerationId: activeId,
        openReader,
        provider: createSyntheticInteractionProvider({
          availability: 'online-only',
        }),
      });
      const offline = await onlineOnlyChecker.evaluate({
        productIds: [...productIds],
        online: false,
      });
      expect(offline.status).toBe('ready');
      if (offline.status === 'ready') {
        expect(offline.evaluation.status).toBe('unavailable');
        expect(offline.evaluation.unavailableReason).toBe('online-required');
      }
    });
  });
});
