import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import {
  deriveStableId,
  type ActiveIngredientId,
  type DataSourceId,
  type DrugInteraction,
  type IngredientCrosswalkEntry,
  type InteractionEvidence,
} from '@intermed/domain';
import { readOnDiskSchema } from './introspect';
import { attachConnectionLifecycle } from './lifecycle';
import { openSchemaUpgradeProbe } from './probe';
import {
  LOCAL_DATASET_SCHEMA_GENERATION,
  LOCAL_DATASET_SCHEMA_V1,
  LocalDatasetDatabase,
  type DatasetStateRecord,
} from './schema';
import { bundle, testStore, uniqueName } from './test-support';

it('migrates a v1 database with favorites and keeps the active generation', async () => {
  const name = uniqueName();
  const store = testStore({ name });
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
  store.close();

  const upgraded = await openSchemaUpgradeProbe(name);
  try {
    expect(upgraded.status).toBe('upgraded');
    expect(upgraded.schemaGeneration).toBe(3);
    expect(upgraded.favorites).toMatchObject([
      {
        productId: alpha.productIds['SP-FICTIVOL'],
        lastKnownDisplayName: 'Fictivol alpha',
        status: 'available',
      },
    ]);
    expect(upgraded.activeGenerationId).toBe(alpha.generationId);
    expect(upgraded.previousGenerationId).toBeNull();
    expect(upgraded.tombstones).toEqual([]);
  } finally {
    upgraded.close();
  }
});

it('refuses a newer on-disk schema and leaves its data untouched', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  store.close();
  const upgraded = await openSchemaUpgradeProbe(name);
  upgraded.close();

  const outdated = testStore({ name });
  await outdated.open();
  expect(outdated.getState()).toMatchObject({ status: 'unsupported-schema' });
  expect(await outdated.openReader()).toBeNull();
  outdated.close();

  const inspected = await openSchemaUpgradeProbe(name);
  try {
    expect(inspected.schemaGeneration).toBe(3);
    expect(inspected.favorites).toHaveLength(1);
    expect(inspected.activeGenerationId).toBe(alpha.generationId);
  } finally {
    inspected.close();
  }
});

it('reports evicted when the active pointer outlives its rows', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  store.close();

  const damaged = new LocalDatasetDatabase(name);
  await damaged.open();
  await damaged.generations.delete(alpha.generationId);
  await damaged.products.clear();
  damaged.close();

  const reopened = testStore({ name });
  await reopened.open();
  expect(reopened.getState()).toMatchObject({
    status: 'evicted',
    generationId: alpha.generationId,
  });
  expect(await reopened.openReader()).toBeNull();
});

it('reports never-downloaded on a fresh database', async () => {
  const store = testStore();
  await store.open();
  expect(store.getState()).toMatchObject({ status: 'never-downloaded' });
  expect(await store.openReader()).toBeNull();
  expect(await store.rollback()).toEqual({ ok: false, reason: 'none' });
});

it('reports storage-unavailable when no database API is exposed', async () => {
  vi.stubGlobal('indexedDB', undefined);
  try {
    const store = testStore();
    await store.open();
    expect(store.getState()).toMatchObject({ status: 'storage-unavailable' });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('reports storage-restricted when the browser refuses to open a database', async () => {
  const denied = {
    open: () => {
      const request: Record<string, unknown> = { error: new Error('denied') };
      queueMicrotask(() => {
        (request['onerror'] as (() => void) | undefined)?.();
      });
      return request;
    },
  };
  vi.stubGlobal('indexedDB', denied);
  try {
    const store = testStore();
    await store.open();
    expect(store.getState()).toMatchObject({ status: 'storage-restricted' });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('surfaces reload-required instead of blocking when another tab upgrades', async () => {
  const name = uniqueName();
  const store = testStore({ name });
  const alpha = await bundle('alpha');
  await store.updates.stageAndActivate(alpha.manifest, alpha.text);
  await store.preferences.addFavorite({
    productId: alpha.productIds['SP-FICTIVOL']!,
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
  });

  const upgraded = await openSchemaUpgradeProbe(name);
  try {
    await vi.waitFor(() =>
      expect(store.getState()).toMatchObject({ status: 'reload-required' }),
    );
    expect(upgraded.favorites).toHaveLength(1);
    expect(upgraded.activeGenerationId).toBe(alpha.generationId);
  } finally {
    upgraded.close();
  }
});

it('closes its connection on versionchange and on blocked', () => {
  const handlers = new Map<string, () => void>();
  let closed = 0;
  let reported = 0;
  attachConnectionLifecycle(
    {
      on: (eventName, handler) => {
        handlers.set(eventName, handler);
      },
      close: () => {
        closed += 1;
      },
    },
    () => {
      reported += 1;
    },
  );
  expect([...handlers.keys()].sort()).toEqual(['blocked', 'versionchange']);
  handlers.get('versionchange')?.();
  handlers.get('blocked')?.();
  expect(closed).toBe(2);
  expect(reported).toBe(2);
});

it('never creates a database while inspecting an unknown name', async () => {
  const name = uniqueName('intermed-absent');
  await expect(readOnDiskSchema(indexedDB, name)).resolves.toBeNull();
  const names = (await indexedDB.databases()).map((entry) => entry.name);
  expect(names).not.toContain(name);
});

it('requests persistent storage as best effort and survives its denial', async () => {
  const persist = vi.fn(async () => {
    throw new Error('Synthetic denial');
  });
  vi.stubGlobal('navigator', { storage: { persist } });
  try {
    const store = testStore();
    await store.open();
    expect(persist).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ status: 'never-downloaded' });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('reports a failed startup write and lets a later open retry', async () => {
  const name = uniqueName();
  const quota = Object.assign(new Error('Synthetic quota'), {
    name: 'QuotaExceededError',
  });
  // The first transaction of an open is the startup meta write.
  const spy = vi
    .spyOn(Dexie.prototype, 'transaction')
    .mockImplementation((() => {
      throw quota;
    }) as unknown as typeof Dexie.prototype.transaction);
  const store = testStore({ name });
  try {
    await store.open();
    expect(store.getState()).toMatchObject({
      status: 'storage-quota',
      generation: null,
    });
    expect(await store.openReader()).toBeNull();
  } finally {
    spy.mockRestore();
  }

  // The failed open is not cached as a rejected promise: a later open runs
  // again and succeeds.
  await store.open();
  expect(store.getState()).toMatchObject({ status: 'never-downloaded' });
});

async function seedV1Database(
  name: string,
  alpha: Awaited<ReturnType<typeof bundle>>,
) {
  const v1Db = new Dexie(name);
  v1Db.version(1).stores({ ...LOCAL_DATASET_SCHEMA_V1 });
  await v1Db.open();
  const productId = alpha.productIds['SP-FICTIVOL']!;
  const removedProductId = alpha.productIds['SP-PLACEBEX']!;
  await v1Db.table('meta').put({
    key: 'dataset-state',
    schemaGeneration: 1,
    activeGenerationId: null,
    previousGenerationId: null,
    lastSuccessfulCheckAt: null,
    updateStatus: 'never-downloaded',
    failureReason: null,
    reconciledGenerationId: null,
    clearEpoch: 0,
  } satisfies DatasetStateRecord);
  await v1Db.table('favorites').put({
    productId,
    createdAt: '2026-10-01T00:00:00.000Z',
    lastKnownDisplayName: 'Fictivol alpha',
    lastKnownDatasetVersionId: alpha.generationId,
    status: 'available',
  });
  await v1Db.table('recentSearches').put({
    id: '2026-10-02T00:00:00.000Z#fictivol',
    query: 'fictivol',
    occurredAt: '2026-10-02T00:00:00.000Z',
    lastKnownDatasetVersionId: alpha.generationId,
  });
  await v1Db.table('tombstones').put({
    productId: removedProductId,
    lastKnownDisplayName: 'Placebex alpha',
    removedAt: '2026-10-02T00:00:00.000Z',
  });
  v1Db.close();
  return { productId, removedProductId };
}

function buildSyntheticInteractionRows(
  generationId: Awaited<ReturnType<typeof bundle>>['generationId'],
) {
  const sourceIdResult = deriveStableId(
    'DataSource',
    'intermed',
    'source.synthetic',
  );
  const ingAResult = deriveStableId(
    'ActiveIngredient',
    'source.synthetic',
    'AI-FICTIVOLINUM',
  );
  const ingBResult = deriveStableId(
    'ActiveIngredient',
    'source.synthetic',
    'AI-PLACEBEXIUM',
  );
  expect(sourceIdResult.ok && ingAResult.ok && ingBResult.ok).toBe(true);
  const sourceId = (sourceIdResult as { ok: true; id: DataSourceId }).id;
  const ingA = (ingAResult as { ok: true; id: ActiveIngredientId }).id;
  const ingB = (ingBResult as { ok: true; id: ActiveIngredientId }).id;

  const record: DrugInteraction = {
    id: 'ddi-syn-alpha-1',
    ingredientAId: ingA,
    ingredientBId: ingB,
    severity: 'Major',
    clinicalEffect: 'Synthetic increased effect.',
    management: 'Synthetic monitoring note.',
    contextLimitations: [],
    evidenceIds: ['ev-syn-alpha-1'],
    sourceId,
    sourceVersion: 'synthetic-ddi-1.0',
    datasetVersionId: generationId,
    lastUpdated: '2026-10-09T00:00:00.000Z',
    recordStatus: 'current',
    updateHistory: [],
  };
  const evidence: InteractionEvidence = {
    id: 'ev-syn-alpha-1',
    interactionId: 'ddi-syn-alpha-1',
    sourceId,
    title: 'Synthetic DDI reference',
    sourceVersion: 'synthetic-ddi-1.0',
    retrievedAt: '2026-10-09T00:00:00.000Z',
    reviewStatus: 'unreviewed',
  };
  const crosswalk: IngredientCrosswalkEntry = {
    id: 'cw-syn-alpha-1',
    canonicalIngredientId: ingA,
    sourceId,
    sourceIngredientId: 'SYN-ING-A',
    mappingVersion: 'synthetic-cw-1',
    reviewStatus: 'reviewed',
  };
  return { record, evidence, crosswalk };
}

it('upgrades a real v1 database to schema generation 2 while preserving favorites, recent searches and tombstones', async () => {
  const name = uniqueName('intermed-v1-upgrade');
  const alpha = await bundle('alpha');
  const { productId, removedProductId } = await seedV1Database(name, alpha);

  expect(await readOnDiskSchema(indexedDB, name)).toBe(1);

  const upgraded = testStore({
    name,
    now: () => Date.parse('2026-10-10T00:00:00.000Z'),
  });
  try {
    await upgraded.open();
    expect(await readOnDiskSchema(indexedDB, name)).toBe(
      LOCAL_DATASET_SCHEMA_GENERATION,
    );
    expect(await upgraded.preferences.listFavorites()).toMatchObject([
      { productId, lastKnownDisplayName: 'Fictivol alpha' },
    ]);
    expect(await upgraded.preferences.listRecentSearches()).toMatchObject([
      { query: 'fictivol' },
    ]);
    expect(await upgraded.preferences.listProductTombstones()).toMatchObject([
      { productId: removedProductId, lastKnownDisplayName: 'Placebex alpha' },
    ]);

    // Stage and activate alpha, then stage interaction rows and verify rollback.
    await upgraded.updates.stageAndActivate(alpha.manifest, alpha.text);
    const { record, evidence, crosswalk } = buildSyntheticInteractionRows(
      alpha.generationId,
    );

    const staged = await upgraded.stageInteractionData(alpha.generationId, {
      records: [record],
      evidence: [evidence],
      crosswalks: [crosswalk],
    });
    expect(staged).toEqual({ ok: true });

    const reader = await upgraded.openReader();
    expect(reader).not.toBeNull();
    try {
      expect(await reader!.interactionRecords?.()).toEqual([record]);
      expect(await reader!.interactionEvidence?.()).toEqual([evidence]);
      expect(await reader!.ingredientCrosswalks?.()).toEqual([crosswalk]);
      const snapshot = await reader!.catalogueSnapshot?.();
      expect(snapshot?.products.length).toBeGreaterThan(0);
    } finally {
      reader?.release();
    }

    // Activate beta, then roll back to alpha and verify alpha's interaction rows remain intact.
    const beta = await bundle('beta');
    await upgraded.updates.stageAndActivate(beta.manifest, beta.text);
    const betaReader = await upgraded.openReader();
    try {
      expect(await betaReader!.interactionRecords?.()).toEqual([]);
    } finally {
      betaReader?.release();
    }

    const rolledBack = await upgraded.rollback();
    expect(rolledBack).toEqual({ ok: true });
    const restoredReader = await upgraded.openReader();
    try {
      expect(restoredReader?.generationId).toBe(alpha.generationId);
      expect(await restoredReader?.interactionRecords?.()).toEqual([record]);
    } finally {
      restoredReader?.release();
    }
  } finally {
    upgraded.close();
  }
});
