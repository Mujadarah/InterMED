import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Evaluation } from '../../apps/web/src/presentation/InteractionsPage';
import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import {
  buildSyntheticCatalogueBundle,
  createLocalDatasetStore,
  createMemoryEventBus,
  SYNTHETIC_DATASET,
  SYNTHETIC_DEFAULT_PRODUCTS,
} from '@intermed/local-store';
import {
  checkInteractions,
  coverageLabel,
} from '../../apps/web/src/application/interaction-checker';

it('expands combinations, distinguishes duplicate exposure and reports gaps separately from no record', async () => {
  const store = createLocalDatasetStore({
    name: crypto.randomUUID(),
    dataset: SYNTHETIC_DATASET,
    events: createMemoryEventBus(),
    lockStrategy: 'marker',
  });
  try {
    const bundle = await buildSyntheticCatalogueBundle({
      label: 'checker',
      products: [
        ...SYNTHETIC_DEFAULT_PRODUCTS,
        {
          key: 'SP-OTHER',
          name: 'Other fixture',
          ingredientKeys: ['AI-PLACEBEXIUM'],
        },
      ],
    });
    await store.updates.stageAndActivate(bundle.manifest, bundle.text);
    const ids = Object.values(bundle.productIds);
    const result = await checkInteractions(
      () => store.openReader(),
      bundle.generationId,
      ids,
    );
    expect(result.evaluation.duplicateExposure).toHaveLength(1);
    expect(result.evaluation.evaluatedIngredientIds).toHaveLength(4);
    expect(result.evaluation.evaluatedPairCoverage).toHaveLength(6);
    expect(result.evaluation.interactions).toHaveLength(1);
    const labels = result.evaluation.evaluatedPairCoverage.map(coverageLabel);
    expect(labels).toContain('No record in the evaluated synthetic source');
    expect(labels).toContain('Not evaluated');
    const covered = result.evaluation.evaluatedPairCoverage.find(
      (entry) => entry.status === 'covered-no-record',
    )!;
    expect(coverageLabel({ ...covered, stale: true })).toBe('Not evaluated');
    expect(coverageLabel({ ...covered, sourceVersion: 'unknown' })).toBe(
      'Not evaluated',
    );
    const terms = ['fixture-band-a', 'fixture-band-b'].map((severity, i) => ({
      severity,
      sourceId: covered.sourceId!,
      sourceVersion: 'v' + i,
      providerId: covered.providerId!,
    }));
    const html = renderToStaticMarkup(
      createElement(Evaluation, {
        data: {
          ...result,
          evaluation: {
            ...result.evaluation,
            disagreements: [
              {
                pair: covered.pair,
                reasons: ['severity-terms-differ'],
                severityTerms: terms,
              },
            ],
          },
        },
      }),
    );
    expect(html).toContain('Conflicting source terms');
    for (const term of terms)
      expect(html).toContain(
        [term.sourceId, term.sourceVersion, term.severity].join(' · '),
      );
    expect(labels.join(' ')).not.toMatch(/safe/i);
    expect(result.evaluation.coverageComplete).toBe(false);
    await expect(
      checkInteractions(() => store.openReader(), 'wrong-generation', ids),
    ).rejects.toThrow();
    const reader = (await store.openReader())!;
    await expect(
      checkInteractions(
        async () => ({
          ...reader,
          generation: { ...reader.generation, synthetic: false },
        }),
        bundle.generationId,
        ids,
      ),
    ).rejects.toThrow();
  } finally {
    store.close();
  }
});
