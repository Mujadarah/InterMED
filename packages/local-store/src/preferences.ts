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
  SEARCH_INDEX_STORE_NAMES,
  catalogueTables,
  emptyMeta,
  searchIndexTables,
  type GenerationRecord,
  type LocalDatasetDatabase,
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
      fallbackDisplayName: `Saved medication (${parsedId.sourceRecordKey})`,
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
    restoredIds?: ReadonlySet<MedicationProductId>,
  ): Promise<void> {
    await deps.onMaintenance?.({
      kind: 'preference-reconciliation',
      generationId,
    });
    const db = deps.requireDatabase();
    const failures: string[] = [];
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
        const active = meta?.activeGenerationId ?? null;
        if (active !== generationId) return;
        const favorites = await transaction.favorites.toArray();
        for (const favorite of favorites) {
          if (
            restoredIds &&
            (!restoredIds.has(favorite.productId) ||
              favorite.status !== 'unresolved')
          )
            continue;
          // One product's failure must never stop the others (Codacy item 3).
          try {
            // Stable product id lookup: a favorite is never remapped.
            const row = await transaction.products.get([
              generationId,
              favorite.productId,
            ]);
            if (row) {
              await transaction.favorites.update(favorite.productId, {
                status: 'available',
                lastKnownDisplayName: row.entity.commercialName,
                lastKnownDatasetVersionId: row.entity.datasetVersionId,
              });
              // The same stable product id is back: its tombstone is stale
              // (Codacy review fix 2).
              await transaction.tombstones.delete(favorite.productId);
            } else {
              await transaction.tombstones.put({
                productId: favorite.productId,
                lastKnownDisplayName: favorite.lastKnownDisplayName,
                removedAt: new Date(deps.now()).toISOString(),
              });
              // Only rows that still exist are updated: a favorite removed
              // while this ran stays removed.
              await transaction.favorites.update(favorite.productId, {
                status: 'removed',
              });
            }
          } catch (error) {
            failures.push(favorite.productId);
            if (isQuotaError(error)) quotaFailure = true;
          }
        }
        // A backup checks only its own unresolved entries. Only a successful
        // full run can mark reconciliation complete for the generation.
        if (!restoredIds && failures.length === 0)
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

  const store: LocalPreferencesStore = {
    listFavorites: async () => {
      await deps.open();
      return deps.requireDatabase().favorites.toArray();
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
      if (record) await reconcilePreferences(record.generationId);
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
            const existing = await transaction.favorites.toArray();
            const existingById = new Map(
              existing.map((entry) => [entry.productId, entry]),
            );
            const unresolvedIds = new Set<MedicationProductId>();
            let addedCount = 0;
            let existingCount = 0;
            for (const item of normalized) {
              const saved = existingById.get(item.productId);
              if (saved) {
                existingCount += 1;
                if (saved.status === 'unresolved')
                  unresolvedIds.add(item.productId);
                continue;
              }
              const entry: FavoriteEntry = {
                productId: item.productId,
                createdAt: item.createdAt,
                lastKnownDisplayName: item.fallbackDisplayName,
                lastKnownDatasetVersionId: null,
                status: 'unresolved',
              };
              await transaction.favorites.add(entry);
              unresolvedIds.add(item.productId);
              addedCount += 1;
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
      await deps.open();
      const db = deps.requireDatabase();
      return db.transaction('rw', db.recentSearches, () =>
        pruneRecentSearches(db, deps.now()),
      );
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
            ...searchIndexTables(db),
          ],
          async (transaction) => {
            if (!(await lease.revalidate(transaction.writerLock))) return false;
            const meta =
              (await transaction.meta.get('dataset-state')) ?? emptyMeta();
            for (const name of [
              ...CATALOGUE_STORE_NAMES,
              ...SEARCH_INDEX_STORE_NAMES,
            ])
              await transaction.table(name).clear();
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
