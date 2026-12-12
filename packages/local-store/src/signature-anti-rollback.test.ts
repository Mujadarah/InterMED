import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canonicalManifestPayload,
  type PublishedDatasetManifest,
} from '@intermed/domain';
import {
  LOCAL_DATASET_SCHEMA_GENERATION,
  LOCAL_DATASET_SCHEMA_V1,
  LocalDatasetDatabase,
} from './schema';
import {
  encodeBase64Url,
  verifyManifestSignature,
  type TrustedPublisherKeys,
} from './signature';
import {
  SYNTHETIC_SIGNING_KEY_ID,
  SYNTHETIC_TRUSTED_PUBLISHER_KEYS,
  signSyntheticManifest,
  type SyntheticBundle,
} from './synthetic-bundle';
import {
  bundle,
  fakePublishedSource,
  testDatabase,
  testStore,
  uniqueName,
} from './test-support';
import { checkManifest } from './validate';

const openStores: Array<ReturnType<typeof testStore>> = [];

function trackStore(
  options: Parameters<typeof testStore>[0] = {},
): ReturnType<typeof testStore> {
  const store = testStore(options);
  openStores.push(store);
  return store;
}

/** Mutable remote source so a single store instance can observe sequential publications. */
function createSwitchableRemote(initial: SyntheticBundle) {
  let current = fakePublishedSource(initial);
  const reader = {
    getManifest: vi.fn((dataset: string) =>
      current.reader.getManifest(dataset),
    ),
    getBundleDescriptor: vi.fn((id: string) =>
      current.reader.getBundleDescriptor(id),
    ),
  };
  const loader = {
    loadBundle: vi.fn(
      (descriptor: Parameters<typeof current.loader.loadBundle>[0]) =>
        current.loader.loadBundle(descriptor),
    ),
  };
  return {
    reader,
    loader,
    publish(
      next: SyntheticBundle,
      options?: Parameters<typeof fakePublishedSource>[1],
    ) {
      current = fakePublishedSource(next, options);
    },
  };
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const store of openStores.splice(0)) {
    store.close();
  }
});

async function generateEd25519KeyPair(): Promise<{
  publicKeyBytes: Uint8Array;
  privateKey: CryptoKey;
}> {
  const pair = (await globalThis.crypto.subtle.generateKey(
    { name: 'Ed25519' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const rawPub = await globalThis.crypto.subtle.exportKey(
    'raw',
    pair.publicKey,
  );
  return {
    publicKeyBytes: new Uint8Array(rawPub),
    privateKey: pair.privateKey,
  };
}

async function generateEcdsaP256KeyPair(): Promise<{
  publicKeyBytes: Uint8Array;
  privateKey: CryptoKey;
}> {
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const rawPub = await globalThis.crypto.subtle.exportKey(
    'raw',
    pair.publicKey,
  );
  return {
    publicKeyBytes: new Uint8Array(rawPub),
    privateKey: pair.privateKey,
  };
}

async function signWithEd25519(
  manifest: PublishedDatasetManifest,
  signingKeyId: string,
  privateKey: CryptoKey,
): Promise<PublishedDatasetManifest> {
  const payload = canonicalManifestPayload(manifest);
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'Ed25519' },
    privateKey,
    new TextEncoder().encode(payload),
  );
  return {
    ...manifest,
    signingKeyId,
    signature: `ed25519:${encodeBase64Url(new Uint8Array(sig))}`,
  };
}

async function signWithEcdsaP256(
  manifest: PublishedDatasetManifest,
  signingKeyId: string,
  privateKey: CryptoKey,
): Promise<PublishedDatasetManifest> {
  const payload = canonicalManifestPayload(manifest);
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(payload),
  );
  return {
    ...manifest,
    signingKeyId,
    signature: `ecdsa-p256:${encodeBase64Url(new Uint8Array(sig))}`,
  };
}

describe('manifest signature verification', () => {
  it('accepts valid Ed25519 and ECDSA P-256 signatures with strictly higher sequence', async () => {
    const edKey = await generateEd25519KeyPair();
    const ecKey = await generateEcdsaP256KeyPair();
    const pinnedKeys: TrustedPublisherKeys = {
      'ed-key-1': edKey.publicKeyBytes,
      'ec-key-1': ecKey.publicKeyBytes,
    };

    const alpha = await bundle('alpha', {
      sequence: 1,
      publishedAt: '2026-10-10T10:00:00.000Z',
    });
    const signedAlpha: SyntheticBundle = {
      ...alpha,
      manifest: await signWithEd25519(
        alpha.manifest,
        'ed-key-1',
        edKey.privateKey,
      ),
    };

    const beta = await bundle('beta', {
      sequence: 2,
      publishedAt: '2026-10-11T10:00:00.000Z',
    });
    const signedBeta: SyntheticBundle = {
      ...beta,
      manifest: await signWithEcdsaP256(
        beta.manifest,
        'ec-key-1',
        ecKey.privateKey,
      ),
    };

    const remote = createSwitchableRemote(signedAlpha);
    const store = trackStore({
      reader: remote.reader,
      loader: remote.loader,
      trustedPublisherKeys: pinnedKeys,
    });

    expect((await store.updates.checkForUpdate()).status).toBe(
      'update-available',
    );
    expect((await store.updates.downloadAndActivate()).status).toBe('ready');

    remote.publish(signedBeta);
    expect((await store.updates.checkForUpdate()).status).toBe(
      'update-available',
    );
    const act2 = await store.updates.downloadAndActivate();
    expect(act2.status).toBe('ready');
    if (act2.status === 'ready') {
      expect(act2.generation.generationId).toBe(
        signedBeta.manifest.datasetVersionId,
      );
    }
  });

  it.each([
    [
      'dataset',
      (m: PublishedDatasetManifest) => ({
        ...m,
        dataset: 'tampered-dataset',
      }),
    ],
    [
      'datasetVersionId',
      (m: PublishedDatasetManifest) => ({
        ...m,
        datasetVersionId: `${m.datasetVersionId}-tampered`,
      }),
    ],
    [
      'version',
      (m: PublishedDatasetManifest) => ({ ...m, version: '2099-01-01' }),
    ],
    ['sequence', (m: PublishedDatasetManifest) => ({ ...m, sequence: 999 })],
    [
      'publishedAt',
      (m: PublishedDatasetManifest) => ({
        ...m,
        publishedAt: '2099-01-01T00:00:00.000Z',
      }),
    ],
    [
      'importedAt',
      (m: PublishedDatasetManifest) => ({
        ...m,
        importedAt: '2099-01-01T00:00:00.000Z',
      }),
    ],
    [
      'checksum',
      (m: PublishedDatasetManifest) => ({
        ...m,
        checksum: `sha256:${'f'.repeat(64)}`,
      }),
    ],
    [
      'schemaVersion',
      (m: PublishedDatasetManifest) => ({
        ...m,
        schemaVersion: 'medication-catalogue-99',
      }),
    ],
    [
      'minimumClientVersion',
      (m: PublishedDatasetManifest) => ({
        ...m,
        minimumClientVersion: '0.0.1',
      }),
    ],
    [
      'sourceIds',
      (m: PublishedDatasetManifest) => ({
        ...m,
        sourceIds: [...m.sourceIds, 'injected-source'],
      }),
    ],
    [
      'recordCounts',
      (m: PublishedDatasetManifest) => ({
        ...m,
        recordCounts: { ...m.recordCounts, products: 999 },
      }),
    ],
    [
      'previousVersionId',
      (m: PublishedDatasetManifest) => ({
        ...m,
        previousVersionId: 'dv\u001fsource.synthetic\u001fforged',
      }),
    ],
  ])(
    'rejects tampering with signed field %s before any bundle download',
    async (field, mutate) => {
      const b = await bundle('alpha', {
        sequence: 10,
        publishedAt: '2026-10-10T10:00:00.000Z',
      });
      const tamperedManifest = mutate(b.manifest);

      if (field !== 'dataset') {
        expect(
          await checkManifest(
            tamperedManifest,
            b.manifest.dataset,
            SYNTHETIC_TRUSTED_PUBLISHER_KEYS,
          ),
        ).toBe('invalid-signature');

        const remote = createSwitchableRemote(b);
        remote.publish(b, { manifest: tamperedManifest });

        const store = trackStore({
          reader: remote.reader,
          loader: remote.loader,
        });
        expect(await store.updates.checkForUpdate()).toMatchObject({
          status: 'update-failed',
          reason: 'invalid-signature',
        });
        expect(await store.updates.downloadAndActivate()).toMatchObject({
          status: 'update-failed',
          reason: 'invalid-signature',
        });
        expect(remote.reader.getBundleDescriptor).not.toHaveBeenCalled();
        expect(remote.loader.loadBundle).not.toHaveBeenCalled();
      } else {
        expect(
          await verifyManifestSignature(
            tamperedManifest,
            SYNTHETIC_TRUSTED_PUBLISHER_KEYS,
          ),
        ).toBe(false);
      }
    },
  );

  it('fails closed on missing signature, unknown key id, bad prefix, malformed base64url, key/alg mismatch, and missing crypto.subtle', async () => {
    const b = await bundle('alpha', { sequence: 1 });
    const base = b.manifest;

    const invalidCases: PublishedDatasetManifest[] = [
      { ...base, signature: '' },
      { ...base, signingKeyId: 'unknown-key' },
      { ...base, signature: `rsa-pss:${base.signature.split(':')[1]}` },
      { ...base, signature: 'ed25519:not+valid/base64==' },
      { ...base, signature: `ecdsa-p256:${base.signature.split(':')[1]}` },
    ];

    for (const candidate of invalidCases) {
      expect(
        await checkManifest(
          candidate,
          base.dataset,
          SYNTHETIC_TRUSTED_PUBLISHER_KEYS,
        ),
      ).toBe('invalid-signature');
    }

    const originalCrypto = globalThis.crypto;
    vi.stubGlobal('crypto', {});
    try {
      expect(
        await verifyManifestSignature(base, SYNTHETIC_TRUSTED_PUBLISHER_KEYS),
      ).toBe(false);
    } finally {
      vi.stubGlobal('crypto', originalCrypto);
    }
  });

  it('supports multi-key rotation and key revocation without breaking continuity', async () => {
    const key1 = await generateEd25519KeyPair();
    const key2 = await generateEd25519KeyPair();

    const alpha = await bundle('alpha', {
      sequence: 1,
      publishedAt: '2026-10-10T10:00:00.000Z',
    });
    const alphaK1: SyntheticBundle = {
      ...alpha,
      manifest: await signWithEd25519(alpha.manifest, 'key-1', key1.privateKey),
    };

    const beta = await bundle('beta', {
      sequence: 2,
      publishedAt: '2026-10-11T10:00:00.000Z',
    });
    const betaK2: SyntheticBundle = {
      ...beta,
      manifest: await signWithEd25519(beta.manifest, 'key-2', key2.privateKey),
    };

    const gamma = await bundle('gamma', {
      sequence: 3,
      publishedAt: '2026-10-12T10:00:00.000Z',
    });
    const gammaK1: SyntheticBundle = {
      ...gamma,
      manifest: await signWithEd25519(gamma.manifest, 'key-1', key1.privateKey),
    };

    const dbName = uniqueName();
    const remote = createSwitchableRemote(alphaK1);

    // Client pins both key-1 and key-2 during rotation window.
    const store1 = trackStore({
      name: dbName,
      reader: remote.reader,
      loader: remote.loader,
      trustedPublisherKeys: {
        'key-1': key1.publicKeyBytes,
        'key-2': key2.publicKeyBytes,
      },
    });
    expect((await store1.updates.downloadAndActivate()).status).toBe('ready');
    remote.publish(betaK2);
    expect((await store1.updates.downloadAndActivate()).status).toBe('ready');
    store1.close();

    // Next client release revokes key-1 and pins only key-2.
    remote.publish(gammaK1);
    const store2 = trackStore({
      name: dbName,
      reader: remote.reader,
      loader: remote.loader,
      trustedPublisherKeys: {
        'key-2': key2.publicKeyBytes,
      },
    });
    expect(await store2.updates.checkForUpdate()).toMatchObject({
      status: 'update-failed',
      reason: 'invalid-signature',
    });
    expect(await store2.updates.downloadAndActivate()).toMatchObject({
      status: 'update-failed',
      reason: 'invalid-signature',
    });
  });
});

describe('monotonic anti-rollback protection', () => {
  it('rejects replayed lower-sequence manifest in checkForUpdate and downloadAndActivate before bundle download', async () => {
    const alpha = await bundle('alpha', {
      sequence: 1,
      publishedAt: '2026-10-10T10:00:00.000Z',
    });
    const beta = await bundle('beta', {
      sequence: 2,
      publishedAt: '2026-10-11T10:00:00.000Z',
    });

    const remote = createSwitchableRemote(beta);
    const store = trackStore({
      reader: remote.reader,
      loader: remote.loader,
    });
    expect((await store.updates.downloadAndActivate()).status).toBe('ready');

    // Attacker replays valid older signed manifest alpha (sequence 1 < 2).
    remote.publish(alpha);
    remote.reader.getBundleDescriptor.mockClear();
    remote.loader.loadBundle.mockClear();

    expect(await store.updates.checkForUpdate()).toMatchObject({
      status: 'update-failed',
      reason: 'rollback-rejected',
    });
    expect(await store.updates.downloadAndActivate()).toMatchObject({
      status: 'update-failed',
      reason: 'rollback-rejected',
    });
    expect(remote.reader.getBundleDescriptor).not.toHaveBeenCalled();
    expect(remote.loader.loadBundle).not.toHaveBeenCalled();
  });

  it('rejects equal sequence with different datasetVersionId and rejects earlier publishedAt with higher sequence', async () => {
    const alpha = await bundle('alpha', {
      sequence: 5,
      publishedAt: '2026-10-15T10:00:00.000Z',
    });
    const sameSeqDiffId = await bundle('beta', {
      sequence: 5,
      publishedAt: '2026-10-16T10:00:00.000Z',
    });
    const earlierTimestamp = await bundle('gamma', {
      sequence: 6,
      publishedAt: '2026-10-14T10:00:00.000Z',
    });

    const remote = createSwitchableRemote(alpha);
    const store = trackStore({
      reader: remote.reader,
      loader: remote.loader,
    });
    expect((await store.updates.downloadAndActivate()).status).toBe('ready');

    // Same sequence, different datasetVersionId -> rollback-rejected.
    remote.publish(sameSeqDiffId);
    expect(await store.updates.checkForUpdate()).toMatchObject({
      status: 'update-failed',
      reason: 'rollback-rejected',
    });
    expect(await store.updates.downloadAndActivate()).toMatchObject({
      status: 'update-failed',
      reason: 'rollback-rejected',
    });

    // Higher sequence, earlier publishedAt -> rollback-rejected.
    remote.publish(earlierTimestamp);
    expect(await store.updates.checkForUpdate()).toMatchObject({
      status: 'update-failed',
      reason: 'rollback-rejected',
    });
    expect(await store.updates.downloadAndActivate()).toMatchObject({
      status: 'update-failed',
      reason: 'rollback-rejected',
    });
  });

  it('rejects rollback inside stageUnlocked directly via stageAndActivate()', async () => {
    const alpha = await bundle('alpha', {
      sequence: 1,
      publishedAt: '2026-10-10T10:00:00.000Z',
    });
    const beta = await bundle('beta', {
      sequence: 2,
      publishedAt: '2026-10-11T10:00:00.000Z',
    });

    const remote = createSwitchableRemote(beta);
    const store = trackStore({
      reader: remote.reader,
      loader: remote.loader,
    });
    expect((await store.updates.downloadAndActivate()).status).toBe('ready');

    const stageRes = await store.updates.stageAndActivate(
      alpha.manifest,
      alpha.text,
    );
    expect(stageRes).toMatchObject({
      status: 'update-failed',
      reason: 'rollback-rejected',
    });
  });

  it('activates an emergency recall published with strictly higher sequence and valid signature', async () => {
    const recalled = await bundle('beta', {
      sequence: 2,
      publishedAt: '2026-10-11T10:00:00.000Z',
    });
    const recallPublication = await bundle('alpha', {
      sequence: 3,
      publishedAt: '2026-10-12T10:00:00.000Z',
    });

    const remote = createSwitchableRemote(recalled);
    const store = trackStore({
      reader: remote.reader,
      loader: remote.loader,
    });
    expect((await store.updates.downloadAndActivate()).status).toBe('ready');

    remote.publish(recallPublication);
    expect((await store.updates.checkForUpdate()).status).toBe(
      'update-available',
    );
    const result = await store.updates.downloadAndActivate();
    expect(result.status).toBe('ready');
    if (result.status === 'ready') {
      expect(result.generation.generationId).toBe(
        recallPublication.manifest.datasetVersionId,
      );
    }
  });

  it('keeps local rollback() isolated without lowering highestAcceptedSequence', async () => {
    const dbName = uniqueName();
    const alpha = await bundle('alpha', {
      sequence: 1,
      publishedAt: '2026-10-10T10:00:00.000Z',
    });
    const beta = await bundle('beta', {
      sequence: 2,
      publishedAt: '2026-10-11T10:00:00.000Z',
    });

    const remote = createSwitchableRemote(alpha);
    const store = trackStore({
      name: dbName,
      reader: remote.reader,
      loader: remote.loader,
    });
    expect((await store.updates.downloadAndActivate()).status).toBe('ready');
    remote.publish(beta);
    expect((await store.updates.downloadAndActivate()).status).toBe('ready');

    // Local device-initiated rollback switches active back to alpha.
    const rb = await store.rollback();
    expect(rb).toMatchObject({ ok: true });
    const afterRollback = store.getState();
    expect(afterRollback.status).toBe('ready');
    if (afterRollback.status === 'ready') {
      expect(afterRollback.generation.generationId).toBe(
        alpha.manifest.datasetVersionId,
      );
    }

    // Persisted high-water mark stays at sequence 2.
    const db = await testDatabase(dbName);
    const meta = await db.meta.get('dataset-state');
    expect(meta?.highestAcceptedSequence).toBe(2);
    expect(meta?.highestAcceptedPublishedAt).toBe('2026-10-11T10:00:00.000Z');
    db.close();

    // Remote replay of alpha (sequence 1 < high-water mark 2) is rejected.
    remote.publish(alpha);
    expect(await store.updates.checkForUpdate()).toMatchObject({
      status: 'update-failed',
      reason: 'rollback-rejected',
    });
    expect(await store.updates.downloadAndActivate()).toMatchObject({
      status: 'update-failed',
      reason: 'rollback-rejected',
    });
  });
});

describe('Dexie v1 -> v2 schema migration for anti-rollback state', () => {
  it('migrates an existing v1 database to v2 preserving active generation and favorites', async () => {
    const dbName = uniqueName();

    const v1 = new Dexie(dbName);
    v1.version(1).stores(LOCAL_DATASET_SCHEMA_V1);
    await v1.open();
    await v1.table('meta').put({
      key: 'dataset-state',
      schemaGeneration: 1,
      activeGenerationId: 'gen-v1',
      previousGenerationId: null,
      reconciledGenerationId: 'gen-v1',
      lastCheckedAt: '2026-10-09T00:00:00.000Z',
      lastUpdatedAt: '2026-10-09T00:00:00.000Z',
      lastFailure: null,
    });
    await v1.table('generations').put({
      generationId: 'gen-v1',
      dataset: 'synthetic-medication-catalogue',
      datasetVersionId: 'dv\u001fsource.synthetic\u001flegacy-v1',
      version: '2026-10-09',
      checksum: `sha256:${'a'.repeat(64)}`,
      schemaVersion: 'medication-catalogue-1',
      minimumClientVersion: '0.0.0',
      publishedAt: '2026-10-09T00:00:00.000Z',
      importedAt: '2026-10-09T00:00:00.000Z',
      previousVersionId: null,
      sourceIds: ['ds\u001fsource.synthetic'],
      recordCounts: {},
      status: 'ready',
      stagedAt: '2026-10-09T00:00:00.000Z',
      readyAt: '2026-10-09T00:00:00.000Z',
      activatedAt: '2026-10-09T00:00:00.000Z',
      byteSize: 123,
    });
    await v1.table('favorites').put({
      productId: 'mp\u001fsource.synthetic\u001ffictivol',
      lastKnownDisplayName: 'Fictivol',
      lastKnownDatasetVersionId: 'gen-v1',
      status: 'available',
      createdAt: '2026-10-09T01:00:00.000Z',
      updatedAt: '2026-10-09T01:00:00.000Z',
    });
    v1.close();

    const alpha = await bundle('alpha', {
      sequence: 1,
      publishedAt: '2026-10-10T10:00:00.000Z',
    });
    const remote = createSwitchableRemote(alpha);
    const store = trackStore({
      name: dbName,
      reader: remote.reader,
      loader: remote.loader,
    });
    await store.open();

    const state = store.getState();
    expect(state.status).toBe('ready');
    if (state.status === 'ready') {
      expect(state.generation.generationId).toBe('gen-v1');
    }
    expect(await store.preferences.listFavorites()).toHaveLength(1);

    const db = new LocalDatasetDatabase(dbName);
    await db.open();
    const migratedMeta = await db.meta.get('dataset-state');
    expect(migratedMeta?.schemaGeneration).toBe(
      LOCAL_DATASET_SCHEMA_GENERATION,
    );
    expect(migratedMeta?.highestAcceptedSequence).toBeNull();
    expect(migratedMeta?.highestAcceptedPublishedAt).toBe(
      '2026-10-09T00:00:00.000Z',
    );
    const migratedGen = await db.generations.get('gen-v1');
    expect(migratedGen?.sequence).toBe(0);
    db.close();

    const updated = await store.updates.downloadAndActivate();
    expect(updated.status).toBe('ready');
    expect(await store.preferences.listFavorites()).toHaveLength(1);
  });

  it('re-signed synthetic manifest verifies cleanly with signSyntheticManifest', async () => {
    const b = await bundle('alpha', { sequence: 7 });
    const nextManifest: PublishedDatasetManifest = {
      ...b.manifest,
      sequence: 8,
    };
    const signature = await signSyntheticManifest(nextManifest);
    const resigned: PublishedDatasetManifest = {
      ...nextManifest,
      signingKeyId: SYNTHETIC_SIGNING_KEY_ID,
      signature,
    };
    expect(
      await verifyManifestSignature(resigned, SYNTHETIC_TRUSTED_PUBLISHER_KEYS),
    ).toBe(true);
  });
});
