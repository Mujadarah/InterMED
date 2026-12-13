import {
  createSlimMedicationSearchIndex,
  normalizeMedicationSearchQuery,
  searchSlimMedicationIndex,
  type DatasetStateSource,
  type GenerationReader,
  type MedicationProductId,
  type MedicationSearchMatch,
  type MedicationSearchRecord,
  type SlimMedicationSearchIndex,
} from '@intermed/domain';

export const DEFAULT_MEDICATION_SEARCH_IDLE_EVICTION_MS = 5 * 60 * 1000;
const MAX_HYDRATED_RECORD_CACHE = 250;

export interface MedicationSearchResponse {
  readonly generationId: string | null;
  readonly results: readonly MedicationSearchMatch[];
  readonly total: number;
  readonly truncated: boolean;
  readonly indexedProductCount: number;
  readonly indexDurationMilliseconds: number;
  readonly searchDurationMilliseconds: number;
}

export interface MedicationSearchService {
  /** Search the current active generation using a lazily built memory index. */
  search(
    query: string,
    signal?: AbortSignal,
  ): Promise<MedicationSearchResponse>;
}

export interface MedicationSearchDependencies {
  readonly activeGenerationId: () => string | null;
  readonly openReader: () => Promise<GenerationReader | null>;
  /**
   * Optional dataset state source used to evict the cached index immediately
   * when the active generation changes or is cleared.
   */
  readonly datasetState?: DatasetStateSource;
  /**
   * Milliseconds of search inactivity before the cached index is evicted.
   * Defaults to {@link DEFAULT_MEDICATION_SEARCH_IDLE_EVICTION_MS}.
   */
  readonly idleEvictionMs?: number;
}

interface IndexedGeneration {
  readonly generationId: string;
  index: SlimMedicationSearchIndex | null;
  fallbackBuild: Promise<SlimMedicationSearchIndex> | null;
  readonly reader: GenerationReader;
  readonly hydratedCache: Map<MedicationProductId, MedicationSearchRecord>;
  productCount: number;
  indexDurationMilliseconds: number;
}

interface PendingBuild {
  readonly generationId: string;
  readonly controller: AbortController;
  readonly promise: Promise<IndexedGeneration>;
  waiters: number;
}

export class MedicationSearchUnavailableError extends Error {
  constructor() {
    super('No active local medication dataset is available.');
    this.name = 'MedicationSearchUnavailableError';
  }
}

export class MedicationSearchGenerationChangedError extends Error {
  constructor() {
    super('The active medication dataset changed during search. Try again.');
    this.name = 'MedicationSearchGenerationChangedError';
  }
}

function now(): number {
  return globalThis.performance?.now() ?? Date.now();
}

function abortError(): Error {
  const error = new Error('The search request was cancelled.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

/**
 * Build one disposable, slim ID-only in-memory index per active generation and
 * hydrate only the top-50 matched products from the same pinned reader.
 * Evicts the cached index and releases its pin on generation change, dataset
 * clear, or idle timeout.
 */
export function createMedicationSearchService(
  dependencies: MedicationSearchDependencies,
): MedicationSearchService {
  const idleEvictionMs =
    dependencies.idleEvictionMs ?? DEFAULT_MEDICATION_SEARCH_IDLE_EVICTION_MS;
  let cached: IndexedGeneration | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const pending = new Map<string, PendingBuild>();

  function clearIdleTimer(): void {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function evictCached(): void {
    clearIdleTimer();
    if (!cached) return;
    const previous = cached;
    cached = null;
    previous.reader.release();
  }

  function scheduleIdleEviction(): void {
    clearIdleTimer();
    if (!cached || !Number.isFinite(idleEvictionMs) || idleEvictionMs < 0)
      return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      evictCached();
    }, idleEvictionMs);
    if (
      typeof idleTimer === 'object' &&
      idleTimer !== null &&
      'unref' in idleTimer &&
      typeof idleTimer.unref === 'function'
    ) {
      idleTimer.unref();
    }
  }

  if (dependencies.datasetState) {
    dependencies.datasetState.subscribe(() => {
      const current = dependencies.activeGenerationId();
      if (cached && cached.generationId !== current) evictCached();
      for (const [generationId, entry] of pending) {
        if (generationId !== current) {
          pending.delete(generationId);
          entry.controller.abort();
        }
      }
    });
  }

  async function buildIndex(
    generationId: string,
    buildSignal: AbortSignal,
  ): Promise<IndexedGeneration> {
    throwIfAborted(buildSignal);
    const startedAt = now();
    const reader = await dependencies.openReader();
    if (!reader) throw new MedicationSearchUnavailableError();
    let transferred = false;
    try {
      throwIfAborted(buildSignal);
      if (
        reader.generationId !== generationId ||
        dependencies.activeGenerationId() !== generationId
      )
        throw new MedicationSearchGenerationChangedError();

      let index: SlimMedicationSearchIndex | null = null;
      let productCount = reader.generation?.recordCounts?.['products'] ?? 0;
      if (typeof reader.searchPersistedIndex !== 'function') {
        const entries = await reader.searchIndexEntries();
        throwIfAborted(buildSignal);
        index = createSlimMedicationSearchIndex(entries);
        productCount = entries.length;
      }
      const indexDurationMilliseconds = Math.max(0, now() - startedAt);
      throwIfAborted(buildSignal);
      if (dependencies.activeGenerationId() !== generationId)
        throw new MedicationSearchGenerationChangedError();

      evictCached();
      const built: IndexedGeneration = {
        generationId,
        index,
        fallbackBuild: null,
        reader,
        hydratedCache: new Map(),
        productCount,
        indexDurationMilliseconds,
      };
      cached = built;
      transferred = true;
      scheduleIdleEviction();
      return built;
    } finally {
      if (!transferred) reader.release();
    }
  }

  function attachWaiter(
    entry: PendingBuild,
    signal?: AbortSignal,
  ): Promise<IndexedGeneration> {
    if (signal?.aborted) return Promise.reject(abortError());
    entry.waiters += 1;
    let settled = false;

    return new Promise<IndexedGeneration>((resolve, reject) => {
      const onAbort = () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        entry.waiters -= 1;
        if (entry.waiters <= 0) {
          if (pending.get(entry.generationId) === entry)
            pending.delete(entry.generationId);
          entry.controller.abort();
        }
        reject(abortError());
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      entry.promise.then(
        (value) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          entry.waiters -= 1;
          resolve(value);
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          entry.waiters -= 1;
          reject(error);
        },
      );

      if (signal?.aborted) onAbort();
    });
  }

  function indexFor(
    generationId: string,
    signal?: AbortSignal,
  ): Promise<IndexedGeneration> {
    throwIfAborted(signal);
    if (cached?.generationId === generationId) {
      scheduleIdleEviction();
      return Promise.resolve(cached);
    }
    if (cached && cached.generationId !== generationId) evictCached();

    let entry = pending.get(generationId);
    if (!entry) {
      const controller = new AbortController();
      const promise = buildIndex(generationId, controller.signal);
      entry = {
        generationId,
        controller,
        promise,
        waiters: 0,
      };
      pending.set(generationId, entry);
      const currentEntry = entry;
      void promise
        .finally(() => {
          if (pending.get(generationId) === currentEntry)
            pending.delete(generationId);
        })
        .catch(() => undefined);
    }
    return attachWaiter(entry, signal);
  }

  return {
    search: async (query, signal) => {
      throwIfAborted(signal);
      if (!normalizeMedicationSearchQuery(query))
        return {
          generationId: dependencies.activeGenerationId(),
          results: [],
          total: 0,
          truncated: false,
          indexedProductCount: 0,
          indexDurationMilliseconds: 0,
          searchDurationMilliseconds: 0,
        };

      const generationId = dependencies.activeGenerationId();
      if (!generationId) throw new MedicationSearchUnavailableError();
      const built = await indexFor(generationId, signal);
      throwIfAborted(signal);
      if (dependencies.activeGenerationId() !== built.generationId)
        throw new MedicationSearchGenerationChangedError();
      if (cached === built) scheduleIdleEviction();

      const searchStartedAt = now();
      let page =
        built.index === null && built.reader.searchPersistedIndex
          ? await built.reader.searchPersistedIndex(query)
          : null;
      throwIfAborted(signal);
      if (page === null) {
        if (built.index === null) {
          built.fallbackBuild ??= built.reader
            .searchIndexEntries()
            .then((entries) => {
              built.index = createSlimMedicationSearchIndex(entries);
              built.productCount = entries.length;
              return built.index;
            })
            .finally(() => {
              built.fallbackBuild = null;
            });
          await built.fallbackBuild;
          throwIfAborted(signal);
        }
        page = searchSlimMedicationIndex(built.index!, query);
      }
      // A concurrent hydration can evict LRU entries while this query awaits
      // IndexedDB. Keep its already-resolved matches in a request-local map.
      const resolved = new Map<MedicationProductId, MedicationSearchRecord>();
      const missingIds: MedicationProductId[] = [];
      for (const match of page.matches) {
        const cachedRecord = built.hydratedCache.get(match.productId);
        if (cachedRecord) {
          resolved.set(match.productId, cachedRecord);
          // Refresh LRU recency.
          built.hydratedCache.delete(match.productId);
          built.hydratedCache.set(match.productId, cachedRecord);
        } else {
          missingIds.push(match.productId);
        }
      }
      if (missingIds.length > 0) {
        const hydrated = await built.reader.searchRecordsByIds(missingIds);
        for (const record of hydrated) {
          resolved.set(record.product.id, record);
          built.hydratedCache.delete(record.product.id);
          built.hydratedCache.set(record.product.id, record);
        }
        while (built.hydratedCache.size > MAX_HYDRATED_RECORD_CACHE) {
          const oldest = built.hydratedCache.keys().next().value;
          if (oldest === undefined) break;
          built.hydratedCache.delete(oldest);
        }
      }
      const searchDurationMilliseconds = Math.max(0, now() - searchStartedAt);
      throwIfAborted(signal);
      if (dependencies.activeGenerationId() !== built.generationId)
        throw new MedicationSearchGenerationChangedError();

      const results: MedicationSearchMatch[] = [];
      for (const match of page.matches) {
        const record = resolved.get(match.productId);
        if (!record) {
          if (cached === built) evictCached();
          throw new MedicationSearchUnavailableError();
        }
        results.push({ record, rank: match.rank });
      }

      return {
        generationId: built.generationId,
        results,
        total: page.total,
        truncated: page.truncated,
        indexedProductCount: built.productCount,
        indexDurationMilliseconds: built.indexDurationMilliseconds,
        searchDurationMilliseconds,
      };
    },
  };
}

/** Used only for injected state-only test setups that provide no local reader. */
export const unavailableMedicationSearch: MedicationSearchService = {
  search: async (query, signal) => {
    throwIfAborted(signal);
    if (!normalizeMedicationSearchQuery(query))
      return {
        generationId: null,
        results: [],
        total: 0,
        truncated: false,
        indexedProductCount: 0,
        indexDurationMilliseconds: 0,
        searchDurationMilliseconds: 0,
      };
    throw new MedicationSearchUnavailableError();
  },
};
