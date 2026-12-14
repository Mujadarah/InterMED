import { afterEach, expect, it, vi } from 'vitest';
import {
  toMedicationSearchIndexEntry,
  type DatasetStateSource,
  type DatasetUpdateState,
  type GenerationReader,
  type MedicationProductId,
  type MedicationSearchIndexEntry,
  type MedicationSearchRecord,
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

it('reuses one in-flight cold index build across rapid typing aborts', async () => {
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

  const queries = ['f', 'fi', 'fic', 'fict', 'fictivol'] as const;
  const priorSearches: Promise<unknown>[] = [];
  let activeController: AbortController | null = null;
  let finalSearch: ReturnType<typeof service.search> | null = null;

  for (let index = 0; index < queries.length; index += 1) {
    activeController?.abort();
    activeController = new AbortController();
    const request = service.search(queries[index]!, activeController.signal);
    if (index < queries.length - 1) {
      priorSearches.push(request);
      if (index === 0)
        await vi.waitFor(() =>
          expect(searchIndexEntries).toHaveBeenCalledOnce(),
        );
    } else {
      finalSearch = request;
    }
  }

  for (const prior of priorSearches) {
    await expect(prior).rejects.toMatchObject({ name: 'AbortError' });
  }

  readCompletion.finish?.([toMedicationSearchIndexEntry(doc)]);
  await expect(finalSearch!).resolves.toMatchObject({
    generationId: 'generation-a',
    total: 1,
    truncated: false,
  });
  expect(openReader).toHaveBeenCalledOnce();
  expect(searchIndexEntries).toHaveBeenCalledOnce();
  expect(release).not.toHaveBeenCalled();
});

it('produces identical results, ranks, total, and truncation between interrupted cold typing and a clean search', async () => {
  const fixtures: MedicationSearchRecord[] = Array.from(
    { length: 65 },
    (_, index) => {
      const suffix = index.toString().padStart(3, '0');
      const name =
        index < 55 ? `Fictivol Forte ${suffix}` : `Placebex Depot ${suffix}`;
      return searchDocument(`SP-SYN-${suffix}`, name);
    },
  );
  const entries = fixtures.map(toMedicationSearchIndexEntry);

  const cleanService = createMedicationSearchService({
    activeGenerationId: () => 'generation-a',
    openReader: vi.fn(async () => reader('generation-a', fixtures, vi.fn())),
  });
  const cleanResult = await cleanService.search('fictivol');

  const readCompletion: {
    finish?: (value: readonly MedicationSearchIndexEntry[]) => void;
  } = {};
  const searchIndexEntries = vi.fn(
    () =>
      new Promise<readonly MedicationSearchIndexEntry[]>((resolve) => {
        readCompletion.finish = resolve;
      }),
  );
  const openReader = vi.fn(async () =>
    reader('generation-a', fixtures, vi.fn(), { searchIndexEntries }),
  );
  const interruptedService = createMedicationSearchService({
    activeGenerationId: () => 'generation-a',
    openReader,
  });

  const controller1 = new AbortController();
  const first = interruptedService.search('f', controller1.signal);
  await vi.waitFor(() => expect(searchIndexEntries).toHaveBeenCalledOnce());
  controller1.abort();
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });

  const controller2 = new AbortController();
  const second = interruptedService.search('fict', controller2.signal);
  controller2.abort();
  await expect(second).rejects.toMatchObject({ name: 'AbortError' });

  const final = interruptedService.search('fictivol');
  readCompletion.finish?.(entries);
  const interruptedResult = await final;

  expect(openReader).toHaveBeenCalledOnce();
  expect(searchIndexEntries).toHaveBeenCalledOnce();
  expect(interruptedResult.total).toBe(cleanResult.total);
  expect(interruptedResult.truncated).toBe(cleanResult.truncated);
  expect(interruptedResult.truncated).toBe(true);
  expect(interruptedResult.results).toEqual(cleanResult.results);
  expect(
    interruptedResult.results.map((match) => ({
      productId: match.record.product.id,
      rank: match.rank,
    })),
  ).toEqual(
    cleanResult.results.map((match) => ({
      productId: match.record.product.id,
      rank: match.rank,
    })),
  );
});

it('aborts an in-flight build and releases its reader pin without leaks when datasetState changes or clears', async () => {
  const docA = searchDocument('SP-GEN-A', 'Fictivol Alpha');
  const docB = searchDocument('SP-GEN-B', 'Fictivol Beta');
  const readCompletionA: {
    finish?: (entries: readonly MedicationSearchIndexEntry[]) => void;
  } = {};
  const searchIndexEntriesA = vi.fn(
    () =>
      new Promise<readonly MedicationSearchIndexEntry[]>((resolve) => {
        readCompletionA.finish = resolve;
      }),
  );
  const releaseA = vi.fn();
  const releaseB = vi.fn();
  let currentGenerationId: string | null = 'generation-a';
  const dataset = stateSource({ status: 'opening' });
  const openReader = vi.fn(async () => {
    if (currentGenerationId === 'generation-a')
      return reader('generation-a', [docA], releaseA, {
        searchIndexEntries: searchIndexEntriesA,
      });
    if (currentGenerationId === 'generation-b')
      return reader('generation-b', [docB], releaseB);
    return null;
  });
  const service = createMedicationSearchService({
    activeGenerationId: () => currentGenerationId,
    openReader,
    datasetState: dataset.source,
  });

  const controllerA = new AbortController();
  const searchA = service.search('fictivol', controllerA.signal);
  await vi.waitFor(() => expect(searchIndexEntriesA).toHaveBeenCalledOnce());

  // Even after the caller aborts, changing generation must abort the in-flight build and release its pin.
  controllerA.abort();
  await expect(searchA).rejects.toMatchObject({ name: 'AbortError' });

  currentGenerationId = 'generation-b';
  dataset.set({ status: 'opening' });

  readCompletionA.finish?.([toMedicationSearchIndexEntry(docA)]);
  await vi.waitFor(() => expect(releaseA).toHaveBeenCalledOnce());

  const resultB = await service.search('fictivol');
  expect(resultB.generationId).toBe('generation-b');
  expect(
    resultB.results.map((match) => match.record.product.commercialName),
  ).toEqual(['Fictivol Beta']);
  expect(releaseB).not.toHaveBeenCalled();

  // Clearing the dataset releases generation B's pin.
  currentGenerationId = null;
  dataset.set({ status: 'never-downloaded' });
  expect(releaseB).toHaveBeenCalledOnce();
});

it('evicts the cached index and releases its reader pin after idleEvictionMs when all callers abort', async () => {
  vi.useFakeTimers();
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
    idleEvictionMs: 1_000,
  });

  const controller = new AbortController();
  const abortedSearch = service.search('fictivol', controller.signal);
  await vi.waitFor(() => expect(searchIndexEntries).toHaveBeenCalledOnce());

  controller.abort();
  await expect(abortedSearch).rejects.toMatchObject({ name: 'AbortError' });

  // Build completes with no active waiters; it caches and schedules idle eviction.
  readCompletion.finish?.([toMedicationSearchIndexEntry(doc)]);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(release).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1_000);
  expect(release).toHaveBeenCalledOnce();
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
