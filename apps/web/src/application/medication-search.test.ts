import { afterEach, expect, it, vi } from 'vitest';
import {
  toMedicationSearchIndexEntry,
  type DatasetStateSource,
  type DatasetUpdateState,
  type GenerationReader,
  type MedicationProductId,
  type MedicationSearchIndexEntry,
  type MedicationSearchRecord,
  type SlimMedicationSearchPage,
} from '@intermed/domain';
import { product } from '../../../../tests/domain/builders';
import { createMedicationSearchService } from './medication-search';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function searchDocument(
  key = 'SP-FICTIVOL',
  name = 'Fictivol',
): MedicationSearchRecord {
  return {
    product: product(key, name),
    ingredientNames: ['Fictivolinum'],
    atcCodes: ['SYN-SP-FICTIVOL'],
    dosageFormName: 'fictional tablet',
    manufacturerNames: ['Synthetica Laboratories'],
  };
}

function reader(
  generationId: string,
  documents: readonly MedicationSearchRecord[],
  release: () => void,
  options: {
    readonly searchIndexEntries?: () => Promise<
      readonly MedicationSearchIndexEntry[]
    >;
    readonly searchRecordsByIds?: (
      ids: readonly MedicationProductId[],
    ) => Promise<readonly MedicationSearchRecord[]>;
  } = {},
): GenerationReader {
  const byId = new Map(documents.map((doc) => [doc.product.id, doc]));
  const searchIndexEntries =
    options.searchIndexEntries ??
    vi.fn(async () => documents.map(toMedicationSearchIndexEntry));
  const searchRecordsByIds =
    options.searchRecordsByIds ??
    vi.fn(async (ids: readonly MedicationProductId[]) =>
      ids.flatMap((id) => {
        const record = byId.get(id);
        return record ? [record] : [];
      }),
    );
  return {
    generationId,
    searchIndexEntries,
    searchRecordsByIds,
    release,
  } as unknown as GenerationReader;
}

function stateSource(initial: DatasetUpdateState) {
  let current = initial;
  const listeners = new Set<() => void>();
  const source: DatasetStateSource = {
    getState: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    set(next: DatasetUpdateState) {
      current = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

it('reads slim entries once per pinned generation, hydrates matches, and reuses the in-memory index', async () => {
  const release = vi.fn();
  const doc = searchDocument();
  const searchIndexEntries = vi.fn(async () => [
    toMedicationSearchIndexEntry(doc),
  ]);
  const searchRecordsByIds = vi.fn(async () => [doc]);
  const openReader = vi.fn(async () =>
    reader('generation-a', [doc], release, {
      searchIndexEntries,
      searchRecordsByIds,
    }),
  );
  const service = createMedicationSearchService({
    activeGenerationId: () => 'generation-a',
    openReader,
  });

  const first = await service.search('fictivol');
  const second = await service.search('fictivolinum');

  expect(
    first.results.map((match) => match.record.product.commercialName),
  ).toEqual(['Fictivol']);
  expect(second.total).toBe(1);
  expect(first.indexedProductCount).toBe(1);
  expect(openReader).toHaveBeenCalledOnce();
  expect(searchIndexEntries).toHaveBeenCalledOnce();
  expect(searchRecordsByIds).toHaveBeenCalledOnce();
  expect(release).not.toHaveBeenCalled();
});

it('does not return an apparently complete page when hydration omits an indexed match', async () => {
  const doc = searchDocument();
  const searchRecordsByIds = vi.fn(async () => []);
  const service = createMedicationSearchService({
    activeGenerationId: () => 'generation-a',
    openReader: vi.fn(async () =>
      reader('generation-a', [doc], vi.fn(), { searchRecordsByIds }),
    ),
  });

  await expect(service.search('fictivol')).rejects.toMatchObject({
    name: 'MedicationSearchUnavailableError',
  });
});

it('does not touch local storage for a query that normalizes to empty', async () => {
  const openReader = vi.fn(async () => null);
  const service = createMedicationSearchService({
    activeGenerationId: () => null,
    openReader,
  });

  const page = await service.search('  \n  ');

  expect(page.total).toBe(0);
  expect(page.generationId).toBeNull();
  expect(openReader).not.toHaveBeenCalled();
});

it('aborts cold index build and releases reader when the sole caller aborts', async () => {
  const doc = searchDocument();
  const readCompletion: {
    finish?: (entries: readonly MedicationSearchIndexEntry[]) => void;
  } = {};
  const searchIndexEntries = vi.fn(
    () =>
      new Promise<readonly MedicationSearchIndexEntry[]>((resolve) => {
        readCompletion.finish = resolve;
      }),
  );
  const release = vi.fn();
  const openReader = vi.fn(async () =>
    reader('generation-a', [doc], release, { searchIndexEntries }),
  );
  const service = createMedicationSearchService({
    activeGenerationId: () => 'generation-a',
    openReader,
  });
  const controller = new AbortController();
  const staleSearch = service.search('old query', controller.signal);
  await vi.waitFor(() => expect(searchIndexEntries).toHaveBeenCalledOnce());

  controller.abort();
  await expect(staleSearch).rejects.toMatchObject({ name: 'AbortError' });

  readCompletion.finish?.([toMedicationSearchIndexEntry(doc)]);
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());

  // Because the aborted build was not cached, a subsequent search starts fresh.
  const nextSearch = service.search('fictivol');
  await vi.waitFor(() => expect(searchIndexEntries).toHaveBeenCalledTimes(2));
  readCompletion.finish?.([toMedicationSearchIndexEntry(doc)]);
  await expect(nextSearch).resolves.toMatchObject({ total: 1 });
  expect(openReader).toHaveBeenCalledTimes(2);
});

it('keeps a shared build running when one of two callers aborts', async () => {
  const doc = searchDocument();
  const readCompletion: {
    finish?: (entries: readonly MedicationSearchIndexEntry[]) => void;
  } = {};
  const searchIndexEntries = vi.fn(
    () =>
      new Promise<readonly MedicationSearchIndexEntry[]>((resolve) => {
        readCompletion.finish = resolve;
      }),
  );
  const release = vi.fn();
  const openReader = vi.fn(async () =>
    reader('generation-a', [doc], release, { searchIndexEntries }),
  );
  const service = createMedicationSearchService({
    activeGenerationId: () => 'generation-a',
    openReader,
  });

  const controllerA = new AbortController();
  const controllerB = new AbortController();
  const searchA = service.search('fictivol', controllerA.signal);
  const searchB = service.search('fictivolinum', controllerB.signal);
  await vi.waitFor(() => expect(searchIndexEntries).toHaveBeenCalledOnce());

  controllerA.abort();
  await expect(searchA).rejects.toMatchObject({ name: 'AbortError' });

  readCompletion.finish?.([toMedicationSearchIndexEntry(doc)]);
  await expect(searchB).resolves.toMatchObject({ total: 1 });
  expect(openReader).toHaveBeenCalledOnce();
  expect(release).not.toHaveBeenCalled();
});

it('evicts the cached index and releases its reader when datasetState clears or changes generation', async () => {
  const doc = searchDocument();
  const releaseA = vi.fn();
  const releaseB = vi.fn();
  let currentGenerationId: string | null = 'generation-a';
  const dataset = stateSource({ status: 'never-downloaded' });
  const openReader = vi.fn(async () => {
    if (currentGenerationId === 'generation-a')
      return reader('generation-a', [doc], releaseA);
    if (currentGenerationId === 'generation-b')
      return reader('generation-b', [doc], releaseB);
    return null;
  });
  const service = createMedicationSearchService({
    activeGenerationId: () => currentGenerationId,
    openReader,
    datasetState: dataset.source,
  });

  await expect(service.search('fictivol')).resolves.toMatchObject({ total: 1 });
  expect(releaseA).not.toHaveBeenCalled();

  // Transition activeGenerationId to null (e.g. local data cleared).
  currentGenerationId = null;
  dataset.set({ status: 'never-downloaded' });
  expect(releaseA).toHaveBeenCalledOnce();

  // Transition to a new generation rebuilds from scratch.
  currentGenerationId = 'generation-b';
  dataset.set({ status: 'opening' });
  await expect(service.search('fictivol')).resolves.toMatchObject({
    generationId: 'generation-b',
    total: 1,
  });
  expect(openReader).toHaveBeenCalledTimes(2);
  expect(releaseB).not.toHaveBeenCalled();
});

it('evicts the cached index and releases its reader after the idle timeout', async () => {
  vi.useFakeTimers();
  const doc = searchDocument();
  const release = vi.fn();
  const openReader = vi.fn(async () => reader('generation-a', [doc], release));
  const service = createMedicationSearchService({
    activeGenerationId: () => 'generation-a',
    openReader,
    idleEvictionMs: 1_000,
  });

  await service.search('fictivol');
  expect(release).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1_000);
  expect(release).toHaveBeenCalledOnce();

  // Next search rebuilds the index cleanly.
  await service.search('fictivol');
  expect(openReader).toHaveBeenCalledTimes(2);
});

it('refuses a reader if the active generation changes before it is pinned', async () => {
  let activeGenerationId = 'generation-a';
  const release = vi.fn();
  const openReader = vi.fn(async () => {
    activeGenerationId = 'generation-b';
    return reader('generation-a', [searchDocument()], release);
  });
  const service = createMedicationSearchService({
    activeGenerationId: () => activeGenerationId,
    openReader,
  });

  await expect(service.search('fictivol')).rejects.toThrow(
    'The active medication dataset changed during search. Try again.',
  );
  expect(release).toHaveBeenCalledOnce();
});

it('uses searchPersistedIndex on cold first search without calling searchIndexEntries', async () => {
  const release = vi.fn();
  const doc = searchDocument();
  const searchIndexEntries = vi.fn(async () => [
    toMedicationSearchIndexEntry(doc),
  ]);
  const searchPersistedIndex = vi.fn(
    async (): Promise<SlimMedicationSearchPage | null> => ({
      matches: [{ productId: doc.product.id, rank: 'exact' }],
      total: 1,
      truncated: false,
    }),
  );
  const service = createMedicationSearchService({
    activeGenerationId: () => 'v2-persisted-gen',
    openReader: vi.fn(async () => ({
      ...reader('v2-persisted-gen', [doc], release, { searchIndexEntries }),
      generation: {
        recordCounts: { products: 2 },
      } as unknown as GenerationReader['generation'],
      searchPersistedIndex,
    })),
  });

  const page = await service.search('fictivol');
  expect(page.total).toBe(1);
  expect(page.results[0]?.record.product.commercialName).toBe('Fictivol');
  expect(page.indexedProductCount).toBe(2);
  expect(searchPersistedIndex).toHaveBeenCalledOnce();
  expect(searchIndexEntries).not.toHaveBeenCalled();
});

it('falls back to searchIndexEntries when searchPersistedIndex returns null for legacy generations', async () => {
  const release = vi.fn();
  const doc = searchDocument();
  const searchIndexEntries = vi.fn(async () => [
    toMedicationSearchIndexEntry(doc),
  ]);
  const searchPersistedIndex = vi.fn(
    async (): Promise<SlimMedicationSearchPage | null> => null,
  );
  const service = createMedicationSearchService({
    activeGenerationId: () => 'legacy-v1-gen',
    openReader: vi.fn(async () => ({
      ...reader('legacy-v1-gen', [doc], release, { searchIndexEntries }),
      searchPersistedIndex,
    })),
  });

  const first = await service.search('fictivol');
  const second = await service.search('fictivolinum');

  expect(first.total).toBe(1);
  expect(second.total).toBe(1);
  expect(searchPersistedIndex).toHaveBeenCalledOnce();
  expect(searchIndexEntries).toHaveBeenCalledOnce();
});
