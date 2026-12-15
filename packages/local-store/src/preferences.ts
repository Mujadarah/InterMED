/**
 * Local preferences: favorites, recent searches, tombstones and the explicit
 * clear-all. They live outside dataset generations, use stable product ids and
 * migrate independently of catalogue replacement (requirements 90-92, 78).
 */
import {
  parseStableId,
  type ClearLocalDataResult,
  type FavoriteEntry,
  type LocalPreferencesStore,
  type MedicationProductId,
  type ProductTombstone,
  type RecentSearchEntry,
  type RestoreFavoriteInput,
  type RestoreFavoritesResult,
} from '@intermed/domain';
import type { DatasetEventBus } from './events';
import { isQuotaError } from './introspect';
import type { DatasetWriterLock } from './locks';
import type { MaintenanceTask } from './maintenance';
import {
  CATALOGUE_STORE_NAMES,
  catalogueTables,
  emptyMeta,
  scopedCatalogueTable,
  type GenerationRecord,
  type LocalDatasetDatabase,
  type RowKey,
} from './schema';

/** Maximum number of recent queries retained for one browser profile. */
export const MAX_RECENT_SEARCHES = 10;

/** Recent queries older than this are removed on both reads and writes. */
export const RECENT_SEARCH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Everything preference handling needs from the rest of the store. */
export interface PreferencesDeps {
  readonly now: () => number;
  readonly database: () => LocalDatasetDatabase | null;
  readonly requireDatabase: () => LocalDatasetDatabase;
  readonly open: () => Promise<unknown>;
  readonly currentGenerationRecord: () => Promise<GenerationRecord | null>;
  readonly writerLock: () => DatasetWriterLock | null;
  readonly events: DatasetEventBus;
  readonly refresh: () => Promise<unknown>;
  /** Diagnostics/test seam invoked at the start of a reconciliation. */
  readonly onMaintenance?:
    ((task: MaintenanceTask) => void | Promise<void>) | undefined;
}

export interface Preferences {
  reconcilePreferences(generationId: string): Promise<void>;
  readonly store: LocalPreferencesStore;
}

const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

const RESTORED_FAVORITE_FALLBACK_DISPLAY_NAME = 'Saved medication';

interface NormalizedRestoreFavorite {
  readonly productId: MedicationProductId;
  readonly createdAt: string;
  readonly fallbackDisplayName: string;
}

/** Validate and deduplicate restore inputs before acquiring any lock or write transaction. */
function normalizeRestoreInputs(
  favorites: readonly RestoreFavoriteInput[],
): readonly NormalizedRestoreFavorite[] {
  const seen = new Set<MedicationProductId>();
  const normalized: NormalizedRestoreFavorite[] = [];
  for (const item of favorites) {
    const parsedId = parseStableId('MedicationProduct', item.productId);
    if (!parsedId.ok) {
      throw new Error('Cannot restore an invalid medication identifier.');
    }
    const timestampMs = Date.parse(item.createdAt);
    if (
      !ISO_TIMESTAMP_PATTERN.test(item.createdAt) ||
      !Number.isFinite(timestampMs)
    ) {
      throw new Error('Cannot restore a favorite with an invalid timestamp.');
    }
    if (seen.has(parsedId.id)) continue;
    seen.add(parsedId.id);
    normalized.push({
      productId: parsedId.id,
      createdAt: new Date(timestampMs).toISOString(),
      fallbackDisplayName: RESTORED_FAVORITE_FALLBACK_DISPLAY_NAME,
    });
  }
  return normalized;
}

/** Keep the local history bounded and sorted without changing the Dexie schema. */
async function pruneRecentSearches(
  db: LocalDatasetDatabase,
  now: number,
): Promise<readonly RecentSearchEntry[]> {
  const entries = await db.recentSearches.toArray();
  const cutoff = now - RECENT_SEARCH_RETENTION_MS;
  const retained = entries
    .filter((entry) => {
      const occurredAt = Date.parse(entry.occurredAt);
      return Number.isFinite(occurredAt) && occurredAt >= cutoff;
    })
    .sort((left, right) => {
      const byTime = right.occurredAt.localeCompare(left.occurredAt);
      return byTime || right.id.localeCompare(left.id);
    })
    .slice(0, MAX_RECENT_SEARCHES);
  const retainedIds = new Set(retained.map((entry) => entry.id));
  const expiredIds = entries
    .filter((entry) => !retainedIds.has(entry.id))
    .map((entry) => entry.id);
  if (expiredIds.length > 0) await db.recentSearches.bulkDelete(expiredIds);
  return retained;
}

export function createPreferences(deps: PreferencesDeps): Preferences {
  /**
   * Make the local favorites match one generation: stable id lookups only, in
   * one read-modify-write transaction (Greptile review fix G5), per-item
   * failures isolated (Codacy review fix 3).
   */
  async function reconcilePreferences(
    generationId: string,
    targetIds?: ReadonlySet<MedicationProductId>,
  ): Promise<void> {
    await deps.onMaintenance?.({
      kind: 'preference-reconciliation',
      generationId,
    });
    const db = deps.requireDatabase();
    let failures: string[] = [];
    let quotaFailure = false;
    await db.transaction(
      'rw',
      [db.favorites, db.tombstones, db.products, db.meta],
      async (transaction) => {
        // The target is re-read inside the transaction: a queued retry for a
        // superseded generation must never write its older view over the
        // reconciliation of the generation that replaced it (Greptile round 2
        // finding 1).
        const meta = await transaction.meta.get('dataset-state');
        if ((meta?.activeGenerationId ?? null) !== generationId) return;
        const favorites = targetIds
          ? targetIds.size
            ? (await transaction.favorites.bulkGet([...targetIds])).filter(
                (favorite): favorite is FavoriteEntry =>
                  favorite?.status === 'unresolved',
              )
            : []
          : await transaction.favorites.toArray();
        const productKeys: RowKey[] = favorites.map((favorite) => [
          generationId,
          favorite.productId,
        ]);
        const failedIndices = new Set<number>();
        const onFail = (index: number, error: unknown): void => {
          failedIndices.add(index);
          if (isQuotaError(error)) quotaFailure = true;
        };
        const runBulk = async <T extends { readonly index: number }>(
          items: readonly T[],
          bulk: () => Promise<unknown>,
          single: (item: T) => Promise<unknown>,
        ): Promise<void> => {
          if (!items.length) return;
          try {
            await bulk();
          } catch (error) {
            const failuresByPos = (
              error as {
                readonly failuresByPos?: Record<string, unknown>;
              } | null
            )?.failuresByPos;
            if (failuresByPos && typeof failuresByPos === 'object') {
              for (const [pos, cause] of Object.entries(failuresByPos)) {
                const failed = items[Number(pos)];
                if (failed) onFail(failed.index, cause);
              }
              return;
            }
            await Promise.all(
              items.map(async (item) => {
                try {
                  await single(item);
                } catch (itemError) {
                  onFail(item.index, itemError);
                }
              }),
            );
          }
        };

        const productRows = productKeys.length
          ? await transaction.products.bulkGet(productKeys).catch(() =>
              Promise.all(
                productKeys.map(async (key, index) => {
                  try {
                    return await transaction.products.get(key);
                  } catch (error) {
                    onFail(index, error);
                    return undefined;
                  }
                }),
              ),
            )
          : [];

        const available: Array<{
          readonly index: number;
          readonly key: MedicationProductId;
          readonly changes: Partial<FavoriteEntry>;
        }> = [];
        const removed: Array<{
          readonly index: number;
          readonly key: MedicationProductId;
          readonly tombstone: ProductTombstone;
          readonly changes: { readonly status: 'removed' };
        }> = [];

        for (const [index, favorite] of favorites.entries()) {
          // A failed read is not proof that the product was removed.
          if (failedIndices.has(index)) continue;
          // One product's failure must never stop the others (Codacy item 3).
          try {
            // Stable product id lookup: a favorite is never remapped.
            const row = productRows[index];
            if (row) {
              available.push({
                index,
                key: favorite.productId,
                changes: {
                  status: 'available',
                  lastKnownDisplayName: row.entity.commercialName,
                  lastKnownDatasetVersionId: row.entity.datasetVersionId,
                },
              });
            } else {
              removed.push({
                index,
                key: favorite.productId,
                changes: { status: 'removed' },
                tombstone: {
                  productId: favorite.productId,
                  lastKnownDisplayName: favorite.lastKnownDisplayName,
                  removedAt: new Date(deps.now()).toISOString(),
                },
              });
            }
          } catch (error) {
            onFail(index, error);
          }
        }

        await runBulk(
          removed,
          () =>
            transaction.tombstones.bulkPut(
              removed.map((item) => item.tombstone),
            ),
          (item) => transaction.tombstones.put(item.tombstone),
        );

        const favoriteUpdates = [
          ...available,
          ...removed.filter((item) => !failedIndices.has(item.index)),
        ];
        // Only rows that still exist are updated: a favorite removed while
        // this ran stays removed.
        await runBulk(
          favoriteUpdates,
          () => transaction.favorites.bulkUpdate(favoriteUpdates),
          (item) => transaction.favorites.update(item.key, item.changes),
        );

        // The same stable product id is back: its tombstone is stale
        // (Codacy review fix 2).
        const staleTombstones = available.filter(
          (item) => !failedIndices.has(item.index),
        );
        await runBulk(
          staleTombstones,
          () =>
            transaction.tombstones.bulkDelete(
              staleTombstones.map((item) => item.key),
            ),
          (item) => transaction.tombstones.delete(item.key),
        );

        failures = favorites
          .filter((_, index) => failedIndices.has(index))
          .map((favorite) => favorite.productId);
        // A scoped reconciliation checks only its own unresolved entries. Only
        // a successful full run can mark reconciliation complete for the
        // generation.
        if (!targetIds && !failures.length)
          await transaction.meta.update('dataset-state', {
            reconciledGenerationId: generationId,
          });
      },
    );
    if (failures.length > 0) {
      // Thrown only after the transaction committed: the reconciled items are
      // kept, and the task is reported and retried.
      throw Object.assign(
        new Error(
          `Preference reconciliation failed for ${failures.length} product(s): ${failures.join(', ')}`,
        ),
        quotaFailure ? { name: 'QuotaExceededError' } : {},
      );
    }
  }

  const dPref = (s: string, d?: unknown) => {
    if ((globalThis as { __intermedDiagPref?: boolean }).__intermedDiagPref)
      console.info('[diag:pref]', s, Date.now(), d ?? '');
  };

  const store: LocalPreferencesStore = {
    listFavorites: async () => {
      dPref('store.fav:open:start');
      try {
        await deps.open();
        dPref('store.fav:open:done');
        const rows = await deps.requireDatabase().favorites.toArray();
        dPref('store.fav:done', rows.length);
        return rows;
      } catch (e) {
        dPref('store.fav:err', e instanceof Error ? e.message : String(e));
        throw e;
      }
    },
    hasFavorite: async (productId) => {
      await deps.open();
      return (
        (await deps.requireDatabase().favorites.get(productId)) !== undefined
      );
    },
    addFavorite: async (input) => {
      await deps.open();
      const db = deps.requireDatabase();
      const entry: FavoriteEntry = {
        productId: input.productId,
        createdAt: new Date(deps.now()).toISOString(),
        lastKnownDisplayName: input.lastKnownDisplayName,
        lastKnownDatasetVersionId: input.lastKnownDatasetVersionId,
        status: 'unresolved',
      };
      await db.favorites.put(entry);
      const record = await deps.currentGenerationRecord();
      if (record)
        await reconcilePreferences(
          record.generationId,
          new Set([input.productId]),
        );
      return (await db.favorites.get(input.productId)) ?? entry;
    },
    removeFavorite: async (productId) => {
      await deps.open();
      await deps.requireDatabase().favorites.delete(productId);
    },
    restoreFavorites: async (favorites): Promise<RestoreFavoritesResult> => {
      const normalized = normalizeRestoreInputs(favorites);
      await deps.open();
      const db = deps.requireDatabase();
      const writerLock = deps.writerLock();
      if (!writerLock) {
        throw new Error('The local writer lock is unavailable.');
      }
      const outcome = await writerLock.withExclusiveUpdate(async (lease) =>
        db.transaction(
          'rw',
          [db.writerLock, db.favorites],
          async (transaction) => {
            if (!(await lease.revalidate(transaction.writerLock))) return null;
            const existingRows =
              normalized.length > 0
                ? await transaction.favorites.bulkGet(
                    normalized.map((item) => item.productId),
                  )
                : [];
            const unresolvedIds = new Set<MedicationProductId>();
            const newEntries: FavoriteEntry[] = [];
            let addedCount = 0;
            let existingCount = 0;
            for (const [index, item] of normalized.entries()) {
              const saved = existingRows[index];
              if (saved) {
                existingCount += 1;
                if (saved.status === 'unresolved')
                  unresolvedIds.add(item.productId);
                continue;
              }
              newEntries.push({
                productId: item.productId,
                createdAt: item.createdAt,
                lastKnownDisplayName: item.fallbackDisplayName,
                lastKnownDatasetVersionId: null,
                status: 'unresolved',
              });
              unresolvedIds.add(item.productId);
              addedCount += 1;
            }
            if (newEntries.length > 0) {
              await transaction.favorites.bulkAdd(newEntries);
            }
            return { addedCount, existingCount, unresolvedIds };
          },
        ),
      );
      if (!outcome.ok || outcome.value === null)
        return { status: 'refused', reason: 'writer-busy' };
      const { addedCount, existingCount, unresolvedIds } = outcome.value;
      if (unresolvedIds.size > 0) {
        try {
          const record = await deps.currentGenerationRecord();
          if (record)
            await reconcilePreferences(record.generationId, unresolvedIds);
        } catch {
          return { status: 'saved-unverified', addedCount, existingCount };
        }
      }
      return { status: 'restored', addedCount, existingCount };
    },
    listRecentSearches: async () => {
      dPref('store.recent:open:start');
      try {
        await deps.open();
        dPref('store.recent:open:done');
        const db = deps.requireDatabase();
        const rows = await db.transaction('rw', db.recentSearches, () =>
          pruneRecentSearches(db, deps.now()),
        );
        dPref('store.recent:done', rows.length);
        return rows;
      } catch (e) {
        dPref('store.recent:err', e instanceof Error ? e.message : String(e));
        throw e;
      }
    },
    addRecentSearch: async (input) => {
      const query = input.query.trim();
      if (!query) throw new Error('A recent search query must not be empty.');
      await deps.open();
      const db = deps.requireDatabase();
      const now = deps.now();
      const entry: RecentSearchEntry = {
        id: `${new Date(now).toISOString()}#${query}`,
        query,
        occurredAt: new Date(now).toISOString(),
        lastKnownDatasetVersionId: input.lastKnownDatasetVersionId,
      };
      await db.transaction('rw', db.recentSearches, async () => {
        const current = await db.recentSearches.toArray();
        const duplicateIds = current
          .filter((existing) => existing.query.trim() === query)
          .map((existing) => existing.id);
        if (duplicateIds.length > 0)
          await db.recentSearches.bulkDelete(duplicateIds);
        await db.recentSearches.put(entry);
        await pruneRecentSearches(db, now);
      });
      return entry;
    },
    clearRecentSearches: async () => {
      await deps.open();
      await deps.requireDatabase().recentSearches.clear();
    },
    listProductTombstones: async () => {
      await deps.open();
      return deps.requireDatabase().tombstones.toArray();
    },
    clearAllLocalData: async (): Promise<ClearLocalDataResult> => {
      await deps.open();
      const db = deps.database();
      const writerLock = deps.writerLock();
      if (!db || !writerLock) return { status: 'cleared' };
      // Clearing is a writer operation: it is refused instead of racing the
      // staging or activation of another tab (Codex review fix #4).
      const outcome = await writerLock.withExclusiveUpdate(async (lease) =>
        db.transaction(
          'rw',
          [
            db.generations,
            db.meta,
            db.writerLock,
            db.favorites,
            db.recentSearches,
            db.tombstones,
            ...catalogueTables(db),
          ],
          async (transaction) => {
            if (!(await lease.revalidate(transaction.writerLock))) return false;
            const meta =
              (await transaction.meta.get('dataset-state')) ?? emptyMeta();
            for (const name of CATALOGUE_STORE_NAMES)
              await scopedCatalogueTable(transaction, name).clear();
            await transaction.generations.clear();
            await transaction.meta.clear();
            await transaction.favorites.clear();
            await transaction.recentSearches.clear();
            await transaction.tombstones.clear();
            // The bumped clear epoch invalidates every update already in
            // flight: a completed clear can never be undone (Greptile G4).
            await transaction.meta.put({
              ...emptyMeta(),
              clearEpoch: (meta.clearEpoch ?? 0) + 1,
            });
            return true;
          },
        ),
      );
      if (!outcome.ok || !outcome.value)
        return { status: 'refused', reason: 'writer-busy' };
      await deps.refresh();
      // Other tabs hold their own view of the state (Codex review fix #5).
      deps.events.post({ type: 'cleared' });
      return { status: 'cleared' };
    },
  };

  return { reconcilePreferences, store };
}
