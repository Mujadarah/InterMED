import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { createMedicationSearchService } from '../../apps/web/src/application/medication-search';
import { bundle, testStore } from '../../packages/local-store/src/test-support';

it('serves cold first search on a newly staged v2 generation without invoking searchIndexEntries', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const state = store.getState();
  if (state.status !== 'ready') throw new Error('Expected ready state');

  let spiedSearchIndexEntries: ReturnType<typeof vi.spyOn> | undefined;
  const service = createMedicationSearchService({
    activeGenerationId: () => state.generation.generationId,
    openReader: async () => {
      const opened = await store.openReader();
      if (opened) {
        spiedSearchIndexEntries = vi.spyOn(opened, 'searchIndexEntries');
      }
      return opened;
    },
  });

  try {
    const page = await service.search('fictivol');
    expect(page.total).toBe(1);
    expect(page.results[0]?.record.product.commercialName).toBe(
      'Fictivol alpha',
    );
    expect(page.indexedProductCount).toBe(2);
    expect(spiedSearchIndexEntries).toBeDefined();
    expect(spiedSearchIndexEntries).not.toHaveBeenCalled();
  } finally {
    store.close();
  }
});
