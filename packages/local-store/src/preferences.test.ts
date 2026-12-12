import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import type { PublishedBundleLoader } from '@intermed/domain';
import {
  bundle,
  fakePublishedSource,
  sharedBus,
  testClock,
  testDatabase,
  testMarkerLock,
  testStore,
  uniqueName,
} from './test-support';

/** Lease TTL the clear tests pin on their marker locks (see `testMarkerLock`). */
const LEASE_TTL_MS = 60_000;

it('keeps favorites and recent searches through a replacement and a restart', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-PLACEBEX']!,
    lastKnownDisplayName: 'Placebex alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  await store.preferences.addRecentSearch({
    query: 'fictivol',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  expect(
    (await store.preferences.listFavorites()).map((entry) => entry.status),
  ).toEqual(['available', 'available']);

  const beta = await bundle('beta');
  await store.updates.stageAndActivate(beta.manifest, beta.text);
  const replaced = await store.preferences.listFavorites();
  expect(
    replaced.map((entry) => [
      entry.productId,
      entry.status,
      entry.lastKnownDisplayName,
    ]),
  ).toEqual([
    [alpha.productIds['SP-FICTIVOL'], 'available', 'Fictivol beta'],
    [alpha.productIds['SP-PLACEBEX'], 'available', 'Placebex beta'],
  ]);
  expect(replaced[0]?.lastKnownDatasetVersionId).toBe(beta.generationId);

  store.close();
  const restarted = testStore({ name });
  await restarted.open();
  expect(await restarted.preferences.listFavorites()).toHaveLength(2);
  expect(await restarted.preferences.listRecentSearches()).toMatchObject([
    { query: 'fictivol' },
  ]);
  expect(await restarted.preferences.listProductTombstones()).toEqual([]);
});

it('tombstones a removed favorite instead of remapping a similar product', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const favorited = [
    alpha.productIds['SP-FICTIVOL']!,
    alpha.productIds['SP-PLACEBEX']!,
  ];
  await store.preferences.addFavorite({
    productId: favorited[0]!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  await store.preferences.addFavorite({
    productId: favorited[1]!,
    lastKnownDisplayName: 'Placebex alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });

  // The replacement drops Placebex and publishes a similarly named product
  // under a different stable id. The favorite must not follow it.
  const beta = await bundle('beta', {
    products: [
      { key: 'SP-FICTIVOL', name: 'Fictivol' },
      { key: 'SP-PLACEBEX-NEXT', name: 'Placebex' },
    ],
  });
  await store.updates.stageAndActivate(beta.manifest, beta.text);

  const favorites = await store.preferences.listFavorites();
  expect(favorites.map((entry) => [entry.productId, entry.status])).toEqual([
    [favorited[0], 'available'],
    [favorited[1], 'removed'],
  ]);
  expect(favorites.map((entry) => entry.productId).sort()).toEqual(
    [...favorited].sort(),
  );
  expect(await store.preferences.listProductTombstones()).toMatchObject([
    {
      productId: favorited[1],
      lastKnownDisplayName: 'Placebex alpha',
    },
  ]);

  const gamma = await bundle('gamma', {
    products: [{ key: 'SP-FICTIVOL', name: 'Fictivol' }],
  });
  await store.updates.stageAndActivate(gamma.manifest, gamma.text);
  expect(await store.preferences.listFavorites()).toHaveLength(2);
  expect(await store.preferences.listProductTombstones()).toHaveLength(1);
});

it('resolves a favorite against the active generation when it is added', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const entry = await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'outdated label',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  expect(entry).toMatchObject({
    status: 'available',
    lastKnownDisplayName: 'Fictivol alpha',
  });

  await store.preferences.removeFavorite(alpha.productIds['SP-FICTIVOL']!);
  expect(await store.preferences.listFavorites()).toEqual([]);
  expect(await store.preferences.listProductTombstones()).toEqual([]);
});

it('clears every local dataset and preference record explicitly', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  await store.preferences.addRecentSearch({
    query: 'fictivol',
    lastKnownDatasetVersionId: alpha.generationId,
  });

  await store.preferences.clearAllLocalData();
  expect(store.getState()).toMatchObject({ status: 'never-downloaded' });
  expect(await store.preferences.listFavorites()).toEqual([]);
  expect(await store.preferences.listRecentSearches()).toEqual([]);
  expect(await store.preferences.listProductTombstones()).toEqual([]);
  expect(await store.openReader()).toBeNull();
});

it('downloads a fresh generation after clear-all-data', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  await store.preferences.addRecentSearch({
    query: 'fictivol',
    lastKnownDatasetVersionId: alpha.generationId,
  });

  expect(await store.preferences.clearAllLocalData()).toEqual({
    status: 'cleared',
  });
  expect(store.getState()).toMatchObject({ status: 'never-downloaded' });
  expect(await store.preferences.listFavorites()).toEqual([]);
  expect(await store.preferences.listRecentSearches()).toEqual([]);
  expect(await store.openReader()).toBeNull();

  // A fresh start after the clear: a new generation stages, activates and
  // reads, and preferences work again against it.
  const beta = await bundle('beta');
  await store.updates.stageAndActivate(beta.manifest, beta.text);
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: beta.generationId },
  });
  const reader = (await store.openReader())!;
  expect(await reader.productIds()).toHaveLength(2);
  expect(
    (await reader.product(beta.productIds['SP-FICTIVOL']!))?.commercialName,
  ).toBe('Fictivol beta');
  reader.release();

  await store.preferences.addFavorite({
    productId: beta.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol beta',
    lastKnownDatasetVersionId: beta.generationId,
  });
  expect(await store.preferences.listFavorites()).toMatchObject([
    { productId: beta.productIds['SP-FICTIVOL'], status: 'available' },
  ]);
});

it('orders recent searches by recency and can clear them', async () => {
  const clock = testClock();
  const store = testStore({ now: clock.now });
  await store.preferences.addRecentSearch({
    query: 'fictivol',
    lastKnownDatasetVersionId: null,
  });
  clock.tick(1000);
  await store.preferences.addRecentSearch({
    query: 'placebex',
    lastKnownDatasetVersionId: null,
  });
  expect(
    (await store.preferences.listRecentSearches()).map((entry) => entry.query),
  ).toEqual(['placebex', 'fictivol']);
  await store.preferences.clearRecentSearches();
  expect(await store.preferences.listRecentSearches()).toEqual([]);
});

it('trims a repeated search and moves its single entry to the top', async () => {
  const clock = testClock();
  const store = testStore({ now: clock.now });
  await store.preferences.addRecentSearch({
    query: '  fictivol  ',
    lastKnownDatasetVersionId: null,
  });
  clock.tick(1000);
  await store.preferences.addRecentSearch({
    query: 'placebex',
    lastKnownDatasetVersionId: null,
  });
  clock.tick(1000);
  await store.preferences.addRecentSearch({
    query: ' fictivol ',
    lastKnownDatasetVersionId: null,
  });

  const entries = await store.preferences.listRecentSearches();
  expect(entries.map((entry) => entry.query)).toEqual(['fictivol', 'placebex']);
  expect(entries[0]?.occurredAt).toBe('2026-06-01T00:00:02.000Z');
});

it('keeps ten recent searches on write and drops searches older than thirty days', async () => {
  const clock = testClock();
  const store = testStore({ now: clock.now });
  for (let index = 1; index <= 11; index += 1) {
    await store.preferences.addRecentSearch({
      query: `query-${index}`,
      lastKnownDatasetVersionId: null,
    });
    clock.tick(1000);
  }

  expect(
    (await store.preferences.listRecentSearches()).map((entry) => entry.query),
  ).toEqual([
    'query-11',
    'query-10',
    'query-9',
    'query-8',
    'query-7',
    'query-6',
    'query-5',
    'query-4',
    'query-3',
    'query-2',
  ]);

  clock.tick(30 * 24 * 60 * 60 * 1000 + 1);
  await store.preferences.addRecentSearch({
    query: 'fresh-query',
    lastKnownDatasetVersionId: null,
  });
  expect(await store.preferences.listRecentSearches()).toMatchObject([
    { query: 'fresh-query' },
  ]);
});

it('prunes expired and excess legacy rows when recent searches are read', async () => {
  const name = uniqueName();
  const clock = testClock();
  const store = testStore({ name, now: clock.now });
  const db = await testDatabase(name);
  const start = clock.now();
  await db.recentSearches.bulkPut([
    ...Array.from({ length: 12 }, (_, index) => {
      const number = index + 1;
      return {
        id: `legacy-${number}`,
        query: `legacy-${number}`,
        occurredAt: new Date(start + number * 1000).toISOString(),
        lastKnownDatasetVersionId: null,
      };
    }),
    {
      id: 'legacy-expired',
      query: 'expired-query',
      occurredAt: new Date(start - 30 * 24 * 60 * 60 * 1000 - 1).toISOString(),
      lastKnownDatasetVersionId: null,
    },
  ]);
  db.close();

  expect(
    (await store.preferences.listRecentSearches()).map((entry) => entry.query),
  ).toEqual([
    'legacy-12',
    'legacy-11',
    'legacy-10',
    'legacy-9',
    'legacy-8',
    'legacy-7',
    'legacy-6',
    'legacy-5',
    'legacy-4',
    'legacy-3',
  ]);
  const checked = await testDatabase(name);
  expect(await checked.recentSearches.count()).toBe(10);
  checked.close();
});

it('does not log favorite names, ids, or recent search queries', async () => {
  const store = testStore();
  const methods = ['debug', 'error', 'info', 'log', 'trace', 'warn'] as const;
  const spies = methods.map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );

  try {
    const alpha = await bundle('alpha');
    await store.updates.stageAndActivate(alpha.manifest, alpha.text);
    await store.preferences.addFavorite({
      productId: alpha.productIds['SP-FICTIVOL']!,
      lastKnownDisplayName: 'Fictivol alpha',
      lastKnownDatasetVersionId: alpha.generationId,
    });
    await store.preferences.listFavorites();
    await store.preferences.addRecentSearch({
      query: 'synthetic private query',
      lastKnownDatasetVersionId: alpha.generationId,
    });
    await store.preferences.listRecentSearches();

    expect(spies.every((spy) => spy.mock.calls.length === 0)).toBe(true);
  } finally {
    store.close();
    vi.restoreAllMocks();
  }
});

it('refuses clear-all while another tab is staging instead of racing it', async () => {
  const name = uniqueName();
  let reached: () => void = () => {};
  let release: () => void = () => {};
  const reachedStaging = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writer = testStore({
    name,
    onStaged: async ({ store }) => {
      if (store === 'ingredients') {
        reached();
        await blocked;
      }
    },
  });
  const other = testStore({ name });
  const alpha = await bundle('alpha');
  await other.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });

  const running = writer.updates.stageAndActivate(alpha.manifest, alpha.text);
  await reachedStaging;
  const cleared = await other.preferences.clearAllLocalData();

  release();
  await running;
  expect(writer.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: alpha.generationId },
  });
  expect(await other.openPinnedReader(alpha.generationId)).not.toBeNull();
  expect(await other.preferences.listFavorites()).toHaveLength(1);
  expect(cleared).toEqual({ status: 'refused', reason: 'writer-busy' });

  // Once the writer is done, the same clear runs under the writer lease.
  expect(await other.preferences.clearAllLocalData()).toEqual({
    status: 'cleared',
  });
  expect(other.getState()).toMatchObject({ status: 'never-downloaded' });
  expect(await other.preferences.listFavorites()).toEqual([]);
  expect(await other.openReader()).toBeNull();
});

it('aborts staging cleanly when the local data is cleared underneath it', async () => {
  const name = uniqueName();
  const clock = testClock();
  const stalled = await testMarkerLock(name, clock.now, {
    ttlMs: LEASE_TTL_MS,
  });
  let reached: () => void = () => {};
  let release: () => void = () => {};
  const reachedStaging = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writer = testStore({
    name,
    now: clock.now,
    lock: stalled.lock,
    onStaged: async ({ store }) => {
      if (store === 'ingredients') {
        reached();
        await blocked;
      }
    },
  });
  const clearer = testStore({ name, now: clock.now });
  const alpha = await bundle('alpha');

  const running = writer.updates.stageAndActivate(alpha.manifest, alpha.text);
  await reachedStaging;
  // The stalled writer's lease expires, so the clear may take the writer lock
  // and complete while staging is between two write batches.
  clock.tick(LEASE_TTL_MS + 1_000);
  const cleared = await clearer.preferences.clearAllLocalData();
  release();

  await expect(running).resolves.toMatchObject({
    status: 'update-failed',
    reason: 'local-data-cleared',
  });
  // The aborted staging left no orphaned rows and no generation record behind.
  expect(await stalled.db.generations.get(alpha.generationId)).toBeUndefined();
  expect(
    await stalled.db.products
      .where('generationId')
      .equals(alpha.generationId)
      .count(),
  ).toBe(0);
  expect(await clearer.openReader()).toBeNull();
  expect(clearer.getState()).toMatchObject({ status: 'never-downloaded' });
  expect(cleared).toEqual({ status: 'cleared' });
});

it('clears the tombstone when a tombstoned product comes back', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });

  // Generation 2 drops the product: the favorite is tombstoned.
  const beta = await bundle('beta', {
    products: [{ key: 'SP-PLACEBEX', name: 'Placebex' }],
  });
  await store.updates.stageAndActivate(beta.manifest, beta.text);
  expect(await store.preferences.listProductTombstones()).toHaveLength(1);
  expect((await store.preferences.listFavorites())[0]).toMatchObject({
    status: 'removed',
  });

  // Generation 3 publishes the same stable product id again: the tombstone is
  // gone and the favorite is available again. A similar product under another
  // id is never adopted.
  const gamma = await bundle('gamma', {
    products: [
      { key: 'SP-FICTIVOL', name: 'Fictivol' },
      { key: 'SP-PLACEBEX', name: 'Placebex' },
    ],
  });
  await store.updates.stageAndActivate(gamma.manifest, gamma.text);
  expect(await store.preferences.listProductTombstones()).toEqual([]);
  expect((await store.preferences.listFavorites())[0]).toMatchObject({
    status: 'available',
    lastKnownDisplayName: 'Fictivol gamma',
    lastKnownDatasetVersionId: gamma.generationId,
  });
});

it('drops a superseded reconciliation retry instead of overwriting newer favorites', async () => {
  const alpha = await bundle('alpha');
  const beta = await bundle('beta', {
    products: [{ key: 'SP-PLACEBEX', name: 'Placebex' }],
  });
  const gamma = await bundle('gamma');
  let failBeta = false;
  const store = testStore({
    onMaintenance: (task) => {
      if (
        failBeta &&
        task.kind === 'preference-reconciliation' &&
        task.generationId === beta.generationId
      )
        throw new Error('Synthetic interruption');
    },
  });
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });

  // Beta drops the product and its reconciliation fails, so it stays queued.
  failBeta = true;
  await store.updates.stageAndActivate(beta.manifest, beta.text);
  expect(store.maintenance.getStatus().pending).toBe(true);

  // Gamma publishes the product again and reconciles it as available.
  failBeta = false;
  await store.updates.stageAndActivate(gamma.manifest, gamma.text);
  expect((await store.preferences.listFavorites())[0]).toMatchObject({
    status: 'available',
    lastKnownDisplayName: 'Fictivol gamma',
  });

  // The queued retry belongs to a superseded generation: running it must not
  // write beta's tombstones and names over gamma's reconciliation.
  await store.maintenance.retry();
  expect((await store.preferences.listFavorites())[0]).toMatchObject({
    status: 'available',
    lastKnownDisplayName: 'Fictivol gamma',
  });
  expect(await store.preferences.listProductTombstones()).toEqual([]);
  expect(store.maintenance.getStatus().pending).toBe(false);
});

it('keeps reconciling other favorites when one product fails', async () => {
  const name = uniqueName();
  const alpha = await bundle('alpha');
  const beta = await bundle('beta', {
    products: [{ key: 'SP-SYNTHETICA', name: 'Synthetica' }],
  });
  const clock = testClock();
  let failNext = false;
  const now = () => {
    // The first tombstone write after the activation broadcast is poisoned:
    // that one product fails while the next one must still be reconciled.
    if (failNext) {
      failNext = false;
      throw Object.assign(new Error('Synthetic quota'), {
        name: 'QuotaExceededError',
      });
    }
    return clock.now();
  };
  const events = sharedBus();
  let broadcasts = 0;
  events.subscribe(() => {
    broadcasts += 1;
    failNext = broadcasts === 2;
  });
  const store = testStore({ name, events, now });
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-PLACEBEX']!,
    lastKnownDisplayName: 'Placebex alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });

  await store.updates.stageAndActivate(beta.manifest, beta.text);
  // The first favorite's item failed; the second one was still reconciled.
  expect(
    (await store.preferences.listFavorites()).map((entry) => [
      entry.productId,
      entry.status,
    ]),
  ).toEqual([
    [alpha.productIds['SP-FICTIVOL'], 'available'],
    [alpha.productIds['SP-PLACEBEX'], 'removed'],
  ]);
  expect(
    (await store.preferences.listProductTombstones()).map(
      (row) => row.productId,
    ),
  ).toEqual([alpha.productIds['SP-PLACEBEX']]);

  // The failure is reported and the generation is not marked reconciled, so
  // the work stays pending and is retried later.
  expect(store.maintenance.getStatus()).toMatchObject({
    pending: true,
    lastFailure: { reason: 'storage-quota' },
  });
  const meta = (await (await testDatabase(name)).meta.get('dataset-state'))!;
  expect(meta.reconciledGenerationId).not.toBe(beta.generationId);

  await store.maintenance.retry();
  expect(store.maintenance.getStatus().pending).toBe(false);
  expect(
    (await store.preferences.listFavorites()).map((entry) => entry.status),
  ).toEqual(['removed', 'removed']);
  expect(await store.preferences.listProductTombstones()).toHaveLength(2);
});

it('keeps a favorite removed that was deleted while reconciliation ran', async () => {
  const alpha = await bundle('alpha');
  const beta = await bundle('beta', {
    products: [{ key: 'SP-PLACEBEX', name: 'Placebex' }],
  });
  const clock = testClock();
  let armed = false;
  let removeFavorite: () => void = () => {};
  const now = () => {
    // The first clock read after the activation broadcast is the tombstone
    // write of the post-commit reconciliation: that is when the favorite is
    // removed from another code path.
    if (armed) {
      armed = false;
      removeFavorite();
    }
    return clock.now();
  };
  const events = sharedBus();
  let broadcasts = 0;
  events.subscribe(() => {
    broadcasts += 1;
    // The second activation broadcast is the one whose reconciliation must
    // interleave with the removal.
    armed = broadcasts === 2;
  });
  const store = testStore({ name: uniqueName(), events, now });
  removeFavorite = () => {
    void store.preferences.removeFavorite(alpha.productIds['SP-FICTIVOL']!);
  };
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });

  await store.updates.stageAndActivate(beta.manifest, beta.text);
  expect(await store.preferences.listFavorites()).toEqual([]);
  expect(await store.preferences.listProductTombstones()).toMatchObject([
    { productId: alpha.productIds['SP-FICTIVOL'] },
  ]);
});

it('never lets a download resume into a completed clear', async () => {
  const name = uniqueName();
  const clock = testClock();
  const stalled = await testMarkerLock(name, clock.now, {
    ttlMs: LEASE_TTL_MS,
  });
  const alpha = await bundle('alpha');
  let reachedLoad: () => void = () => {};
  let releaseBundle: () => void = () => {};
  const loadReached = new Promise<void>((resolve) => {
    reachedLoad = resolve;
  });
  const bundleHeld = new Promise<void>((resolve) => {
    releaseBundle = resolve;
  });
  const source = fakePublishedSource(alpha);
  const loader: PublishedBundleLoader = {
    loadBundle: async (descriptor) => {
      const result = await source.loader.loadBundle(descriptor);
      reachedLoad();
      await bundleHeld;
      return result;
    },
  };
  const writer = testStore({
    name,
    now: clock.now,
    lock: stalled.lock,
    reader: source.reader,
    loader,
  });
  const clearer = testStore({ name, now: clock.now });

  const running = writer.updates.downloadAndActivate();
  await loadReached;
  // The download waits for the bundle while its lease expires; the clear takes
  // the writer lock and completes.
  clock.tick(LEASE_TTL_MS + 1_000);
  const cleared = await clearer.preferences.clearAllLocalData();
  releaseBundle();

  await expect(running).resolves.toMatchObject({ status: 'never-downloaded' });
  expect(writer.getState()).toMatchObject({ status: 'never-downloaded' });
  expect(await stalled.db.generations.toArray()).toEqual([]);
  expect(
    await stalled.db.products
      .where('generationId')
      .equals(alpha.generationId)
      .count(),
  ).toBe(0);
  expect(cleared).toEqual({ status: 'cleared' });
});

it('maps withdrawn, removed, and unresolved products to non-available favorite statuses and tracks renames and snapshots', async () => {
  const store = testStore();
  const alpha = await bundle('alpha', {
    products: [
      {
        key: 'SP-ACTIVE',
        name: 'Fictivol',
        strengthText: '250 mg',
      },
      {
        key: 'SP-WITHDRAWN',
        name: 'Placebex',
        strengthText: '500 mg',
      },
      {
        key: 'SP-UNRESOLVED',
        name: 'Synthetica',
        strengthText: '100 mg',
      },
      {
        key: 'SP-REMOVED-ROW',
        name: 'Removex',
        strengthText: '50 mg',
      },
    ],
  });
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);

  for (const [key, displayName, strength] of [
    ['SP-ACTIVE', 'Fictivol alpha', '250 mg'],
    ['SP-WITHDRAWN', 'Placebex alpha', '500 mg'],
    ['SP-UNRESOLVED', 'Synthetica alpha', '100 mg'],
    ['SP-REMOVED-ROW', 'Removex alpha', '50 mg'],
  ] as const) {
    await store.preferences.addFavorite({
      productId: alpha.productIds[key]!,
      lastKnownDisplayName: displayName,
      lastKnownDatasetVersionId: alpha.generationId,
      lastKnownStrengthText: strength,
      lastKnownDosageForm: 'fictional tablet alpha',
    });
  }

  const beta = await bundle('beta', {
    products: [
      {
        key: 'SP-ACTIVE',
        name: 'Fictivol Renamed',
        strengthText: '250 mg',
      },
      {
        key: 'SP-WITHDRAWN',
        name: 'Placebex',
        strengthText: '500 mg',
        authorizationStatus: 'Withdrawn by authority',
      },
      {
        key: 'SP-UNRESOLVED',
        name: 'Synthetica',
        strengthText: '100 mg',
        status: 'unresolved',
      },
      {
        key: 'SP-REMOVED-ROW',
        name: 'Removex',
        strengthText: '50 mg',
        status: 'removed',
      },
    ],
  });
  await store.updates.stageAndActivate(beta.manifest, beta.text);

  const favorites = await store.preferences.listFavorites();
  const byId = new Map(favorites.map((entry) => [entry.productId, entry]));

  expect(byId.get(alpha.productIds['SP-ACTIVE']!)).toMatchObject({
    status: 'available',
    lastKnownDisplayName: 'Fictivol Renamed beta',
    previousDisplayName: 'Fictivol alpha',
    lastKnownStrengthText: '250 mg',
    lastKnownDosageForm: 'fictional tablet beta',
    lastKnownProductStatus: 'active',
  });
  expect(byId.get(alpha.productIds['SP-WITHDRAWN']!)).toMatchObject({
    status: 'withdrawn-or-suspended',
    lastKnownDisplayName: 'Placebex beta',
    previousDisplayName: 'Placebex alpha',
    lastKnownStrengthText: '500 mg',
    lastKnownDosageForm: 'fictional tablet beta',
    lastKnownAuthorizationStatus: 'Withdrawn by authority',
  });
  expect(byId.get(alpha.productIds['SP-UNRESOLVED']!)).toMatchObject({
    status: 'unresolved',
    lastKnownProductStatus: 'unresolved',
    lastKnownStrengthText: '100 mg',
  });
  expect(byId.get(alpha.productIds['SP-REMOVED-ROW']!)).toMatchObject({
    status: 'removed',
    lastKnownProductStatus: 'removed',
    lastKnownStrengthText: '50 mg',
  });

  // Dropping SP-ACTIVE in gamma preserves its strength and dosage form snapshot.
  const gamma = await bundle('gamma', {
    products: [{ key: 'SP-WITHDRAWN', name: 'Placebex' }],
  });
  await store.updates.stageAndActivate(gamma.manifest, gamma.text);
  const afterDrop = (await store.preferences.listFavorites()).find(
    (entry) => entry.productId === alpha.productIds['SP-ACTIVE'],
  );
  expect(afterDrop).toMatchObject({
    status: 'removed',
    lastKnownDisplayName: 'Fictivol Renamed beta',
    previousDisplayName: 'Fictivol alpha',
    lastKnownStrengthText: '250 mg',
    lastKnownDosageForm: 'fictional tablet beta',
  });
});

it('loads and reconciles legacy Dexie v1 favorite records that omit snapshot fields', async () => {
  const name = uniqueName();
  const alpha = await bundle('alpha');
  const db = await testDatabase(name);
  await db.favorites.put({
    productId: alpha.productIds['SP-FICTIVOL']!,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastKnownDisplayName: 'Fictivol legacy',
    lastKnownDatasetVersionId: null,
    status: 'available',
  });
  db.close();

  const store = testStore({ name });
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  expect(await store.preferences.listFavorites()).toMatchObject([
    {
      productId: alpha.productIds['SP-FICTIVOL'],
      status: 'available',
      lastKnownDisplayName: 'Fictivol alpha',
      previousDisplayName: 'Fictivol legacy',
      lastKnownStrengthText: '500 mg',
      lastKnownDosageForm: 'fictional tablet alpha',
    },
  ]);
});
