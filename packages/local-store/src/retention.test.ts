import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { createRetention } from './retention';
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
