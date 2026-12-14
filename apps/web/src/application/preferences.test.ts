import { expect, it, vi } from 'vitest';
import {
  deriveStableId,
  type DatasetStateSource,
  type DatasetUpdateState,
  type FavoriteEntry,
  type LocalPreferencesStore,
  type LocalDatasetGeneration,
  type RecentSearchEntry,
} from '@intermed/domain';
import {
  buildPreferencesExport,
  createPreferencesService,
  MAX_PREFERENCES_BACKUP_BYTES,
  parsePreferencesBackup,
} from './preferences';

const productId = deriveStableId(
  'MedicationProduct',
  'synthetic-source',
  'SP-FICTIVOL',
);
const datasetVersionId = deriveStableId(
  'DatasetVersion',
  'synthetic-source',
  'alpha',
);
const removedProductId = deriveStableId(
  'MedicationProduct',
  'synthetic-source',
  'SP-REMOVED',
);
const unresolvedProductId = deriveStableId(
  'MedicationProduct',
  'synthetic-source',
  'SP-UNRESOLVED',
);
if (
  !productId.ok ||
  !datasetVersionId.ok ||
  !removedProductId.ok ||
  !unresolvedProductId.ok
)
  throw new Error('Synthetic stable ids could not be created');

const favorite: FavoriteEntry = {
  productId: productId.id,
  createdAt: '2026-10-01T00:00:00.000Z',
  lastKnownDisplayName: 'Fictivol alpha',
  lastKnownDatasetVersionId: datasetVersionId.id,
  status: 'available',
};

const recentSearch: RecentSearchEntry = {
  id: '2026-10-02T00:00:00.000Z#fictivol',
  query: 'fictivol',
  occurredAt: '2026-10-02T00:00:00.000Z',
  lastKnownDatasetVersionId: datasetVersionId.id,
};

const generation: LocalDatasetGeneration = {
  generationId: datasetVersionId.id,
  dataset: 'synthetic-medication-catalogue',
  version: 'synthetic-alpha',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: [],
  publishedAt: null,
  importedAt: '2026-10-01T00:00:00.000Z',
  downloadedAt: '2026-10-02T00:00:00.000Z',
  checksum: 'synthetic-checksum',
  coverage: 'Fictional fixtures only.',
  recordCounts: { products: 1 },
  synthetic: true,
};

function dataset(state: DatasetUpdateState): DatasetStateSource {
  return { getState: () => state, subscribe: () => () => {} };
}

function preferences(
  overrides: Partial<LocalPreferencesStore> = {},
): LocalPreferencesStore {
  return {
    listFavorites: async () => [],
    addFavorite: async () => favorite,
    removeFavorite: async () => undefined,
    restoreFavorites: async (favorites) => ({
      status: 'restored',
      addedCount: favorites.length,
      existingCount: 0,
    }),
    listRecentSearches: async () => [],
    addRecentSearch: async ({ query, lastKnownDatasetVersionId }) => ({
      id: '2026-10-02T00:00:00.000Z#fictivol',
      query,
      occurredAt: '2026-10-02T00:00:00.000Z',
      lastKnownDatasetVersionId,
    }),
    clearRecentSearches: async () => undefined,
    listProductTombstones: async () => [],
    clearAllLocalData: async () => ({ status: 'cleared' }),
    ...overrides,
  };
}

it('shows tombstone dates and active-generation favorite statuses', async () => {
  const removed: FavoriteEntry = {
    ...favorite,
    productId: removedProductId.id,
    lastKnownDisplayName: 'Placebex alpha',
    status: 'removed',
  };
  const unresolved: FavoriteEntry = {
    ...favorite,
    productId: unresolvedProductId.id,
    lastKnownDisplayName: 'Synthetica alpha',
    status: 'unresolved',
  };
  const store = preferences({
    listFavorites: async () => [favorite, removed, unresolved],
    listProductTombstones: async () => [
      {
        productId: removed.productId,
        lastKnownDisplayName: 'Placebex alpha',
        removedAt: '2026-10-03T12:00:00.000Z',
      },
    ],
  });

  await expect(
    createPreferencesService(
      store,
      dataset({ status: 'ready', generation }),
    ).listFavorites(),
  ).resolves.toEqual([
    { ...favorite, status: 'available', removedAt: null },
    { ...removed, removedAt: '2026-10-03T12:00:00.000Z' },
    { ...unresolved, removedAt: null },
  ]);
});

it('marks favorites not checkable when there is no active dataset', async () => {
  const store = preferences({ listFavorites: async () => [favorite] });
  await expect(
    createPreferencesService(
      store,
      dataset({ status: 'never-downloaded' }),
    ).listFavorites(),
  ).resolves.toEqual([
    { ...favorite, status: 'not-checkable', removedAt: null },
  ]);
});

it('records only a trimmed opened query with the generation that produced it', async () => {
  const addRecentSearch = vi.fn(preferences().addRecentSearch);
  const service = createPreferencesService(
    preferences({ addRecentSearch }),
    dataset({ status: 'ready', generation }),
  );

  await expect(
    service.recordOpenedSearch('  fictivol  ', generation.generationId),
  ).resolves.toEqual(recentSearch);
  expect(addRecentSearch).toHaveBeenCalledWith({
    query: 'fictivol',
    lastKnownDatasetVersionId: datasetVersionId.id,
  });
});

it('builds an export containing only the documented preferences envelope', () => {
  expect(
    buildPreferencesExport({
      exportedAt: '2026-10-09T08:15:30.000Z',
      favorites: [favorite],
      recentSearches: [recentSearch],
    }),
  ).toEqual({
    format: 'intermed-preferences',
    version: 1,
    exportedAt: '2026-10-09T08:15:30.000Z',
    favorites: [favorite],
    recentSearches: [recentSearch],
  });
});

it('preserves storage errors instead of reporting a successful preferences read', async () => {
  const failure = new Error('synthetic local read failure');
  const service = createPreferencesService(
    preferences({
      listRecentSearches: async () => {
        throw failure;
      },
    }),
    dataset({ status: 'never-downloaded' }),
  );

  await expect(service.listRecentSearches()).rejects.toBe(failure);
});

it('round-trips a version-1 preferences export while dropping display names and recent searches', () => {
  const exported = buildPreferencesExport({
    exportedAt: '2026-10-09T08:15:30.000Z',
    favorites: [
      {
        ...favorite,
        lastKnownDisplayName: 'Untrusted free text from backup',
      },
    ],
    recentSearches: [recentSearch],
  });

  const parsed = parsePreferencesBackup(JSON.stringify(exported));
  expect(parsed).toEqual({
    ok: true,
    exportedAt: '2026-10-09T08:15:30.000Z',
    favorites: [
      {
        productId: favorite.productId,
        createdAt: favorite.createdAt,
      },
    ],
    totalEntriesInFile: 1,
    duplicateEntriesInFile: 0,
    ignoredRecentSearchesCount: 1,
  });
});

it('deduplicates duplicate medication identifiers within a backup file', () => {
  const raw = JSON.stringify({
    format: 'intermed-preferences',
    version: 1,
    exportedAt: '2026-10-09T08:15:30.000Z',
    favorites: [
      favorite,
      { ...favorite, createdAt: '2026-10-05T00:00:00.000Z' },
    ],
    recentSearches: [],
  });

  const parsed = parsePreferencesBackup(raw);
  expect(parsed).toEqual({
    ok: true,
    exportedAt: '2026-10-09T08:15:30.000Z',
    favorites: [
      {
        productId: favorite.productId,
        createdAt: favorite.createdAt,
      },
    ],
    totalEntriesInFile: 2,
    duplicateEntriesInFile: 1,
    ignoredRecentSearchesCount: 0,
  });
});

it('rejects oversized, malformed, unsupported-version, and invalid-id backup files', () => {
  const oversized = parsePreferencesBackup(
    '{}',
    MAX_PREFERENCES_BACKUP_BYTES + 1,
  );
  expect(oversized).toMatchObject({ ok: false, code: 'file-too-large' });

  expect(parsePreferencesBackup('{not valid json')).toMatchObject({
    ok: false,
    code: 'invalid-json',
  });

  expect(parsePreferencesBackup('[]')).toMatchObject({
    ok: false,
    code: 'invalid-shape',
  });

  expect(
    parsePreferencesBackup(
      JSON.stringify({
        format: 'other-app',
        version: 1,
        exportedAt: '2026-10-09T08:15:30.000Z',
        favorites: [],
        recentSearches: [],
      }),
    ),
  ).toMatchObject({ ok: false, code: 'invalid-format' });

  expect(
    parsePreferencesBackup(
      JSON.stringify({
        format: 'intermed-preferences',
        version: 2,
        exportedAt: '2026-10-09T08:15:30.000Z',
        favorites: [],
        recentSearches: [],
      }),
    ),
  ).toMatchObject({ ok: false, code: 'unsupported-version' });

  expect(
    parsePreferencesBackup(
      JSON.stringify({
        format: 'intermed-preferences',
        version: 1,
        exportedAt: '2026-10-09T08:15:30.000Z',
        favorites: [
          {
            ...favorite,
            productId: 'calc:bmi',
          },
        ],
        recentSearches: [],
      }),
    ),
  ).toMatchObject({ ok: false, code: 'invalid-favorite-id' });

  expect(
    parsePreferencesBackup(
      JSON.stringify({
        format: 'intermed-preferences',
        version: 1,
        exportedAt: '2026-10-09T08:15:30.000Z',
        favorites: [
          {
            ...favorite,
            createdAt: 'not-a-timestamp',
          },
        ],
        recentSearches: [],
      }),
    ),
  ).toMatchObject({ ok: false, code: 'invalid-shape' });
});

it('computes preview counts against existing favorites without mutating storage', async () => {
  const restoreFavorites = vi.fn(preferences().restoreFavorites);
  const service = createPreferencesService(
    preferences({
      listFavorites: async () => [favorite],
      restoreFavorites,
    }),
    dataset({ status: 'never-downloaded' }),
  );
  const secondFavorite: FavoriteEntry = {
    ...favorite,
    productId: removedProductId.id,
    lastKnownDisplayName: 'Placebex alpha',
  };
  const raw = JSON.stringify(
    buildPreferencesExport({
      exportedAt: '2026-10-09T08:15:30.000Z',
      favorites: [favorite, secondFavorite],
      recentSearches: [recentSearch],
    }),
  );

  const preview = await service.previewFavoritesRestore(raw);
  expect(preview).toEqual({
    ok: true,
    preview: {
      exportedAt: '2026-10-09T08:15:30.000Z',
      totalInBackup: 2,
      duplicateInBackup: 0,
      newCount: 1,
      existingCount: 1,
      ignoredRecentSearchesCount: 1,
      favorites: [
        { productId: favorite.productId, createdAt: favorite.createdAt },
        {
          productId: secondFavorite.productId,
          createdAt: secondFavorite.createdAt,
        },
      ],
    },
  });
  expect(restoreFavorites).not.toHaveBeenCalled();
});

it('rejects crafted backup IDs containing spaces, bidi overrides, Unicode controls, or oversized segments', () => {
  const unit = '\u001f';
  const craftedProductIds = [
    `mp${unit}synthetic-source${unit}SP FICTIVOL free text`,
    `mp${unit}synthetic source${unit}SP-FICTIVOL`,
    `mp${unit}synthetic-source${unit}SP-\u202eFICTIVOL`,
    `mp${unit}synthetic-source${unit}SP-\u2066FICTIVOL`,
    `mp${unit}synthetic-source${unit}SP-\u200bFICTIVOL`,
    `mp${unit}synthetic-source${unit}SP-\u0085FICTIVOL`,
    `mp${unit}synthetic-source${unit}${'A'.repeat(129)}`,
    `mp${unit}${'s'.repeat(65)}${unit}SP-FICTIVOL`,
  ];

  for (const badProductId of craftedProductIds) {
    const raw = JSON.stringify({
      format: 'intermed-preferences',
      version: 1,
      exportedAt: '2026-10-09T08:15:30.000Z',
      favorites: [{ ...favorite, productId: badProductId }],
      recentSearches: [],
    });
    expect(parsePreferencesBackup(raw)).toMatchObject({
      ok: false,
      code: 'invalid-favorite-id',
    });
  }

  const craftedDatasetVersionIds = [
    `dv${unit}synthetic-source${unit}gen free text`,
    `dv${unit}synthetic-source${unit}gen-\u202ealpha`,
    `dv${unit}synthetic-source${unit}gen-\u2066alpha`,
    `dv${unit}synthetic-source${unit}${'a'.repeat(129)}`,
    `dv${unit}${'s'.repeat(65)}${unit}alpha`,
  ];

  for (const badVersionId of craftedDatasetVersionIds) {
    const raw = JSON.stringify({
      format: 'intermed-preferences',
      version: 1,
      exportedAt: '2026-10-09T08:15:30.000Z',
      favorites: [{ ...favorite, lastKnownDatasetVersionId: badVersionId }],
      recentSearches: [],
    });
    expect(parsePreferencesBackup(raw)).toMatchObject({
      ok: false,
      code: 'invalid-shape',
    });
  }
});

it('accepts valid composite synthetic keys, gen-<sha256> versions, and Romanian NFC keys in backups', () => {
  const compositeProduct = deriveStableId(
    'MedicationProduct',
    'synthetic-source',
    'SP-PLACEBEX+AI-PLACEBEXIUM',
  );
  const romanianProduct = deriveStableId(
    'MedicationProduct',
    'ro.anm.fictiv',
    'produs-șțăâî-01',
  );
  const genVersion = deriveStableId(
    'DatasetVersion',
    'synthetic-source',
    `gen-${'a'.repeat(64)}`,
  );
  expect(compositeProduct.ok && romanianProduct.ok && genVersion.ok).toBe(true);
  if (!compositeProduct.ok || !romanianProduct.ok || !genVersion.ok) return;

  const raw = JSON.stringify(
    buildPreferencesExport({
      exportedAt: '2026-10-09T08:15:30.000Z',
      favorites: [
        {
          ...favorite,
          productId: compositeProduct.id,
          lastKnownDatasetVersionId: genVersion.id,
        },
        {
          ...favorite,
          productId: romanianProduct.id,
          lastKnownDatasetVersionId: genVersion.id,
        },
      ],
      recentSearches: [],
    }),
  );

  expect(parsePreferencesBackup(raw)).toEqual({
    ok: true,
    exportedAt: '2026-10-09T08:15:30.000Z',
    favorites: [
      { productId: compositeProduct.id, createdAt: favorite.createdAt },
      { productId: romanianProduct.id, createdAt: favorite.createdAt },
    ],
    totalEntriesInFile: 2,
    duplicateEntriesInFile: 0,
    ignoredRecentSearchesCount: 0,
  });
});
