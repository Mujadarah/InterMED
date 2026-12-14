import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { createRetention, DELETE_CHUNK_SIZE } from './retention';
import {
  CATALOGUE_STORE_NAMES,
  RECORD_COUNT_COLLECTIONS,
  catalogueTable,
  catalogueTables,
  scopedCatalogueTable,
  type AnyCatalogueTable,
  type CatalogueStoreName,
  type GenerationRecord,
  type LocalDatasetDatabase,
} from './schema';
import {
  bundle,
  testClock,
  testDatabase,
  testMarkerLock,
  testStore,
  uniqueName,
} from './test-support';

function makeGenerationRecord(
  generationId: string,
  recordCounts: Readonly<Record<string, number>>,
): GenerationRecord {
  return {
    generationId,
    dataset: 'synthetic-medication-catalogue',
    version: '2026.06.01-test',
    schemaVersion: '1',
    sourceIds: ['src-1'],
    publishedAt: '2026-06-01T00:00:00Z',
    importedAt: '2026-06-01T00:00:00Z',
    downloadedAt: '2026-06-01T00:00:00Z',
    checksum: 'sha256:test',
    coverage: 'synthetic',
    recordCounts,
    synthetic: true,
    status: 'ready',
    stagedAt: '2026-06-01T00:00:00Z',
    readyAt: '2026-06-01T00:00:00Z',
    lastUsedAt: '2026-06-01T00:00:00Z',
  };
}

function makeRetention(db: LocalDatasetDatabase | null) {
  const clock = testClock();
  return createRetention({
    now: clock.now,
    retainReadyForMs: 60_000,
    staleStagingMs: 60_000,
    database: () => db,
    requireDatabase: () => {
      if (!db) throw new Error('The local dataset store is not open');
      return db;
    },
    background: () => {},
    writerLock: () => null,
  });
}

const ZERO_COUNTS: Readonly<Record<string, number>> = Object.fromEntries(
  Object.keys(RECORD_COUNT_COLLECTIONS).map((key) => [key, 0]),
);

describe('retention.countsMatch', () => {
  it('matches zero counts and rejects non-zero counts on an empty fixture', async () => {
    const db = await testDatabase(uniqueName('counts-empty'));
    try {
      const retention = makeRetention(db);
      const zeroRecord = makeGenerationRecord('gen-empty', ZERO_COUNTS);
      const nonZeroRecord = makeGenerationRecord('gen-empty', {
        ...ZERO_COUNTS,
        products: 1,
      });

      await expect(retention.countsMatch(zeroRecord)).resolves.toBe(true);
      await expect(retention.countsMatch(nonZeroRecord)).resolves.toBe(false);

      const scopedMatch = await db.transaction(
        'r',
        catalogueTables(db),
        (transaction) =>
          retention.countsMatch(zeroRecord, (name) =>
            scopedCatalogueTable(transaction, name),
          ),
      );
      const scopedMismatch = await db.transaction(
        'r',
        catalogueTables(db),
        (transaction) =>
          retention.countsMatch(nonZeroRecord, (name) =>
            scopedCatalogueTable(transaction, name),
          ),
      );
      expect(scopedMatch).toBe(true);
      expect(scopedMismatch).toBe(false);
    } finally {
      db.close();
    }
  });

  it('verifies populated fixtures, detects single-store damage, and honours partial recordCounts', async () => {
    const name = uniqueName('counts-populated');
    const store = testStore({ name });
    const source = await bundle('counts');
    await store.updates.stageAndActivate(source.manifest, source.text);

    const db = await testDatabase(name);
    try {
      const retention = makeRetention(db);
      const record = await db.generations.get(source.generationId);
      if (!record) throw new Error('Expected generation record');

      await expect(retention.countsMatch(record)).resolves.toBe(true);

      // Partial recordCounts only asserts declared keys.
      const partialRecord: GenerationRecord = {
        ...record,
        recordCounts: { products: record.recordCounts['products']! },
      };
      await expect(retention.countsMatch(partialRecord)).resolves.toBe(true);

      // Undeclared counts (empty recordCounts) succeed without opening a transaction.
      const txSpy = vi.spyOn(db, 'transaction');
      const emptyCountsRecord: GenerationRecord = {
        ...record,
        recordCounts: {},
      };
      await expect(retention.countsMatch(emptyCountsRecord)).resolves.toBe(
        true,
      );
      expect(txSpy).not.toHaveBeenCalled();
      txSpy.mockRestore();

      // Deleting one row from any catalogue store makes countsMatch return false.
      const productId = source.productIds['SP-FICTIVOL']!;
      await catalogueTable(db, 'products').delete([
        source.generationId,
        productId,
      ]);
      await expect(retention.countsMatch(record)).resolves.toBe(false);
      await expect(retention.countsMatch(partialRecord)).resolves.toBe(false);
    } finally {
      db.close();
    }
  });

  it('runs unscoped checks in one read-only transaction outside any ambient transaction', async () => {
    const db = await testDatabase(uniqueName('counts-single-tx'));
    try {
      const retention = makeRetention(db);
      const record = makeGenerationRecord('gen-single-tx', ZERO_COUNTS);
      const txSpy = vi.spyOn(db, 'transaction');

      await expect(retention.countsMatch(record)).resolves.toBe(true);
      expect(txSpy).toHaveBeenCalledTimes(1);
      expect(txSpy.mock.calls[0]?.[0]).toBe('r');
      expect(txSpy.mock.calls[0]?.[1]).toEqual(
        Object.values(RECORD_COUNT_COLLECTIONS),
      );

      // Even when invoked while an ambient transaction limited to `meta` is
      // active, Dexie.ignoreTransaction isolates the read-only count
      // transaction so it does not fail with a missing-store error.
      txSpy.mockClear();
      let isolated: Promise<boolean> | undefined;
      await db.transaction('r', db.meta, async () => {
        await db.meta.get('dataset-state');
        isolated = retention.countsMatch(record);
      });
      await expect(isolated).resolves.toBe(true);
      // 1 call for the outer `meta` tx + 1 call for the isolated count tx.
      expect(txSpy).toHaveBeenCalledTimes(2);
      expect(txSpy.mock.calls[1]?.[0]).toBe('r');
    } finally {
      db.close();
    }
  });

  it('stays inside the caller rw transaction when scoped tables are passed and keeps it active for writes', async () => {
    const name = uniqueName('counts-scoped-rw');
    const store = testStore({ name });
    const source = await bundle('scoped');
    await store.updates.stageAndActivate(source.manifest, source.text);

    const db = await testDatabase(name);
    try {
      const retention = makeRetention(db);
      const record = await db.generations.get(source.generationId);
      if (!record) throw new Error('Expected generation record');

      const txSpy = vi.spyOn(db, 'transaction');
      const updated = await db.transaction(
        'rw',
        [db.generations, ...catalogueTables(db)],
        async (transaction) => {
          const ok = await retention.countsMatch(record, (storeName) =>
            scopedCatalogueTable(transaction, storeName),
          );
          if (!ok) return false;
          await transaction.generations.update(source.generationId, {
            lastUsedAt: '2026-06-02T00:00:00Z',
          });
          return true;
        },
      );
      expect(updated).toBe(true);
      // Only the caller's outer rw transaction was opened.
      expect(txSpy).toHaveBeenCalledTimes(1);
      const after = await db.generations.get(source.generationId);
      expect(after?.lastUsedAt).toBe('2026-06-02T00:00:00Z');
    } finally {
      db.close();
    }
  });

  it('returns the first mismatch even if a later count would reject', async () => {
    const db = await testDatabase(uniqueName('counts-mismatch-before-error'));
    try {
      const retention = makeRetention(db);
      const failure = new Error('simulated dataset version count failure');
      const count = vi.fn().mockRejectedValue(failure);
      const failingTable = {
        where: () => ({ equals: () => ({ count }) }),
      } as unknown as AnyCatalogueTable;

      const checkCounts = (dataSources: number) =>
        db.transaction('r', catalogueTables(db), (transaction) =>
          retention.countsMatch(
            makeGenerationRecord('gen-order', {
              dataSources,
              datasetVersions: 0,
              products: 1,
            }),
            (name) =>
              name === 'datasetVersions'
                ? failingTable
                : scopedCatalogueTable(transaction, name),
          ),
        );

      // The sources mismatch precedes the failed version count.
      await expect(checkCounts(1)).resolves.toBe(false);
      expect(count).not.toHaveBeenCalled();

      // With sources matching, the version count fails before products differ.
      await expect(checkCounts(0)).rejects.toBe(failure);
      expect(count).toHaveBeenCalledOnce();
    } finally {
      db.close();
    }
  });

  it('propagates query rejections and synchronous table errors without unhandled rejections', async () => {
    const db = await testDatabase(uniqueName('counts-errors'));
    try {
      const retention = makeRetention(db);
      const record = makeGenerationRecord('gen-err', ZERO_COUNTS);

      // 1. Async rejection from one store's .count() in scoped mode.
      const asyncFailure = new Error('simulated count failure');
      await expect(
        retention.countsMatch(record, (storeName: CatalogueStoreName) => {
          if (storeName === 'products') {
            return {
              where: () => ({
                equals: () => ({
                  count: () => Promise.reject(asyncFailure),
                }),
              }),
            } as unknown as AnyCatalogueTable;
          }
          return catalogueTable(db, storeName);
        }),
      ).rejects.toThrow('simulated count failure');

      // 2. Synchronous throw from table() after earlier stores matched.
      const syncFailure = new Error('simulated synchronous table error');
      await expect(
        retention.countsMatch(record, (storeName: CatalogueStoreName) => {
          if (
            storeName ===
            CATALOGUE_STORE_NAMES[CATALOGUE_STORE_NAMES.length - 1]
          ) {
            throw syncFailure;
          }
          return catalogueTable(db, storeName);
        }),
      ).rejects.toThrow('simulated synchronous table error');

      // 3. Closed database rejects in unscoped single-transaction mode.
      db.close();
      await expect(retention.countsMatch(record)).rejects.toThrow();

      // 4. Unopened database rejects cleanly via requireDatabase().
      const unopenedRetention = makeRetention(null);
      await expect(unopenedRetention.countsMatch(record)).rejects.toThrow(
        'The local dataset store is not open',
      );
    } finally {
      db.close();
    }
  });
});

/** Extract the table names passed to a Dexie `db.transaction(mode, tables, fn)` call. */
function transactionStoreNames(tablesArg: unknown): string[] {
  const list = Array.isArray(tablesArg) ? tablesArg : [tablesArg];
  return list.map((entry) =>
    typeof entry === 'string'
      ? entry
      : ((entry as { readonly name?: string } | null)?.name ?? ''),
  );
}

const CATALOGUE_STORE_SET = new Set<string>(CATALOGUE_STORE_NAMES);
const PREFERENCE_STORE_SET = new Set<string>([
  'favorites',
  'recentSearches',
  'tombstones',
]);

async function multiChunkGcBundle(label: string, productCount: number) {
  const ingredients = [{ key: 'AI-GC-001', name: 'Sweptium' }];
  const products = Array.from({ length: productCount }, (_, index) => {
    const suffix = index.toString().padStart(4, '0');
    return {
      key: `SP-GC-${suffix}`,
      name: `Sweepmed ${suffix}`,
      ingredientKeys: ['AI-GC-001'],
    };
  });
  return bundle(label, { products, ingredients });
}

describe('two-phase chunked primary-key GC', () => {
  it('never opens a rw transaction spanning multiple catalogue stores during collectGenerations or cleanupIncompleteStaging', async () => {
    const name = uniqueName('gc-single-store-tx');
    const clock = testClock();
    const store = testStore({ name, now: clock.now, retainReadyForMs: 60_000 });
    const expired = await multiChunkGcBundle('expired', DELETE_CHUNK_SIZE + 25);
    const prev = await bundle('prev');
    const active = await bundle('active');

    await store.updates.stageAndActivate(expired.manifest, expired.text);
    clock.tick(120_000);
    await store.updates.stageAndActivate(prev.manifest, prev.text);
    // Keep expired from being collected on activation by staging active only
    // after we prepare a direct retention spy.
    store.close();

    const db = await testDatabase(name);
    const marker = await testMarkerLock(name, clock.now, { ttlMs: 60_000 });
    try {
      // Point active & previous away from `expired` so `collectGenerations`
      // targets `expired`.
      await db.generations.put(
        makeGenerationRecord(active.generationId, ZERO_COUNTS),
      );
      await db.meta.update('dataset-state', {
        activeGenerationId: active.generationId,
        previousGenerationId: prev.generationId,
      });

      const retention = createRetention({
        now: clock.now,
        retainReadyForMs: 60_000,
        staleStagingMs: 60_000,
        database: () => db,
        requireDatabase: () => db,
        background: () => {},
        writerLock: () => marker.lock,
      });

      const txSpy = vi.spyOn(db, 'transaction');
      const removed = await retention.collectUnderLock();
      expect(removed).toEqual([expired.generationId]);

      const rwCalls = txSpy.mock.calls.filter((call) => call[0] === 'rw');
      expect(rwCalls.length).toBeGreaterThan(CATALOGUE_STORE_NAMES.length);
      for (const call of rwCalls) {
        const stores = transactionStoreNames(call[1]);
        const catalogueCount = stores.filter((s) =>
          CATALOGUE_STORE_SET.has(s),
        ).length;
        expect(catalogueCount).toBeLessThanOrEqual(1);
        for (const s of stores) {
          expect(PREFERENCE_STORE_SET.has(s)).toBe(false);
        }
      }

      // Every catalogue store and the generations row for `expired` are empty.
      expect(await db.generations.get(expired.generationId)).toBeUndefined();
      for (const storeName of CATALOGUE_STORE_NAMES) {
        expect(
          await catalogueTable(db, storeName)
            .where('generationId')
            .equals(expired.generationId)
            .count(),
        ).toBe(0);
      }

      // Also verify `cleanupIncompleteStaging` never opens a multi-catalogue-store rw tx.
      await db.generations.put({
        ...makeGenerationRecord('crashed-staging', ZERO_COUNTS),
        status: 'staging',
        stagedAt: '2026-06-01T00:00:00Z',
        readyAt: null,
        lastUsedAt: null,
      });
      await db.products.put({
        generationId: 'crashed-staging',
        id: 'prod-1',
        nameFolded: 'crashed',
        dciFolded: 'crashed',
        status: 'active',
        atcKeys: [],
        entity: { id: 'prod-1' } as never,
      });

      txSpy.mockClear();
      await retention.cleanupIncompleteStaging();
      expect(await db.generations.get('crashed-staging')).toBeUndefined();
      expect(
        await db.products
          .where('generationId')
          .equals('crashed-staging')
          .count(),
      ).toBe(0);

      const startupRwCalls = txSpy.mock.calls.filter(
        (call) => call[0] === 'rw',
      );
      expect(startupRwCalls.length).toBeGreaterThan(0);
      for (const call of startupRwCalls) {
        const stores = transactionStoreNames(call[1]);
        const catalogueCount = stores.filter((s) =>
          CATALOGUE_STORE_SET.has(s),
        ).length;
        expect(catalogueCount).toBeLessThanOrEqual(1);
      }
      txSpy.mockRestore();
    } finally {
      db.close();
      marker.db.close();
    }
  }, 15_000);

  it('leaves a crashed deletion in status deleting, refuses openPinned and activate, and resumes on next open or collect', async () => {
    const name = uniqueName('gc-crash-resume');
    const clock = testClock();
    const store = testStore({ name, now: clock.now, retainReadyForMs: 60_000 });
    const victim = await multiChunkGcBundle('victim', DELETE_CHUNK_SIZE + 10);
    const active = await bundle('active');

    await store.updates.stageAndActivate(victim.manifest, victim.text);
    await store.updates.stageAndActivate(active.manifest, active.text);

    // Simulate a browser crash mid-sweep: the generation is marked `deleting`
    // with a brand-new timestamp (inside staleStagingMs and retainReadyForMs)
    // and half its product rows already deleted.
    const db = await testDatabase(name);
    try {
      const nowIso = new Date(clock.now()).toISOString();
      await db.generations.update(victim.generationId, {
        status: 'deleting',
        stagedAt: nowIso,
        readyAt: nowIso,
        lastUsedAt: nowIso,
      });
      await db.meta.update('dataset-state', {
        previousGenerationId: null,
      });
      const firstChunkKeys = await db.products
        .where('[generationId+id]')
        .between([victim.generationId, ''], [victim.generationId, '\uffff'])
        .limit(DELETE_CHUNK_SIZE)
        .primaryKeys();
      await db.products.bulkDelete(firstChunkKeys);
      expect(
        await db.products
          .where('generationId')
          .equals(victim.generationId)
          .count(),
      ).toBe(10);

      // `openPinned` refuses a `deleting` generation.
      expect(await store.openPinnedReader(victim.generationId)).toBeNull();

      // `activate` refuses a `deleting` generation and leaves it in `deleting`
      // without corrupting the active generation.
      const activateState = await store.updates.activate(victim.generationId);
      expect(activateState).toMatchObject({
        status: 'update-failed',
        reason: 'interrupted',
        generation: { generationId: active.generationId },
      });
      expect((await db.generations.get(victim.generationId))?.status).toBe(
        'deleting',
      );
      expect(
        await db.products
          .where('generationId')
          .equals(victim.generationId)
          .count(),
      ).toBe(10);

      // Next `open()` immediately resumes Phase 2 (bypassing staleStagingMs
      // and retainReadyForMs) and deletes all remaining rows + metadata.
      store.close();
      const reopened = testStore({
        name,
        now: clock.now,
        retainReadyForMs: 60_000,
      });
      await reopened.open();

      expect(await db.generations.get(victim.generationId)).toBeUndefined();
      for (const storeName of CATALOGUE_STORE_NAMES) {
        expect(
          await catalogueTable(db, storeName)
            .where('generationId')
            .equals(victim.generationId)
            .count(),
        ).toBe(0);
      }
      const activeReader = (await reopened.openReader())!;
      expect(activeReader.generationId).toBe(active.generationId);
      expect(await activeReader.productIds()).toHaveLength(2);
      activeReader.release();

      // Also verify `collect()` immediately resumes a fresh `deleting` record.
      await db.generations.put({
        ...makeGenerationRecord('deleting-via-collect', ZERO_COUNTS),
        status: 'deleting',
        stagedAt: nowIso,
        readyAt: nowIso,
        lastUsedAt: nowIso,
      });
      await db.products.put({
        generationId: 'deleting-via-collect',
        id: 'rem-1',
        nameFolded: 'rem',
        dciFolded: 'rem',
        status: 'active',
        atcKeys: [],
        entity: { id: 'rem-1' } as never,
      });
      const collected = await reopened.collect();
      expect(collected).toEqual(['deleting-via-collect']);
      expect(await db.generations.get('deleting-via-collect')).toBeUndefined();
      expect(
        await db.products
          .where('generationId')
          .equals('deleting-via-collect')
          .count(),
      ).toBe(0);

      reopened.close();
    } finally {
      db.close();
    }
  }, 15_000);

  it('routes deleteGenerationRows through single-store chunked primary-key deletion', async () => {
    const name = uniqueName('gc-delete-rows-chunked');
    const store = testStore({ name });
    const large = await multiChunkGcBundle(
      'delete-direct',
      DELETE_CHUNK_SIZE + 15,
    );
    await store.updates.stageBundle(large.manifest, large.text);
    store.close();

    const db = await testDatabase(name);
    try {
      const retention = makeRetention(db);
      const txSpy = vi.spyOn(db, 'transaction');

      await expect(
        retention.deleteGenerationRows(large.generationId),
      ).resolves.toBe(true);

      const rwCalls = txSpy.mock.calls.filter((call) => call[0] === 'rw');
      expect(rwCalls.length).toBeGreaterThan(CATALOGUE_STORE_NAMES.length);
      for (const call of rwCalls) {
        const stores = transactionStoreNames(call[1]);
        const catalogueCount = stores.filter((s) =>
          CATALOGUE_STORE_SET.has(s),
        ).length;
        expect(catalogueCount).toBeLessThanOrEqual(1);
      }

      expect(await db.generations.get(large.generationId)).toBeUndefined();
      for (const storeName of CATALOGUE_STORE_NAMES) {
        expect(
          await catalogueTable(db, storeName)
            .where('generationId')
            .equals(large.generationId)
            .count(),
        ).toBe(0);
      }
      txSpy.mockRestore();
    } finally {
      db.close();
    }
  }, 15_000);

  it('preserves active and previous catalogues, offline search, and favorites across interrupted sweep, reopen, and rollback', async () => {
    const name = uniqueName('gc-interrupted-reopen-rollback');
    const clock = testClock();
    const store = testStore({ name, now: clock.now, retainReadyForMs: 60_000 });
    const expired = await multiChunkGcBundle('expired', DELETE_CHUNK_SIZE + 25);
    const prev = await bundle('prev', {
      products: [
        {
          key: 'SP-FICTIVOL',
          name: 'Fictivol',
          ingredientKeys: ['AI-FICTIVOLINUM'],
        },
        {
          key: 'SP-PREVONLY',
          name: 'Prevonly',
          ingredientKeys: ['AI-PLACEBEXIUM'],
        },
      ],
    });
    const active = await bundle('active', {
      products: [
        {
          key: 'SP-FICTIVOL',
          name: 'Fictivol',
          ingredientKeys: ['AI-FICTIVOLINUM'],
        },
        {
          key: 'SP-PLACEBEX',
          name: 'Placebex',
          ingredientKeys: ['AI-PLACEBEXIUM'],
        },
      ],
    });

    await store.updates.stageAndActivate(expired.manifest, expired.text);
    await store.updates.stageAndActivate(prev.manifest, prev.text);
    // Save favorites and a recent search while `prev` is active.
    await store.preferences.addFavorite({
      productId: prev.productIds['SP-FICTIVOL']!,
      lastKnownDisplayName: 'Fictivol prev',
      lastKnownDatasetVersionId: prev.generationId,
    });
    await store.preferences.addFavorite({
      productId: prev.productIds['SP-PREVONLY']!,
      lastKnownDisplayName: 'Prevonly prev',
      lastKnownDatasetVersionId: prev.generationId,
    });
    await store.preferences.addRecentSearch({
      query: 'fictivol',
      lastKnownDatasetVersionId: prev.generationId,
    });

    // Activate `active`: `prev` becomes previousGenerationId, `expired` is neither active nor previous.
    await store.updates.stageAndActivate(active.manifest, active.text);

    // Simulate an interrupted mid-sweep crash on `expired` (status `deleting`,
    // fresh timestamps, partial products already deleted).
    const db = await testDatabase(name);
    try {
      const nowIso = new Date(clock.now()).toISOString();
      await db.generations.update(expired.generationId, {
        status: 'deleting',
        stagedAt: nowIso,
        readyAt: nowIso,
        lastUsedAt: nowIso,
      });
      const firstChunkKeys = await db.products
        .where('[generationId+id]')
        .between([expired.generationId, ''], [expired.generationId, '\uffff'])
        .limit(DELETE_CHUNK_SIZE)
        .primaryKeys();
      await db.products.bulkDelete(firstChunkKeys);
      expect(
        await db.products
          .where('generationId')
          .equals(expired.generationId)
          .count(),
      ).toBe(25);

      // Close and reopen: startup recovery resumes and finishes sweeping `expired`.
      store.close();
      const reopened = testStore({
        name,
        now: clock.now,
        retainReadyForMs: 60_000,
      });
      await reopened.open();

      expect(await db.generations.get(expired.generationId)).toBeUndefined();
      for (const storeName of CATALOGUE_STORE_NAMES) {
        expect(
          await catalogueTable(db, storeName)
            .where('generationId')
            .equals(expired.generationId)
            .count(),
        ).toBe(0);
      }

      // 1. Both active and previous catalogues are intact after reopen.
      expect(reopened.getState()).toMatchObject({
        status: 'ready',
        generation: { generationId: active.generationId },
      });
      const activeReader = (await reopened.openReader())!;
      expect(activeReader.generationId).toBe(active.generationId);
      expect(
        (await activeReader.product(active.productIds['SP-FICTIVOL']!))
          ?.commercialName,
      ).toBe('Fictivol active');
      expect(
        (await activeReader.product(active.productIds['SP-PLACEBEX']!))
          ?.commercialName,
      ).toBe('Placebex active');

      const prevReader = (await reopened.openPinnedReader(prev.generationId))!;
      expect(prevReader).not.toBeNull();
      expect(
        (await prevReader.product(prev.productIds['SP-PREVONLY']!))
          ?.commercialName,
      ).toBe('Prevonly prev');

      // 2. Offline search works on both active and previous catalogues.
      const activeEntries = await activeReader.searchIndexEntries();
      expect(
        activeEntries.map((entry) => entry.foldedCommercialName).sort(),
      ).toEqual(['fictivol active', 'placebex active']);
      const activeHydrated = await activeReader.searchRecordsByIds([
        active.productIds['SP-FICTIVOL']!,
      ]);
      expect(activeHydrated[0]?.product.commercialName).toBe('Fictivol active');
      expect(
        (await activeReader.productsByNamePrefix('placebex')).map(
          (product) => product.commercialName,
        ),
      ).toEqual(['Placebex active']);
      expect(
        (await activeReader.ingredientsByDciPrefix('fictivolinum')).map(
          (ingredient) => ingredient.preferredName,
        ),
      ).toEqual(['Fictivolinum active']);
      expect(
        (await activeReader.productsByAtcCode('SYN-SP-FICTIVOL')).map(
          (product) => product.commercialName,
        ),
      ).toEqual(['Fictivol active']);
      expect(
        (await prevReader.productsByNamePrefix('prevonly')).map(
          (product) => product.commercialName,
        ),
      ).toEqual(['Prevonly prev']);
      activeReader.release();
      prevReader.release();

      // 3. Favorites and recent searches are preserved after interrupted sweep + reopen.
      const favoritesAfterReopen = await reopened.preferences.listFavorites();
      expect(
        favoritesAfterReopen
          .map((entry) => [
            entry.productId,
            entry.status,
            entry.lastKnownDisplayName,
          ])
          .sort(),
      ).toEqual(
        [
          [active.productIds['SP-FICTIVOL'], 'available', 'Fictivol active'],
          [prev.productIds['SP-PREVONLY'], 'removed', 'Prevonly prev'],
        ].sort(),
      );
      expect(await reopened.preferences.listRecentSearches()).toMatchObject([
        { query: 'fictivol' },
      ]);
      expect(await reopened.preferences.listProductTombstones()).toMatchObject([
        { productId: prev.productIds['SP-PREVONLY'] },
      ]);

      // 4. Rollback switches cleanly to `prev` while preserving `active` as previous,
      //    offline search, and reconciled favorites.
      await expect(reopened.rollback()).resolves.toEqual({ ok: true });
      expect(reopened.getState()).toMatchObject({
        status: 'ready',
        generation: { generationId: prev.generationId },
      });

      const rolledReader = (await reopened.openReader())!;
      expect(rolledReader.generationId).toBe(prev.generationId);
      const rolledEntries = await rolledReader.searchIndexEntries();
      expect(
        rolledEntries.map((entry) => entry.foldedCommercialName).sort(),
      ).toEqual(['fictivol prev', 'prevonly prev']);
      const rolledHydrated = await rolledReader.searchRecordsByIds([
        prev.productIds['SP-PREVONLY']!,
      ]);
      expect(rolledHydrated[0]?.product.commercialName).toBe('Prevonly prev');
      expect(
        (await rolledReader.productsByNamePrefix('fictivol')).map(
          (product) => product.commercialName,
        ),
      ).toEqual(['Fictivol prev']);
      rolledReader.release();

      // Former active generation is still retained as previousGenerationId.
      const formerActiveReader = (await reopened.openPinnedReader(
        active.generationId,
      ))!;
      expect(formerActiveReader).not.toBeNull();
      expect(
        (await formerActiveReader.product(active.productIds['SP-PLACEBEX']!))
          ?.commercialName,
      ).toBe('Placebex active');
      formerActiveReader.release();

      // Favorites reconcile cleanly back to `prev` (Prevonly is available again; tombstone cleared).
      const favoritesAfterRollback = await reopened.preferences.listFavorites();
      expect(
        favoritesAfterRollback
          .map((entry) => [
            entry.productId,
            entry.status,
            entry.lastKnownDisplayName,
          ])
          .sort(),
      ).toEqual(
        [
          [prev.productIds['SP-FICTIVOL'], 'available', 'Fictivol prev'],
          [prev.productIds['SP-PREVONLY'], 'available', 'Prevonly prev'],
        ].sort(),
      );
      expect(await reopened.preferences.listProductTombstones()).toEqual([]);
      expect(await reopened.preferences.listRecentSearches()).toMatchObject([
        { query: 'fictivol' },
      ]);

      // Rolling back a second time restores `active`.
      await expect(reopened.rollback()).resolves.toEqual({ ok: true });
      expect(reopened.getState()).toMatchObject({
        status: 'ready',
        generation: { generationId: active.generationId },
      });
      reopened.close();
    } finally {
      db.close();
    }
  }, 15_000);

  it('never claims, sweeps, or finalizes an existing deleting tombstone referenced by active, previous, or pins', async () => {
    const name = uniqueName('gc-guard-deleting-resume');
    const clock = testClock();
    const store = testStore({ name, now: clock.now, retainReadyForMs: 0 });
    const pinnedGen = await bundle('pinned');
    const prevGen = await bundle('prev');
    const activeGen = await bundle('active');

    await store.updates.stageAndActivate(pinnedGen.manifest, pinnedGen.text);
    const heldReader = (await store.openPinnedReader(pinnedGen.generationId))!;
    await store.updates.stageAndActivate(prevGen.manifest, prevGen.text);
    await store.updates.stageAndActivate(activeGen.manifest, activeGen.text);
    clock.tick(120_000);

    const db = await testDatabase(name);
    const marker = await testMarkerLock(name, clock.now, { ttlMs: 60_000 });
    try {
      // Corrupt all three protected generations into `status: 'deleting'` to
      // prove resume paths never claim, sweep, or finalize protected records.
      for (const genId of [
        activeGen.generationId,
        prevGen.generationId,
        pinnedGen.generationId,
      ]) {
        await db.generations.update(genId, { status: 'deleting' });
      }

      // 1. `collect()` on the store holding the pin skips all three.
      expect(await store.collect()).toEqual([]);
      for (const genId of [
        activeGen.generationId,
        prevGen.generationId,
        pinnedGen.generationId,
      ]) {
        expect((await db.generations.get(genId))?.status).toBe('deleting');
        expect(
          await db.products.where('generationId').equals(genId).count(),
        ).toBe(2);
      }

      // 2. Direct `cleanupIncompleteStaging` with a pin on `pinnedGen` also skips all three.
      const retention = createRetention({
        now: clock.now,
        retainReadyForMs: 0,
        staleStagingMs: 60_000,
        database: () => db,
        requireDatabase: () => db,
        background: () => {},
        writerLock: () => marker.lock,
      });
      const pinnedRecord = (await db.generations.get(pinnedGen.generationId))!;
      const directPin = retention.createReader(pinnedRecord);
      try {
        await retention.cleanupIncompleteStaging();
        expect(await retention.collectUnderLock()).toEqual([]);

        for (const genId of [
          activeGen.generationId,
          prevGen.generationId,
          pinnedGen.generationId,
        ]) {
          expect((await db.generations.get(genId))?.status).toBe('deleting');
          expect(
            await db.products.where('generationId').equals(genId).count(),
          ).toBe(2);
        }
      } finally {
        directPin.release();
      }
    } finally {
      heldReader.release();
      store.close();
      db.close();
      marker.db.close();
    }
  }, 15_000);

  it('aborts sweepGenerationRows mid-sweep if a generation becomes protected between chunks', async () => {
    const name = uniqueName('gc-guard-mid-sweep-pin');
    const clock = testClock();
    const store = testStore({ name, now: clock.now, retainReadyForMs: 60_000 });
    const victim = await multiChunkGcBundle('victim', DELETE_CHUNK_SIZE + 25);
    const prev = await bundle('prev');
    const active = await bundle('active');

    await store.updates.stageAndActivate(victim.manifest, victim.text);
    await store.updates.stageAndActivate(prev.manifest, prev.text);
    await store.updates.stageAndActivate(active.manifest, active.text);
    clock.tick(120_000);
    store.close();

    const db = await testDatabase(name);
    const marker = await testMarkerLock(name, clock.now, { ttlMs: 60_000 });
    const realSetTimeout = globalThis.setTimeout;
    let protectedMidSweep = false;
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      callback: () => void,
      ms?: number,
    ) => {
      if (!protectedMidSweep && ms === 0) {
        protectedMidSweep = true;
        // Simulate `victim` becoming `previousGenerationId` between chunks.
        void db.meta
          .update('dataset-state', {
            previousGenerationId: victim.generationId,
          })
          .then(() => {
            realSetTimeout(callback, 0);
          });
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(callback, ms);
    }) as typeof setTimeout);

    try {
      const retention = createRetention({
        now: clock.now,
        retainReadyForMs: 60_000,
        staleStagingMs: 60_000,
        database: () => db,
        requireDatabase: () => db,
        background: () => {},
        writerLock: () => marker.lock,
      });

      const removed = await retention.collectUnderLock();
      expect(removed).toEqual([]);
      expect(protectedMidSweep).toBe(true);
      // Metadata row and remaining product rows were NOT finalized/deleted.
      expect(await db.generations.get(victim.generationId)).toBeDefined();
      expect(
        await db.products
          .where('generationId')
          .equals(victim.generationId)
          .count(),
      ).toBeGreaterThan(0);
    } finally {
      timeoutSpy.mockRestore();
      db.close();
      marker.db.close();
    }
  }, 15_000);

  it('never tombstones or sweeps active, previous, or pinned generations via deleteGenerationRows, cleanupPartial, or re-staging', async () => {
    const name = uniqueName('gc-guard-explicit-delete');
    const clock = testClock();
    const store = testStore({ name, now: clock.now, retainReadyForMs: 0 });
    const pinnedGen = await bundle('pinned');
    const prevGen = await bundle('prev');
    const activeGen = await bundle('active');

    await store.updates.stageAndActivate(pinnedGen.manifest, pinnedGen.text);
    const heldReader = (await store.openPinnedReader(pinnedGen.generationId))!;
    await store.updates.stageAndActivate(prevGen.manifest, prevGen.text);
    await store.updates.stageAndActivate(activeGen.manifest, activeGen.text);

    const db = await testDatabase(name);
    const marker = await testMarkerLock(name, clock.now, { ttlMs: 60_000 });
    try {
      // 1. Direct `deleteGenerationRows` refuses active, previous, and pinned generations
      //    without setting `status: 'deleting'` or deleting any rows.
      const retention = createRetention({
        now: clock.now,
        retainReadyForMs: 0,
        staleStagingMs: 60_000,
        database: () => db,
        requireDatabase: () => db,
        background: () => {},
        writerLock: () => marker.lock,
      });
      const pinnedRecord = (await db.generations.get(pinnedGen.generationId))!;
      const directPin = retention.createReader(pinnedRecord);
      try {
        for (const genId of [
          activeGen.generationId,
          prevGen.generationId,
          pinnedGen.generationId,
        ]) {
          await expect(retention.deleteGenerationRows(genId)).resolves.toBe(
            false,
          );
          expect((await db.generations.get(genId))?.status).toBe('ready');
          expect(
            await db.products.where('generationId').equals(genId).count(),
          ).toBe(2);
        }
      } finally {
        directPin.release();
      }

      // 2. Re-staging an evicted active generation recovers in place WITHOUT
      //    tombstoning (`status: 'deleting'`) or sweeping via `deleteGenerationRows`.
      const productId = activeGen.productIds['SP-FICTIVOL']!;
      await db.products.delete([activeGen.generationId, productId]);
      const statusesObserved: string[] = [];
      const originalUpdate = db.generations.update.bind(db.generations);
      const updateSpy = vi
        .spyOn(db.generations, 'update')
        .mockImplementation((key, changes) => {
          if (
            key === activeGen.generationId &&
            typeof changes === 'object' &&
            changes !== null &&
            'status' in changes
          ) {
            statusesObserved.push(String(changes.status));
          }
          return originalUpdate(key, changes);
        });
      try {
        const recovered = await store.updates.stageAndActivate(
          activeGen.manifest,
          activeGen.text,
        );
        expect(recovered).toMatchObject({
          status: 'ready',
          generation: { generationId: activeGen.generationId },
        });
        expect(statusesObserved).not.toContain('deleting');
      } finally {
        updateSpy.mockRestore();
      }

      // 3. Re-staging a pinned evicted generation is refused without tombstoning or sweeping it.
      await db.products.delete([
        pinnedGen.generationId,
        pinnedGen.productIds['SP-FICTIVOL']!,
      ]);
      const pinnedReinstall = await store.updates.stageBundle(
        pinnedGen.manifest,
        pinnedGen.text,
      );
      expect(pinnedReinstall).toMatchObject({
        status: 'update-failed',
        reason: 'writer-busy',
      });
      expect((await db.generations.get(pinnedGen.generationId))?.status).toBe(
        'ready',
      );
      // Remaining untouched row of the pinned generation was NOT swept.
      expect(
        await db.products
          .where('generationId')
          .equals(pinnedGen.generationId)
          .count(),
      ).toBe(1);

      // 4. Failed activation / `cleanupPartial` on a protected generation whose
      //    status was corrupted to `'staging'` does not tombstone or sweep it.
      await db.generations.update(prevGen.generationId, { status: 'staging' });
      const failedActivate = await store.updates.activate(prevGen.generationId);
      expect(failedActivate).toMatchObject({
        status: 'update-failed',
        reason: 'interrupted',
      });
      expect((await db.generations.get(prevGen.generationId))?.status).toBe(
        'staging',
      );
      expect(
        await db.products
          .where('generationId')
          .equals(prevGen.generationId)
          .count(),
      ).toBe(2);
    } finally {
      heldReader.release();
      store.close();
      db.close();
      marker.db.close();
    }
  }, 15_000);

  it('recovers active generation when in-place repair is interrupted by QuotaExceededError, reopened, and retried', async () => {
    const name = uniqueName('repair-active-quota-retry');
    const clock = testClock();
    const prev = await bundle('prev', {
      products: [
        {
          key: 'SP-FICTIVOL',
          name: 'Fictivol',
          ingredientKeys: ['AI-FICTIVOLINUM'],
        },
        {
          key: 'SP-PREVONLY',
          name: 'Prevonly',
          ingredientKeys: ['AI-PLACEBEXIUM'],
        },
      ],
    });
    const active = await bundle('active', {
      products: [
        {
          key: 'SP-FICTIVOL',
          name: 'Fictivol',
          ingredientKeys: ['AI-FICTIVOLINUM'],
        },
        {
          key: 'SP-PLACEBEX',
          name: 'Placebex',
          ingredientKeys: ['AI-PLACEBEXIUM'],
        },
      ],
    });

    let failWithQuota = false;
    const store = testStore({
      name,
      now: clock.now,
      retainReadyForMs: 60_000,
      onStaged: ({ store: storeName }) => {
        if (failWithQuota && storeName === 'datasetVersions') {
          throw Object.assign(new Error('Synthetic quota during repair'), {
            name: 'QuotaExceededError',
          });
        }
      },
    });
    await store.updates.stageAndActivate(prev.manifest, prev.text);
    await store.updates.stageAndActivate(active.manifest, active.text);
    await store.preferences.addFavorite({
      productId: active.productIds['SP-FICTIVOL']!,
      lastKnownDisplayName: 'Fictivol active',
      lastKnownDatasetVersionId: active.generationId,
    });
    await store.preferences.addRecentSearch({
      query: 'placebex',
      lastKnownDatasetVersionId: active.generationId,
    });

    const db = await testDatabase(name);
    try {
      // Evict one product row from the active generation.
      await db.products.delete([
        active.generationId,
        active.productIds['SP-PLACEBEX']!,
      ]);

      // Track any status updates on protected generations to ensure neither is ever tombstoned.
      const statusesObserved: Array<{ key: string; status: string }> = [];
      const originalUpdate = db.generations.update.bind(db.generations);
      const updateSpy = vi
        .spyOn(db.generations, 'update')
        .mockImplementation((key, changes) => {
          if (
            typeof changes === 'object' &&
            changes !== null &&
            'status' in changes
          ) {
            statusesObserved.push({
              key: String(key),
              status: String(changes.status),
            });
          }
          return originalUpdate(key, changes);
        });

      try {
        // First repair attempt hits QuotaExceededError after `generations.put(record)` sets `staging`.
        failWithQuota = true;
        const quotaState = await store.updates.stageAndActivate(
          active.manifest,
          active.text,
        );
        expect(quotaState).toMatchObject({ status: 'storage-quota' });

        // Protected record stays `staging` (never `deleting`, never prematurely `ready`).
        expect((await db.generations.get(active.generationId))?.status).toBe(
          'staging',
        );
        expect((await db.generations.get(prev.generationId))?.status).toBe(
          'ready',
        );
        const metaAfterQuota = await db.meta.get('dataset-state');
        expect(metaAfterQuota?.activeGenerationId).toBe(active.generationId);
        expect(metaAfterQuota?.previousGenerationId).toBe(prev.generationId);

        // Fail-closed while unverified: active and pinned reads return null.
        expect(await store.openReader()).toBeNull();
        expect(await store.openPinnedReader(active.generationId)).toBeNull();

        // Close and reopen: startup cleanup must not tombstone or sweep `active`.
        store.close();
        const reopened = testStore({
          name,
          now: clock.now,
          retainReadyForMs: 60_000,
        });
        try {
          const openState = await reopened.open();
          expect(openState).toEqual({
            status: 'evicted',
            generationId: active.generationId,
          });
          expect((await db.generations.get(active.generationId))?.status).toBe(
            'staging',
          );
          expect(await reopened.openReader()).toBeNull();
          expect(
            await reopened.openPinnedReader(active.generationId),
          ).toBeNull();

          // Storage is available again: retry repair on the reopened store.
          const repairedState = await reopened.updates.stageAndActivate(
            active.manifest,
            active.text,
          );
          expect(repairedState).toMatchObject({
            status: 'ready',
            generation: { generationId: active.generationId },
          });

          // Repaired active generation is readable and offline-searchable.
          const reader = (await reopened.openReader())!;
          expect(reader).not.toBeNull();
          expect(
            (await reader.product(active.productIds['SP-PLACEBEX']!))
              ?.commercialName,
          ).toBe('Placebex active');
          const indexEntries = await reader.searchIndexEntries();
          expect(
            indexEntries.map((entry) => entry.foldedCommercialName).sort(),
          ).toEqual(['fictivol active', 'placebex active']);
          const hydrated = await reader.searchRecordsByIds([
            active.productIds['SP-PLACEBEX']!,
          ]);
          expect(hydrated[0]?.product.commercialName).toBe('Placebex active');
          expect(
            (await reader.productsByNamePrefix('placebex')).map(
              (product) => product.commercialName,
            ),
          ).toEqual(['Placebex active']);
          reader.release();

          // Pointers, previous generation, rollback, and favorites remain intact.
          const metaAfterRepair = await db.meta.get('dataset-state');
          expect(metaAfterRepair?.activeGenerationId).toBe(active.generationId);
          expect(metaAfterRepair?.previousGenerationId).toBe(prev.generationId);
          expect(await reopened.preferences.listFavorites()).toMatchObject([
            {
              productId: active.productIds['SP-FICTIVOL'],
              status: 'available',
            },
          ]);
          expect(await reopened.preferences.listRecentSearches()).toMatchObject(
            [{ query: 'placebex' }],
          );
          await expect(reopened.rollback()).resolves.toEqual({ ok: true });
          await expect(reopened.rollback()).resolves.toEqual({ ok: true });

          // Neither protected generation was ever tombstoned.
          expect(
            statusesObserved.filter((entry) => entry.status === 'deleting'),
          ).toEqual([]);
        } finally {
          reopened.close();
        }
      } finally {
        updateSpy.mockRestore();
      }
    } finally {
      store.close();
      db.close();
    }
  }, 15_000);

  it('recovers previous generation when in-place repair is interrupted by QuotaExceededError, reopened, and retried', async () => {
    const name = uniqueName('repair-previous-quota-retry');
    const clock = testClock();
    const prev = await bundle('prev', {
      products: [
        {
          key: 'SP-FICTIVOL',
          name: 'Fictivol',
          ingredientKeys: ['AI-FICTIVOLINUM'],
        },
        {
          key: 'SP-PREVONLY',
          name: 'Prevonly',
          ingredientKeys: ['AI-PLACEBEXIUM'],
        },
      ],
    });
    const active = await bundle('active', {
      products: [
        {
          key: 'SP-FICTIVOL',
          name: 'Fictivol',
          ingredientKeys: ['AI-FICTIVOLINUM'],
        },
        {
          key: 'SP-PLACEBEX',
          name: 'Placebex',
          ingredientKeys: ['AI-PLACEBEXIUM'],
        },
      ],
    });

    let failWithQuota = false;
    const store = testStore({
      name,
      now: clock.now,
      retainReadyForMs: 60_000,
      onStaged: ({ store: storeName }) => {
        if (failWithQuota && storeName === 'datasetVersions') {
          throw Object.assign(new Error('Synthetic quota during prev repair'), {
            name: 'QuotaExceededError',
          });
        }
      },
    });
    await store.updates.stageAndActivate(prev.manifest, prev.text);
    await store.updates.stageAndActivate(active.manifest, active.text);
    await store.preferences.addFavorite({
      productId: active.productIds['SP-FICTIVOL']!,
      lastKnownDisplayName: 'Fictivol active',
      lastKnownDatasetVersionId: active.generationId,
    });

    const db = await testDatabase(name);
    try {
      // Evict one product row from the previous generation.
      await db.products.delete([
        prev.generationId,
        prev.productIds['SP-PREVONLY']!,
      ]);

      const statusesObserved: Array<{ key: string; status: string }> = [];
      const originalUpdate = db.generations.update.bind(db.generations);
      const updateSpy = vi
        .spyOn(db.generations, 'update')
        .mockImplementation((key, changes) => {
          if (
            typeof changes === 'object' &&
            changes !== null &&
            'status' in changes
          ) {
            statusesObserved.push({
              key: String(key),
              status: String(changes.status),
            });
          }
          return originalUpdate(key, changes);
        });

      try {
        // First repair attempt on `prev` hits QuotaExceededError after `staging` is written.
        failWithQuota = true;
        const quotaState = await store.updates.stageAndActivate(
          prev.manifest,
          prev.text,
        );
        expect(quotaState).toMatchObject({
          status: 'storage-quota',
          generation: { generationId: active.generationId },
        });

        expect((await db.generations.get(prev.generationId))?.status).toBe(
          'staging',
        );
        expect((await db.generations.get(active.generationId))?.status).toBe(
          'ready',
        );
        const metaAfterQuota = await db.meta.get('dataset-state');
        expect(metaAfterQuota?.activeGenerationId).toBe(active.generationId);
        expect(metaAfterQuota?.previousGenerationId).toBe(prev.generationId);

        // Fail-closed for `prev`, while `active` stays usable.
        expect(await store.openPinnedReader(prev.generationId)).toBeNull();
        await expect(store.rollback()).resolves.toEqual({
          ok: false,
          reason: 'none',
        });
        const stillActiveReader = (await store.openReader())!;
        expect(stillActiveReader.generationId).toBe(active.generationId);
        stillActiveReader.release();

        // Close and reopen: `prev` is not tombstoned or swept; `active` stays ready.
        store.close();
        const reopened = testStore({
          name,
          now: clock.now,
          retainReadyForMs: 60_000,
        });
        try {
          const openState = await reopened.open();
          expect(openState).toMatchObject({
            status: 'ready',
            generation: { generationId: active.generationId },
          });
          expect((await db.generations.get(prev.generationId))?.status).toBe(
            'staging',
          );

          // Retry repair of `prev` once storage is available.
          const repairedState = await reopened.updates.stageAndActivate(
            prev.manifest,
            prev.text,
          );
          expect(repairedState).toMatchObject({
            status: 'ready',
            generation: { generationId: prev.generationId },
          });

          // Repaired `prev` is readable and offline-searchable; `active` is now `previousGenerationId`.
          const repairedReader = (await reopened.openReader())!;
          expect(repairedReader.generationId).toBe(prev.generationId);
          expect(
            (await repairedReader.product(prev.productIds['SP-PREVONLY']!))
              ?.commercialName,
          ).toBe('Prevonly prev');
          const entries = await repairedReader.searchIndexEntries();
          expect(
            entries.map((entry) => entry.foldedCommercialName).sort(),
          ).toEqual(['fictivol prev', 'prevonly prev']);
          expect(
            (await repairedReader.productsByNamePrefix('prevonly')).map(
              (product) => product.commercialName,
            ),
          ).toEqual(['Prevonly prev']);
          repairedReader.release();

          const metaAfterRepair = await db.meta.get('dataset-state');
          expect(metaAfterRepair?.activeGenerationId).toBe(prev.generationId);
          expect(metaAfterRepair?.previousGenerationId).toBe(
            active.generationId,
          );
          expect(await reopened.preferences.listFavorites()).toMatchObject([
            {
              productId: prev.productIds['SP-FICTIVOL'],
              status: 'available',
            },
          ]);

          // Rollback cleanly switches back to `active`.
          await expect(reopened.rollback()).resolves.toEqual({ ok: true });
          expect(reopened.getState()).toMatchObject({
            status: 'ready',
            generation: { generationId: active.generationId },
          });

          // Neither protected generation was ever tombstoned.
          expect(
            statusesObserved.filter((entry) => entry.status === 'deleting'),
          ).toEqual([]);
        } finally {
          reopened.close();
        }
      } finally {
        updateSpy.mockRestore();
      }
    } finally {
      store.close();
      db.close();
    }
  }, 15_000);

  it('still rejects re-staging a referenced generation in deleting status without deleting it', async () => {
    const name = uniqueName('repair-rejects-deleting');
    const clock = testClock();
    const store = testStore({ name, now: clock.now, retainReadyForMs: 60_000 });
    const active = await bundle('active');
    await store.updates.stageAndActivate(active.manifest, active.text);

    const db = await testDatabase(name);
    try {
      await db.generations.update(active.generationId, { status: 'deleting' });

      const retry = await store.updates.stageAndActivate(
        active.manifest,
        active.text,
      );
      expect(retry).toMatchObject({
        status: 'update-failed',
        reason: 'interrupted',
      });
      expect((await db.generations.get(active.generationId))?.status).toBe(
        'deleting',
      );
      expect(
        await db.products
          .where('generationId')
          .equals(active.generationId)
          .count(),
      ).toBe(2);
      expect(await store.openPinnedReader(active.generationId)).toBeNull();
    } finally {
      store.close();
      db.close();
    }
  }, 15_000);
});
