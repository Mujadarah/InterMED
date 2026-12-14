import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import {
  MEDICATION_CATALOGUE_SCHEMA_VERSION,
  MedicationDetailIntegrityError,
} from '@intermed/domain';
import type { DatasetStoreEvent } from './events';
import type { DatasetWriterLock, WriterLease } from './locks';
import * as retentionModule from './retention';
import type { GenerationRecord } from './schema';
import { STALE_STAGING_MS } from './store';
import { SYNTHETIC_DATASET } from './synthetic-bundle';
import { STAGING_CHUNK_SIZE } from './update-pipeline';
import {
  bundle,
  fakePublishedSource,
  integrityBrokenBundle,
  sharedBus,
  testClock,
  testDatabase,
  testMarkerLock,
  testStore,
  uniqueName,
  versionMismatchBundle,
} from './test-support';
import { checkBundle } from './validate';

/** A generation record planted as a crash or corruption would leave it. */
function plantedRecord(
  generationId: string,
  fields: Partial<GenerationRecord> = {},
): GenerationRecord {
  return {
    generationId,
    dataset: SYNTHETIC_DATASET,
    version: 'synthetic-planted',
    schemaVersion: MEDICATION_CATALOGUE_SCHEMA_VERSION,
    sourceIds: ['source.synthetic'],
    publishedAt: null,
    importedAt: '2026-06-01T00:00:00.000Z',
    downloadedAt: '2026-06-01T00:00:00.000Z',
    checksum: 'planted-by-test',
    coverage: 'Synthetic development fixture (not for clinical use)',
    recordCounts: { products: 2 },
    synthetic: true,
    status: 'staging',
    stagedAt: '2026-06-01T00:00:00.000Z',
    readyAt: null,
    lastUsedAt: null,
    ...fields,
  };
}

it('stages and activates a bundle, then reads the same generation after a restart', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: {
      generationId: alpha.generationId,
      version: 'synthetic-alpha',
      dataset: alpha.dataset,
      synthetic: true,
    },
  });

  store.close();
  const restarted = testStore({ name });
  await restarted.open();
  expect(restarted.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: alpha.generationId },
  });
  const reader = await restarted.openReader();
  expect(reader).not.toBeNull();
  const product = await reader!.product(alpha.productIds['SP-FICTIVOL']!);
  expect(product?.commercialName).toBe('Fictivol alpha');
});

it('keeps staged rows invisible until one atomic pointer switch', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  const beta = await bundle('beta');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);

  await store.updates.stageBundle(beta.manifest, beta.text);
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: alpha.generationId },
  });
  const reader = await store.openReader();
  const stagedProduct = await reader!.product(beta.productIds['SP-FICTIVOL']!);
  expect(stagedProduct?.commercialName).toBe('Fictivol alpha');

  await store.updates.activate(beta.generationId);
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: beta.generationId },
  });
  const activated = await store.openReader();
  expect(
    (await activated!.product(beta.productIds['SP-FICTIVOL']!))?.commercialName,
  ).toBe('Fictivol beta');
});

it('is idempotent when the same generation is staged twice', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: alpha.generationId },
  });
  const reader = await store.openReader();
  expect(await reader!.productIds()).toHaveLength(2);
});

it('rejects a corrupted bundle, keeps the previous generation and stages nothing', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const beta = await bundle('beta');
  const corrupted = `${beta.text}corrupted`;

  await store.updates.stageBundle(beta.manifest, corrupted);
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'checksum-mismatch',
    generation: { generationId: alpha.generationId },
  });
  expect(await store.openPinnedReader(beta.generationId)).toBeNull();
  const reader = await store.openReader();
  expect(reader?.generationId).toBe(alpha.generationId);
});

it('fails the update, not the pipeline, when the transport digest cannot be computed', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const beta = await bundle('beta');

  // A context without Web Crypto (or a rejecting digest) must not strand the
  // pipeline in `staging`: the update resolves as failed, never rejects, and
  // the previously active generation stays active and readable.
  const digest = vi
    .spyOn(globalThis.crypto.subtle, 'digest')
    .mockRejectedValue(new Error('Synthetic digest failure'));
  try {
    const state = await store.updates.stageAndActivate(
      beta.manifest,
      beta.text,
    );
    expect(state).toMatchObject({
      status: 'update-failed',
      reason: 'checksum-mismatch',
    });
    expect(store.getState()).toMatchObject({
      status: 'update-failed',
      reason: 'checksum-mismatch',
      generation: { generationId: alpha.generationId },
    });
  } finally {
    digest.mockRestore();
  }
  expect((await store.openReader())?.generationId).toBe(alpha.generationId);
});

it('rejects a bundle that fails referential integrity', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const beta = await bundle('beta');
  const broken = await integrityBrokenBundle(beta);

  await store.updates.stageBundle(broken.manifest, broken.text);
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'integrity-failed',
    generation: { generationId: alpha.generationId },
  });
  expect(await store.openPinnedReader(beta.generationId)).toBeNull();
});

it('rejects published count mismatches against the bundle', async () => {
  const store = testStore();
  const beta = await bundle('beta');
  await store.updates.stageBundle(
    {
      ...beta.manifest,
      recordCounts: { ...beta.manifest.recordCounts, products: 99 },
    },
    beta.text,
  );
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'count-mismatch',
    generation: null,
  });
});

it('rejects an unsupported manifest schema or client requirement', async () => {
  const store = testStore();
  const beta = await bundle('beta');
  await store.updates.stageBundle(
    { ...beta.manifest, schemaVersion: 'medication-catalogue-9' },
    beta.text,
  );
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'incompatible-schema',
  });
  await store.updates.stageBundle(
    { ...beta.manifest, minimumClientVersion: '9.0.0' },
    beta.text,
  );
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'incompatible-schema',
  });
});

it('rejects a manifest that is not for this dataset or has no expected counts', async () => {
  const store = testStore();
  const beta = await bundle('beta');
  await store.updates.stageBundle(
    { ...beta.manifest, dataset: 'another-dataset' },
    beta.text,
  );
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'invalid-manifest',
  });
  await store.updates.stageBundle(
    { ...beta.manifest, recordCounts: {} },
    beta.text,
  );
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'invalid-manifest',
  });
});

it('rejects a bundle that does not identify the manifest generation', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  const beta = await bundle('beta');
  // A correctly checksummed bundle published under another generation's id.
  await store.updates.stageBundle(
    { ...beta.manifest, checksum: alpha.manifest.checksum },
    alpha.text,
  );
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'invalid-bundle',
    generation: null,
  });
});

it('keeps the old active generation when staging is interrupted', async () => {
  let interrupt = false;
  const store = testStore({
    onStaged: ({ store: stagedStore }) => {
      if (interrupt && stagedStore === 'ingredients')
        throw new Error('Synthetic interruption');
    },
  });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const beta = await bundle('beta');
  interrupt = true;

  await store.updates.stageBundle(beta.manifest, beta.text);
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'interrupted',
    generation: { generationId: alpha.generationId },
  });
  expect(await store.openPinnedReader(beta.generationId)).toBeNull();
  const reader = await store.openReader();
  expect(
    (await reader!.product(alpha.productIds['SP-FICTIVOL']!))?.commercialName,
  ).toBe('Fictivol alpha');
});

it('keeps the old active generation on a quota error and reports storage-quota', async () => {
  let fillQuota = false;
  const store = testStore({
    onStaged: ({ store: stagedStore }) => {
      if (fillQuota && stagedStore === 'products')
        throw Object.assign(new Error('Synthetic quota'), {
          name: 'QuotaExceededError',
        });
    },
  });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const beta = await bundle('beta');
  fillQuota = true;

  await store.updates.stageBundle(beta.manifest, beta.text);
  expect(store.getState()).toMatchObject({
    status: 'storage-quota',
    generation: { generationId: alpha.generationId },
  });
  expect(await store.openPinnedReader(beta.generationId)).toBeNull();
  const reader = await store.openReader();
  expect(reader?.generationId).toBe(alpha.generationId);
});

it('downloads through the injected published source and reports size mismatches', async () => {
  const alpha = await bundle('alpha');
  const healthy = fakePublishedSource(alpha);
  const store = testStore(healthy);
  await store.updates.downloadAndActivate();
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: alpha.generationId },
  });

  const beta = await bundle('beta');
  const wrongSize = fakePublishedSource(beta, {
    descriptor: { ...beta.descriptor, byteSize: beta.descriptor.byteSize + 1 },
  });
  const secondStore = testStore(wrongSize);
  await secondStore.updates.downloadAndActivate();
  expect(secondStore.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'invalid-bundle',
    generation: null,
  });
});

it('reports bundle-unavailable when the loader receives malformed UTF-8 bytes', async () => {
  const alpha = await bundle('alpha');
  // A concrete loader must decode strictly and report `unavailable` instead
  // of a lossy replacement; the pipeline surfaces that as bundle-unavailable.
  const source = fakePublishedSource(alpha, {
    bytes: new Uint8Array([0x22, 0xff, 0x22]),
  });
  const store = testStore(source);

  await store.updates.downloadAndActivate();
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'bundle-unavailable',
    generation: null,
  });
  expect(await store.openReader()).toBeNull();
});

it('reports update-available after a background check and fails without touching data', async () => {
  const alpha = await bundle('alpha');
  const store = testStore(fakePublishedSource(alpha));
  await store.updates.downloadAndActivate();
  expect(store.getState()).toMatchObject({ status: 'ready' });

  await store.updates.checkForUpdate();
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: alpha.generationId },
  });

  const beta = await bundle('beta');
  const newer = testStore(fakePublishedSource(beta));
  await newer.updates.stageAndActivate(alpha.manifest, alpha.text);
  await newer.updates.checkForUpdate();
  expect(newer.getState()).toMatchObject({
    status: 'update-available',
    generation: { generationId: alpha.generationId },
    candidate: { generationId: beta.generationId, version: 'synthetic-beta' },
  });

  const broken = testStore(
    fakePublishedSource(beta, { manifestStatus: 'unavailable' }),
  );
  await broken.updates.stageAndActivate(alpha.manifest, alpha.text);
  await broken.updates.checkForUpdate();
  expect(broken.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'manifest-unavailable',
    generation: { generationId: alpha.generationId },
  });

  const absent = testStore(
    fakePublishedSource(beta, { manifestStatus: 'absent' }),
  );
  await absent.updates.stageAndActivate(alpha.manifest, alpha.text);
  await absent.updates.checkForUpdate();
  expect(absent.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: alpha.generationId },
  });
});

it('keeps a committed activation successful when preference reconciliation fails', async () => {
  const events = sharedBus();
  const posted: DatasetStoreEvent[] = [];
  events.subscribe((event) => {
    posted.push(event);
  });
  let failMaintenance = false;
  const store = testStore({
    events,
    onMaintenance: (task) => {
      if (failMaintenance && task.kind === 'preference-reconciliation')
        throw Object.assign(new Error('Synthetic quota'), {
          name: 'QuotaExceededError',
        });
    },
  });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  // The replacement drops the favorite, so reconciliation writes a tombstone.
  const beta = await bundle('beta', {
    products: [{ key: 'SP-PLACEBEX', name: 'Placebex' }],
  });
  failMaintenance = true;
  posted.length = 0;

  const state = await store.updates.stageAndActivate(beta.manifest, beta.text);
  expect(state).toMatchObject({
    status: 'ready',
    generation: { generationId: beta.generationId },
  });
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: beta.generationId },
  });
  expect(posted).toContainEqual({
    type: 'activated',
    generationId: beta.generationId,
  });
  // The maintenance failure is reported separately, never as a failed update.
  expect(store.maintenance.getStatus()).toMatchObject({
    pending: true,
    lastFailure: {
      task: {
        kind: 'preference-reconciliation',
        generationId: beta.generationId,
      },
      reason: 'storage-quota',
    },
  });

  failMaintenance = false;
  await store.maintenance.retry();
  expect(store.maintenance.getStatus().pending).toBe(false);
  expect(await store.preferences.listProductTombstones()).toMatchObject([
    {
      productId: alpha.productIds['SP-FICTIVOL'],
      lastKnownDisplayName: 'Fictivol alpha',
    },
  ]);
});

it('keeps a committed activation successful when post-commit collection fails', async () => {
  let failCollection = false;
  const store = testStore({
    onMaintenance: (task) => {
      if (failCollection && task.kind === 'generation-gc')
        throw Object.assign(new Error('Synthetic quota'), {
          name: 'QuotaExceededError',
        });
    },
  });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  failCollection = true;
  const beta = await bundle('beta');

  const state = await store.updates.stageAndActivate(beta.manifest, beta.text);
  expect(state).toMatchObject({
    status: 'ready',
    generation: { generationId: beta.generationId },
  });
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: beta.generationId },
  });
  expect(store.maintenance.getStatus()).toMatchObject({
    pending: true,
    lastFailure: { task: { kind: 'generation-gc' }, reason: 'storage-quota' },
  });

  failCollection = false;
  await store.maintenance.retry();
  expect(store.maintenance.getStatus().pending).toBe(false);
});

it('finishes a preference reconciliation that a crash interrupted', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  const beta = await bundle('beta', {
    products: [{ key: 'SP-PLACEBEX', name: 'Placebex' }],
  });
  await store.updates.stageAndActivate(beta.manifest, beta.text);
  expect(await store.preferences.listProductTombstones()).toHaveLength(1);

  // Rewind to the state a crash before reconciliation leaves behind: the
  // activation committed and the reconciliation marker still names the
  // previous generation.
  const crashed = await testDatabase(name);
  await crashed.tombstones.clear();
  await crashed.favorites.update(alpha.productIds['SP-FICTIVOL']!, {
    status: 'available',
  });
  await crashed.meta.update('dataset-state', {
    reconciledGenerationId: alpha.generationId,
  });
  crashed.close();
  store.close();

  const reopened = testStore({ name });
  await reopened.open();
  expect(await reopened.preferences.listProductTombstones()).toMatchObject([
    { productId: alpha.productIds['SP-FICTIVOL'] },
  ]);
  expect((await reopened.preferences.listFavorites())[0]).toMatchObject({
    status: 'removed',
  });
});

it('installs a manifest that declares only some counts', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);

  // A published manifest may declare only some counts: the missing ones are
  // never asserted, and the stored completeness marker covers every store.
  const beta = await bundle('beta');
  await store.updates.stageAndActivate(
    { ...beta.manifest, recordCounts: { products: 2 } },
    beta.text,
  );
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: beta.generationId },
  });
  const reader = (await store.openReader())!;
  expect(await reader.productIds()).toHaveLength(2);
  reader.release();

  // A declared count that does not match is still rejected.
  const delta = await bundle('delta');
  await store.updates.stageBundle(
    { ...delta.manifest, recordCounts: { products: 99 } },
    delta.text,
  );
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'count-mismatch',
  });
});

it('keeps a generation that becomes active while startup cleanup runs', async () => {
  const name = uniqueName();
  const clock = testClock();
  const writerLease = await testMarkerLock(name, clock.now, {
    ttlMs: 3_600_000,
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
    lock: writerLease.lock,
    onStaged: async ({ store }) => {
      if (store === 'ingredients') {
        reached();
        await blocked;
      }
    },
  });
  const alpha = await bundle('alpha');
  const running = writer.updates.stageAndActivate(alpha.manifest, alpha.text);
  await reachedStaging;
  // The half-written staging record looks abandoned to a scan that runs now.
  clock.tick(STALE_STAGING_MS + 1_000);

  const inner = (await testMarkerLock(name, clock.now, { ttlMs: 3_600_000 }))
    .lock;
  const interleaving: DatasetWriterLock = {
    withExclusiveUpdate: async (work) => {
      // The lease claim is the interleaving point: the writer completes and
      // activates before the startup cleanup is granted the lease.
      release();
      await running;
      return inner.withExclusiveUpdate(work);
    },
  };
  const cleaner = testStore({ name, now: clock.now, lock: interleaving });
  await cleaner.open();

  await running;
  expect((await cleaner.openReader())?.generationId).toBe(alpha.generationId);
  expect(await cleaner.openPinnedReader(alpha.generationId)).not.toBeNull();
});

it('refuses to activate a generation whose staging never completed', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const rows = await testDatabase(name);
  // A crash mid-stage leaves a record whose catalogue rows were never written.
  await rows.generations.put(plantedRecord('planted-staging'));

  await store.updates.activate('planted-staging');
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'interrupted',
    generation: { generationId: alpha.generationId },
  });
  expect((await store.openReader())?.generationId).toBe(alpha.generationId);
});

it('re-verifies the stored row counts before switching the pointer', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const rows = await testDatabase(name);
  // Marked complete, but the rows it promises are not there.
  await rows.generations.put(
    plantedRecord('short-generation', { status: 'staged' }),
  );

  await store.updates.activate('short-generation');
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'count-mismatch',
    generation: { generationId: alpha.generationId },
  });
  expect((await store.openReader())?.generationId).toBe(alpha.generationId);
});

it('removes an incomplete staging generation on the next open', async () => {
  const name = uniqueName();
  const seeded = testStore({ name });
  await seeded.open();
  const rows = await testDatabase(name);
  await rows.generations.put(plantedRecord('crashed-staging'));
  seeded.close();

  const reopened = testStore({ name });
  await reopened.open();
  expect(await rows.generations.get('crashed-staging')).toBeUndefined();
  expect(reopened.getState()).toMatchObject({ status: 'never-downloaded' });
});

it('recovers an evicted generation by re-downloading and replacing its rows', async () => {
  const name = uniqueName();
  const alpha = await bundle('alpha');
  const beta = await bundle('beta');
  const source = fakePublishedSource(alpha);
  const store = testStore({
    name,
    reader: source.reader,
    loader: source.loader,
  });
  await store.updates.stageAndActivate(beta.manifest, beta.text);
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const rows = await testDatabase(name);
  // Eviction: the product rows of the active generation are gone.
  await rows.products.where('generationId').equals(alpha.generationId).delete();
  store.close();

  const reopened = testStore({
    name,
    reader: source.reader,
    loader: source.loader,
  });
  await reopened.open();
  expect(reopened.getState()).toMatchObject({
    status: 'evicted',
    generationId: alpha.generationId,
  });
  expect(await reopened.openReader()).toBeNull();
  expect(await reopened.openPinnedReader(alpha.generationId)).toBeNull();

  // The next update re-downloads the same published version and replaces its
  // rows instead of skipping the download as already present.
  await reopened.updates.downloadAndActivate();
  expect(reopened.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: alpha.generationId },
  });
  const reader = (await reopened.openReader())!;
  expect(await reader.productIds()).toHaveLength(2);
  reader.release();
  // The replacement touched no other generation.
  expect(await reopened.openPinnedReader(beta.generationId)).not.toBeNull();
  expect(
    await rows.products.where('generationId').equals(beta.generationId).count(),
  ).toBeGreaterThan(0);
});

it('reconciles state to evicted mid-session when openReader observes deleted rows', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const rows = await testDatabase(name);
  const listener = vi.fn();
  const stop = store.subscribe(listener);

  await rows.products.where('generationId').equals(alpha.generationId).delete();
  listener.mockClear();

  expect(await store.openReader()).toBeNull();
  expect(store.getState()).toEqual({
    status: 'evicted',
    generationId: alpha.generationId,
  });
  expect(listener).toHaveBeenCalledTimes(1);
  stop();
});

it('reconciles state to evicted mid-session when openPinnedReader observes deleted rows', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const rows = await testDatabase(name);

  await rows.products.where('generationId').equals(alpha.generationId).delete();

  expect(await store.openPinnedReader(alpha.generationId)).toBeNull();
  expect(store.getState()).toEqual({
    status: 'evicted',
    generationId: alpha.generationId,
  });
});

it('reconciles state to evicted mid-session when productDetail throws MedicationDetailIntegrityError', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const reader = (await store.openReader())!;
  const rows = await testDatabase(name);

  await rows.ingredients
    .where('generationId')
    .equals(alpha.generationId)
    .delete();

  await expect(
    reader.productDetail(alpha.productIds['SP-FICTIVOL']!),
  ).rejects.toThrow(MedicationDetailIntegrityError);
  expect(store.getState()).toEqual({
    status: 'evicted',
    generationId: alpha.generationId,
  });
  reader.release();
});

it('reconciles state to evicted mid-session when searchRecordsByIds misses deleted product rows', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const reader = (await store.openReader())!;
  const rows = await testDatabase(name);

  await rows.products.where('generationId').equals(alpha.generationId).delete();

  expect(
    await reader.searchRecordsByIds([alpha.productIds['SP-FICTIVOL']!]),
  ).toEqual([]);
  expect(store.getState()).toEqual({
    status: 'evicted',
    generationId: alpha.generationId,
  });
  reader.release();
});

it('does not let a stale read-failure check overwrite a newer active generation', async () => {
  const name = uniqueName();
  const alpha = await bundle('alpha');
  const beta = await bundle('beta');
  let signalObserved: () => void = () => {};
  const observed = new Promise<void>((resolve) => {
    signalObserved = resolve;
  });
  let resumeCount: () => void = () => {};
  const countMayResume = new Promise<void>((resolve) => {
    resumeCount = resolve;
  });
  const createRetention = retentionModule.createRetention;
  let delayFirstMissingCount = false;
  const spy = vi
    .spyOn(retentionModule, 'createRetention')
    .mockImplementation((deps) => {
      const retention = createRetention(deps);
      return {
        ...retention,
        async countsMatch(generation, table) {
          const matches = await retention.countsMatch(generation, table);
          if (
            !matches &&
            generation.generationId === alpha.generationId &&
            delayFirstMissingCount
          ) {
            delayFirstMissingCount = false;
            signalObserved();
            await countMayResume;
          }
          return matches;
        },
      };
    });
  const store = testStore({ name });
  try {
    await store.updates.stageAndActivate(alpha.manifest, alpha.text);
    const reader = (await store.openReader())!;
    const rows = await testDatabase(name);
    await rows.products
      .where('generationId')
      .equals(alpha.generationId)
      .delete();
    delayFirstMissingCount = true;

    const search = reader.searchRecordsByIds([
      alpha.productIds['SP-FICTIVOL']!,
    ]);
    await observed;
    await store.updates.stageAndActivate(beta.manifest, beta.text);
    const activated = store.getState();
    expect(activated).toMatchObject({
      status: 'ready',
      generation: { generationId: beta.generationId },
    });

    resumeCount();
    await expect(search).resolves.toEqual([]);
    expect(store.getState()).toBe(activated);
    reader.release();
  } finally {
    resumeCount();
    store.close();
    spy.mockRestore();
  }
});

it('does not overwrite in-progress staging state when openReader fails mid-session', async () => {
  const name = uniqueName();
  const alpha = await bundle('alpha');
  const beta = await bundle('beta');
  let checkedDuringStaging = false;
  const store = testStore({
    name,
    onStaged: async (progress) => {
      if (progress.generationId !== beta.generationId || checkedDuringStaging)
        return;
      checkedDuringStaging = true;
      const rows = await testDatabase(name);
      await rows.products
        .where('generationId')
        .equals(alpha.generationId)
        .delete();
      expect(await store.openReader()).toBeNull();
      expect(store.getState().status).toBe('staging');
    },
  });
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);

  await store.updates.stageAndActivate(beta.manifest, beta.text);
  expect(checkedDuringStaging).toBe(true);
  expect(store.getState()).toMatchObject({
    status: 'ready',
    generation: { generationId: beta.generationId },
  });
});

it('rejects a bundle whose embedded dataset version disagrees with its manifest', async () => {
  const store = testStore();
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  const mismatched = await versionMismatchBundle(await bundle('beta'), {
    schemaVersion: 'medication-catalogue-2',
  });

  await store.updates.stageBundle(mismatched.manifest, mismatched.text);
  expect(store.getState()).toMatchObject({
    status: 'update-failed',
    reason: 'invalid-bundle',
    generation: { generationId: alpha.generationId },
  });
  expect((await store.openReader())?.generationId).toBe(alpha.generationId);
});

it('applies the manifest compatibility checks to the embedded version too', async () => {
  const source = await bundle('beta');
  expect((await checkBundle(source.manifest, source.text)).ok).toBe(true);

  const schemaMismatch = await versionMismatchBundle(source, {
    schemaVersion: 'medication-catalogue-2',
  });
  expect(
    await checkBundle(schemaMismatch.manifest, schemaMismatch.text),
  ).toEqual({
    ok: false,
    reason: 'invalid-bundle',
  });
  const clientMismatch = await versionMismatchBundle(source, {
    minimumClientVersion: '1.0.0',
  });
  expect(
    await checkBundle(clientMismatch.manifest, clientMismatch.text),
  ).toEqual({
    ok: false,
    reason: 'invalid-bundle',
  });

  // The same compatibility checks the manifest gets are applied to the
  // embedded version when the two agree on an unsupported requirement.
  const unsupportedSchema = await versionMismatchBundle(source, {
    schemaVersion: 'medication-catalogue-2',
  });
  expect(
    await checkBundle(
      {
        ...unsupportedSchema.manifest,
        schemaVersion: 'medication-catalogue-2',
      },
      unsupportedSchema.text,
    ),
  ).toEqual({ ok: false, reason: 'incompatible-schema' });
  const tooNewClient = await versionMismatchBundle(source, {
    minimumClientVersion: '9.0.0',
  });
  expect(
    await checkBundle(
      { ...tooNewClient.manifest, minimumClientVersion: '9.0.0' },
      tooNewClient.text,
    ),
  ).toEqual({ ok: false, reason: 'incompatible-schema' });
});

/** Build a multi-chunk synthetic bundle exceeding STAGING_CHUNK_SIZE. */
async function multiChunkBundle(label: string, productCount: number) {
  const ingredients = [{ key: 'AI-CHUNK-001', name: 'Chunkium' }];
  const products = Array.from({ length: productCount }, (_, index) => {
    const suffix = index.toString().padStart(4, '0');
    return {
      key: `SP-CHUNK-${suffix}`,
      name: `Chunkmed ${suffix}`,
      ingredientKeys: ['AI-CHUNK-001'],
    };
  });
  return bundle(label, { products, ingredients });
}

it('stages large stores in chunks, revalidates and renews the lease on every chunk, and preserves onStaged', async () => {
  const productCount = STAGING_CHUNK_SIZE * 2 + 123;
  const expectedProductChunks = Math.ceil(productCount / STAGING_CHUNK_SIZE);
  const large = await multiChunkBundle('chunked', productCount);

  const name = uniqueName();
  const clock = testClock();
  const marker = await testMarkerLock(name, clock.now, { ttlMs: 60_000 });
  let revalidations = 0;
  const observedExpiresAt: number[] = [];

  const instrumentedLock: DatasetWriterLock = {
    withExclusiveUpdate: (work) =>
      marker.lock.withExclusiveUpdate((innerLease: WriterLease) => {
        const wrappedLease: WriterLease = {
          ...innerLease,
          revalidate: async (table) => {
            revalidations += 1;
            // Advance the simulated clock on every chunk transaction so each
            // revalidation demonstrably extends the marker lock TTL.
            clock.tick(1_000);
            const ok = await innerLease.revalidate(table);
            const record = await table.get('writer-lock');
            if (record) observedExpiresAt.push(record.expiresAt);
            return ok;
          },
        };
        return work(wrappedLease);
      }),
  };

  const stagedEvents: Array<{ store: string; count: number }> = [];
  const store = testStore({
    name,
    now: clock.now,
    lock: instrumentedLock,
    onStaged: ({ store: storeName, count }) => {
      stagedEvents.push({ store: storeName, count });
    },
  });

  const state = await store.updates.stageAndActivate(
    large.manifest,
    large.text,
  );
  expect(state).toMatchObject({
    status: 'ready',
    generation: { generationId: large.generationId },
  });

  // 4 stores (atcCodes, products, productIngredients, documents) each have
  // `expectedProductChunks` chunks, 6 smaller stores have 1 chunk each, plus
  // generation creation, staging->staged completion, and pointer activation.
  const expectedMinRevalidations = expectedProductChunks * 4 + 6 + 3;
  expect(revalidations).toBeGreaterThanOrEqual(expectedMinRevalidations);
  expect(observedExpiresAt.length).toBe(revalidations);
  expect(observedExpiresAt[observedExpiresAt.length - 1]!).toBeGreaterThan(
    observedExpiresAt[0]!,
  );

  // `onStaged` still fires once per store with the full store count.
  expect(stagedEvents).toHaveLength(10);
  expect(stagedEvents.find((event) => event.store === 'products')).toEqual({
    store: 'products',
    count: productCount,
  });

  const reader = (await store.openReader())!;
  expect(await reader.productIds()).toHaveLength(productCount);
  reader.release();
  store.close();
  marker.db.close();
});

it('aborts mid-chunk when the writer lease is lost and keeps the active generation intact', async () => {
  const productCount = STAGING_CHUNK_SIZE * 2 + 50;
  const alpha = await bundle('alpha-prior');
  const beta = await multiChunkBundle('beta-lease-lost', productCount);

  const name = uniqueName();
  const clock = testClock();
  const marker = await testMarkerLock(name, clock.now, { ttlMs: 60_000 });
  let chunkCalls = 0;
  let forceLose = false;

  const instrumentedLock: DatasetWriterLock = {
    withExclusiveUpdate: (work) =>
      marker.lock.withExclusiveUpdate((innerLease: WriterLease) => {
        const wrappedLease: WriterLease = {
          ...innerLease,
          revalidate: async (table) => {
            if (forceLose) {
              chunkCalls += 1;
              // Allow generation record creation and the first few chunks, then
              // simulate another writer taking over the lease mid-store.
              if (chunkCalls >= 8) return false;
            }
            return innerLease.revalidate(table);
          },
        };
        return work(wrappedLease);
      }),
  };

  const store = testStore({ name, now: clock.now, lock: instrumentedLock });
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);

  forceLose = true;
  const state = await store.updates.stageAndActivate(beta.manifest, beta.text);
  expect(state).toMatchObject({
    status: 'update-failed',
    reason: 'writer-busy',
    generation: { generationId: alpha.generationId },
  });
  const reader = (await store.openReader())!;
  expect(reader.generationId).toBe(alpha.generationId);
  reader.release();
  store.close();
  marker.db.close();
});

it('aborts mid-chunk on concurrent clearAllLocalData and leaves no orphaned rows', async () => {
  const productCount = STAGING_CHUNK_SIZE + 25;
  const beta = await multiChunkBundle('beta-cleared-midchunk', productCount);

  const name = uniqueName();
  const clock = testClock();
  const marker = await testMarkerLock(name, clock.now, { ttlMs: 60_000 });
  const clearer = testStore({ name, now: clock.now });
  let clearPending = false;
  let clearDone: Promise<unknown> | null = null;
  let revalidationCount = 0;

  // Intercept the event-loop yield right after chunk 1 of `products` commits
  // so `clearAllLocalData` completes deterministically before chunk 2 begins.
  const realSetTimeout = globalThis.setTimeout;
  const timeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    callback: () => void,
    ms?: number,
  ) => {
    if (clearPending) {
      clearPending = false;
      clock.tick(61_000);
      clearDone = clearer.preferences.clearAllLocalData();
      void clearDone.then(() => {
        realSetTimeout(callback, 0);
      });
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }
    return realSetTimeout(callback, ms);
  }) as typeof setTimeout);

  const instrumentedLock: DatasetWriterLock = {
    withExclusiveUpdate: (work) =>
      marker.lock.withExclusiveUpdate((innerLease: WriterLease) => {
        const wrappedLease: WriterLease = {
          ...innerLease,
          revalidate: async (table) => {
            revalidationCount += 1;
            const ok = await innerLease.revalidate(table);
            // 1 (create) + 5 (1-row stores) + 2 (atcCodes) + 1 (ingredients) + 1 (products chunk 1) = 10
            if (revalidationCount === 10) clearPending = true;
            return ok;
          },
        };
        return work(wrappedLease);
      }),
  };

  const store = testStore({ name, now: clock.now, lock: instrumentedLock });
  try {
    const state = await store.updates.stageAndActivate(
      beta.manifest,
      beta.text,
    );
    expect(await clearDone).toEqual({ status: 'cleared' });
    expect(state).toMatchObject({
      status: 'update-failed',
      reason: 'local-data-cleared',
    });
    expect(await marker.db.generations.get(beta.generationId)).toBeUndefined();
    expect(
      await marker.db.products
        .where('generationId')
        .equals(beta.generationId)
        .count(),
    ).toBe(0);
  } finally {
    timeoutSpy.mockRestore();
    store.close();
    clearer.close();
    marker.db.close();
  }
}, 15_000);

it('aborts mid-chunk on QuotaExceededError, cleans up partial rows, and preserves the active generation', async () => {
  const productCount = STAGING_CHUNK_SIZE + 25;
  const alpha = await bundle('alpha-quota-prior');
  const beta = await multiChunkBundle('beta-quota-midchunk', productCount);

  const name = uniqueName();
  const clock = testClock();
  const marker = await testMarkerLock(name, clock.now, { ttlMs: 60_000 });
  let revalidationCount = 0;
  let failOnQuota = false;

  const instrumentedLock: DatasetWriterLock = {
    withExclusiveUpdate: (work) =>
      marker.lock.withExclusiveUpdate((innerLease: WriterLease) => {
        const wrappedLease: WriterLease = {
          ...innerLease,
          revalidate: async (table) => {
            if (failOnQuota) {
              revalidationCount += 1;
              // Fail midway through chunked staging (chunk 2 of products) with QuotaExceededError.
              if (revalidationCount === 11) {
                throw Object.assign(new Error('Synthetic mid-chunk quota'), {
                  name: 'QuotaExceededError',
                });
              }
            }
            return innerLease.revalidate(table);
          },
        };
        return work(wrappedLease);
      }),
  };

  const store = testStore({ name, now: clock.now, lock: instrumentedLock });
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);

  failOnQuota = true;
  const state = await store.updates.stageAndActivate(beta.manifest, beta.text);
  expect(state).toMatchObject({
    status: 'storage-quota',
    generation: { generationId: alpha.generationId },
  });
  expect(await marker.db.generations.get(beta.generationId)).toBeUndefined();
  expect(
    await marker.db.products
      .where('generationId')
      .equals(beta.generationId)
      .count(),
  ).toBe(0);
  const reader = (await store.openReader())!;
  expect(reader.generationId).toBe(alpha.generationId);
  reader.release();
  store.close();
  marker.db.close();
}, 15_000);
