import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  createSlimMedicationSearchIndex,
  deserializeCatalogue,
  presentField,
  sealCatalogue,
  searchSlimMedicationIndex,
  serializeCatalogue,
} from '@intermed/domain';
import {
  bundle,
  testClock,
  testDatabase,
  testStore,
  uniqueName,
} from './test-support';
import { sha256TransportChecksum } from './validate';

async function buildParityBundle() {
  const base = await bundle('parity', {
    ingredients: [
      { key: 'AI-FICT', name: 'Fictivolinum' },
      { key: 'AI-RO-DIAC', name: 'Mărinoxinum Șintetic' },
      { key: 'AI-CEDILLA', name: 'Ţiplexinum' },
      { key: 'AI-COMMON', name: 'Comunium' },
    ],
    products: [
      {
        key: 'SP-FICTIVOL',
        name: 'Fictivol',
        ingredientKeys: ['AI-FICT'],
        cim: 'CIM-RO-0042',
      },
      {
        key: 'SP-MARINOX',
        name: 'Mărinox',
        ingredientKeys: ['AI-RO-DIAC'],
        cim: 'CIM-RO-0099',
      },
      {
        key: 'SP-SINTETICA',
        name: 'Șintetica Forte',
        ingredientKeys: ['AI-RO-DIAC', 'AI-FICT'],
        cim: 'CIM-RO-0100',
      },
      {
        key: 'SP-TIPLEX',
        name: 'Țiplex',
        ingredientKeys: ['AI-CEDILLA'],
      },
      {
        key: 'SP-IMAGIVOL',
        name: 'Îmagivol Âmbra',
        ingredientKeys: ['AI-COMMON'],
      },
      ...Array.from({ length: 55 }, (_, i) => ({
        key: `SP-TRUNC-${String(i).padStart(3, '0')}`,
        name: `Truncmed ${String(i).padStart(3, '0')}`,
        ingredientKeys: ['AI-COMMON'],
      })),
    ],
  });

  // Add originalDciText to one product so DCI folding is also covered.
  const decoded = deserializeCatalogue(base.text);
  if (!decoded.ok) throw new Error('Expected parity bundle to deserialize');
  const patched = sealCatalogue({
    ...decoded.snapshot,
    products: decoded.snapshot.products.map((p, idx) =>
      idx === 0
        ? { ...p, originalDciText: presentField('Dci-Originală-Unică') }
        : p,
    ),
  });
  const text = serializeCatalogue(patched);
  const checksum = await sha256TransportChecksum(
    new TextEncoder().encode(text),
  );
  return {
    ...base,
    text,
    manifest: { ...base.manifest, checksum },
  };
}

describe('persisted search index parity', () => {
  it('matches searchSlimMedicationIndex identically across query classes and limits', async () => {
    const store = testStore();
    const parityBundle = await buildParityBundle();
    await store.updates.stageAndActivate(
      parityBundle.manifest,
      parityBundle.text,
    );
    const reader = (await store.openReader())!;
    try {
      const referenceIndex = createSlimMedicationSearchIndex(
        await reader.searchIndexEntries(),
      );
      const queries = [
        // Empty & whitespace
        '',
        '   \t\n ',
        // 1-char & 2-char queries
        'f',
        'ă',
        'ş',
        '9',
        'z',
        'fi',
        'mă',
        'și',
        'ți',
        'sy',
        'zz',
        // Prefix & mid-word substring
        'fict',
        'ctiv',
        'lab',
        'synthetica laboratories',
        'fictivol parity',
        // Romanian diacritics (uppercase, lowercase, comma-below, cedilla)
        'măr',
        'MĂR',
        'mar',
        'șin',
        'ŞIN',
        'sin',
        'țip',
        'ŢIP',
        'tip',
        'îma',
        'âmb',
        // originalDciText & ingredient
        'dci-originala-unica',
        'originala',
        'fictivolinum',
        // ATC & CIM exact, prefix, and mid-code (mid-code must NOT match code)
        'SYN-SP-FICTIVOL',
        'SYN-SP-FICT',
        'CIM-RO-0042',
        'CIM-RO-00',
        'RO-0042',
        // Truncation (> 50 matches) & no-match
        'truncmed',
        'comunium',
        'nonexistent-query',
      ];

      for (const q of queries) {
        const expected = searchSlimMedicationIndex(referenceIndex, q);
        const actual = await reader.searchPersistedIndex?.(q);
        expect(actual, `query=${JSON.stringify(q)}`).toEqual(expected);
      }

      for (const limit of [0, 1, 5, 50, 100]) {
        const expected = searchSlimMedicationIndex(
          referenceIndex,
          'truncmed',
          limit,
        );
        const actual = await reader.searchPersistedIndex?.('truncmed', limit);
        expect(actual, `limit=${limit}`).toEqual(expected);
      }
    } finally {
      reader.release();
      store.close();
    }
  });

  it('returns an empty page (not null) for an empty v2 catalogue', async () => {
    const store = testStore();
    const empty = await bundle('empty', { products: [], ingredients: [] });
    await store.updates.stageAndActivate(empty.manifest, empty.text);
    const reader = (await store.openReader())!;
    try {
      expect(await reader.searchPersistedIndex?.('fictivol')).toEqual({
        matches: [],
        total: 0,
        truncated: false,
      });
    } finally {
      reader.release();
      store.close();
    }
  });
});

describe('persisted search index lifecycle and cleanup', () => {
  it('leaves zero orphaned search index rows on QuotaExceededError during token staging', async () => {
    const name = uniqueName('quota-tokens');
    let failTokens = false;
    const store = testStore({
      name,
      onStaged: ({ store: stagedStore }) => {
        if (failTokens && stagedStore === 'productIngredients') {
          throw Object.assign(new Error('Synthetic token quota'), {
            name: 'QuotaExceededError',
          });
        }
      },
    });
    const alpha = await bundle('alpha');
    await store.updates.stageAndActivate(alpha.manifest, alpha.text);
    const beta = await bundle('beta');
    failTokens = true;

    await store.updates.stageBundle(beta.manifest, beta.text);
    expect(store.getState()).toMatchObject({
      status: 'storage-quota',
      generation: { generationId: alpha.generationId },
    });

    const db = await testDatabase(name);
    try {
      expect(
        await db.searchEntries
          .where('generationId')
          .equals(beta.generationId)
          .count(),
      ).toBe(0);
      expect(
        await db.searchTokens
          .where('generationId')
          .equals(beta.generationId)
          .count(),
      ).toBe(0);
      expect(
        await db.searchTokens
          .where('generationId')
          .equals(alpha.generationId)
          .count(),
      ).toBeGreaterThan(0);
    } finally {
      db.close();
      store.close();
    }
  });

  it('removes superseded search index rows during GC, rollback, and clearAllLocalData', async () => {
    const name = uniqueName('gc-tokens');
    const clock = testClock();
    const store = testStore({
      name,
      now: clock.now,
      retainReadyForMs: 1_000,
    });
    const alpha = await bundle('alpha');
    const beta = await bundle('beta');
    const gamma = await bundle('gamma');

    await store.updates.stageAndActivate(alpha.manifest, alpha.text);
    await store.updates.stageAndActivate(beta.manifest, beta.text);

    // Roll back to alpha and verify persisted search still works.
    expect(await store.rollback()).toEqual({ ok: true });
    const rolledReader = (await store.openReader())!;
    expect(rolledReader.generationId).toBe(alpha.generationId);
    expect(
      (await rolledReader.searchPersistedIndex?.('fictivol alpha'))?.total,
    ).toBe(1);
    rolledReader.release();

    // Activate gamma, expire retention window, and collect beta.
    await store.updates.stageAndActivate(gamma.manifest, gamma.text);
    clock.tick(2_000);
    await store.collect();

    const db = await testDatabase(name);
    try {
      expect(
        await db.searchEntries
          .where('generationId')
          .equals(beta.generationId)
          .count(),
      ).toBe(0);
      expect(
        await db.searchTokens
          .where('generationId')
          .equals(beta.generationId)
          .count(),
      ).toBe(0);
      expect(
        await db.searchTokens
          .where('generationId')
          .equals(gamma.generationId)
          .count(),
      ).toBeGreaterThan(0);

      await store.preferences.clearAllLocalData();
      expect(await db.searchEntries.count()).toBe(0);
      expect(await db.searchTokens.count()).toBe(0);
    } finally {
      db.close();
      store.close();
    }
  });
});
