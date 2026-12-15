import {
  parseStableId,
  type ClearLocalDataResult,
  type DatasetStateSource,
  type FavoriteEntry,
  type FavoriteStatus,
  type LocalPreferencesStore,
  type MedicationProductId,
  type ProductTombstone,
  type RecentSearchEntry,
  type RestoreFavoriteInput,
  type RestoreFavoritesResult,
} from '@intermed/domain';

/** Maximum accepted size for a local preferences JSON backup (1 MiB). */
export const MAX_PREFERENCES_BACKUP_BYTES = 1024 * 1024;

/** Maximum number of favorite entries accepted from one local backup file. */
export const MAX_FAVORITES_PER_BACKUP = 5_000;

const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

const FAVORITE_STATUSES = new Set<string>([
  'available',
  'removed',
  'unresolved',
]);

export interface FavoriteListItem extends Omit<FavoriteEntry, 'status'> {
  readonly status: FavoriteStatus | 'not-checkable';
  readonly removedAt: string | null;
}

export interface PreferencesExport {
  readonly format: 'intermed-preferences';
  readonly version: 1;
  readonly exportedAt: string;
  readonly favorites: readonly FavoriteEntry[];
  readonly recentSearches: readonly RecentSearchEntry[];
}

export interface PreferencesExportInput {
  readonly exportedAt: string;
  readonly favorites: readonly FavoriteEntry[];
  readonly recentSearches: readonly RecentSearchEntry[];
}

export type PreferencesBackupValidationErrorCode =
  | 'file-too-large'
  | 'invalid-json'
  | 'invalid-format'
  | 'unsupported-version'
  | 'invalid-shape'
  | 'invalid-favorite-id'
  | 'too-many-favorites';

export type ParsePreferencesBackupResult =
  | {
      readonly ok: true;
      readonly exportedAt: string;
      readonly favorites: readonly RestoreFavoriteInput[];
      readonly totalEntriesInFile: number;
      readonly duplicateEntriesInFile: number;
      readonly ignoredRecentSearchesCount: number;
    }
  | {
      readonly ok: false;
      readonly code: PreferencesBackupValidationErrorCode;
      readonly message: string;
    };

export interface FavoritesRestorePreview {
  readonly exportedAt: string;
  readonly totalInBackup: number;
  readonly duplicateInBackup: number;
  readonly newCount: number;
  readonly existingCount: number;
  readonly ignoredRecentSearchesCount: number;
  readonly favorites: readonly RestoreFavoriteInput[];
}

export type PreviewFavoritesRestoreResult =
  | {
      readonly ok: true;
      readonly preview: FavoritesRestorePreview;
    }
  | {
      readonly ok: false;
      readonly code: PreferencesBackupValidationErrorCode;
      readonly message: string;
    };

export interface PreferencesService {
  listFavorites(): Promise<readonly FavoriteListItem[]>;
  isFavorite(productId: string): Promise<boolean>;
  addFavorite(input: {
    readonly productId: FavoriteEntry['productId'];
    readonly lastKnownDisplayName: string;
    readonly lastKnownDatasetVersionId: FavoriteEntry['lastKnownDatasetVersionId'];
  }): Promise<FavoriteEntry>;
  removeFavorite(productId: FavoriteEntry['productId']): Promise<void>;
  listRecentSearches(): Promise<readonly RecentSearchEntry[]>;
  recordOpenedSearch(
    query: string,
    datasetVersionId: string | null,
  ): Promise<RecentSearchEntry>;
  clearRecentSearches(): Promise<void>;
  exportPreferences(exportedAt: string): Promise<PreferencesExport>;
  previewFavoritesRestore(
    rawText: string,
    byteLength?: number,
  ): Promise<PreviewFavoritesRestoreResult>;
  restoreFavorites(
    favorites: readonly RestoreFavoriteInput[],
  ): Promise<RestoreFavoritesResult>;
  clearAllLocalData(): Promise<ClearLocalDataResult>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ISO_TIMESTAMP_PATTERN.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

/**
 * Strictly validate a version-1 InterMED preferences JSON export and extract
 * only stable medication favorite identifiers and ISO timestamps.
 * Recent searches and free-text fields (such as display names) are never
 * imported.
 */
export function parsePreferencesBackup(
  rawText: string,
  byteLength?: number,
): ParsePreferencesBackupResult {
  const encodedBytes = new TextEncoder().encode(rawText).byteLength;
  if (
    (byteLength !== undefined && byteLength > MAX_PREFERENCES_BACKUP_BYTES) ||
    encodedBytes > MAX_PREFERENCES_BACKUP_BYTES
  ) {
    return {
      ok: false,
      code: 'file-too-large',
      message: 'Backup file exceeds the 1 MB size limit.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      code: 'invalid-json',
      message: 'Selected file is not valid JSON.',
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      code: 'invalid-shape',
      message: 'Backup file must contain a JSON object.',
    };
  }

  if (parsed.format !== 'intermed-preferences') {
    return {
      ok: false,
      code: 'invalid-format',
      message: 'Selected file is not an InterMED preferences backup.',
    };
  }

  if (parsed.version !== 1) {
    return {
      ok: false,
      code: 'unsupported-version',
      message:
        'Unsupported backup version. Only version 1 InterMED preferences backups can be restored.',
    };
  }

  if (
    !isValidIsoTimestamp(parsed.exportedAt) ||
    !Array.isArray(parsed.favorites) ||
    !Array.isArray(parsed.recentSearches)
  ) {
    return {
      ok: false,
      code: 'invalid-shape',
      message: 'Backup file is missing required preferences fields.',
    };
  }

  if (parsed.favorites.length > MAX_FAVORITES_PER_BACKUP) {
    return {
      ok: false,
      code: 'too-many-favorites',
      message: `Backup file exceeds the maximum of ${MAX_FAVORITES_PER_BACKUP} favorites.`,
    };
  }

  const seenIds = new Set<MedicationProductId>();
  const favorites: RestoreFavoriteInput[] = [];
  let duplicateEntriesInFile = 0;

  for (const entry of parsed.favorites) {
    if (!isPlainRecord(entry)) {
      return {
        ok: false,
        code: 'invalid-shape',
        message: 'Backup file contains a malformed favorite entry.',
      };
    }

    if (typeof entry.productId !== 'string') {
      return {
        ok: false,
        code: 'invalid-favorite-id',
        message: 'Backup file contains an invalid medication identifier.',
      };
    }
    const parsedProductId = parseStableId('MedicationProduct', entry.productId);
    if (!parsedProductId.ok) {
      return {
        ok: false,
        code: 'invalid-favorite-id',
        message: 'Backup file contains an invalid medication identifier.',
      };
    }

    if (
      !isValidIsoTimestamp(entry.createdAt) ||
      typeof entry.lastKnownDisplayName !== 'string' ||
      typeof entry.status !== 'string' ||
      !FAVORITE_STATUSES.has(entry.status)
    ) {
      return {
        ok: false,
        code: 'invalid-shape',
        message: 'Backup file contains a malformed favorite entry.',
      };
    }

    if (entry.lastKnownDatasetVersionId !== null) {
      if (
        typeof entry.lastKnownDatasetVersionId !== 'string' ||
        !parseStableId('DatasetVersion', entry.lastKnownDatasetVersionId).ok
      ) {
        return {
          ok: false,
          code: 'invalid-shape',
          message: 'Backup file contains a malformed favorite entry.',
        };
      }
    }

    if (seenIds.has(parsedProductId.id)) {
      duplicateEntriesInFile += 1;
      continue;
    }

    seenIds.add(parsedProductId.id);
    favorites.push({
      productId: parsedProductId.id,
      createdAt: new Date(Date.parse(entry.createdAt)).toISOString(),
    });
  }

  return {
    ok: true,
    exportedAt: new Date(Date.parse(parsed.exportedAt)).toISOString(),
    favorites,
    totalEntriesInFile: parsed.favorites.length,
    duplicateEntriesInFile,
    ignoredRecentSearchesCount: parsed.recentSearches.length,
  };
}

export function buildPreferencesExport(
  input: PreferencesExportInput,
): PreferencesExport {
  return {
    format: 'intermed-preferences',
    version: 1,
    exportedAt: input.exportedAt,
    favorites: input.favorites,
    recentSearches: input.recentSearches,
  };
}

/** Compose local-only preferences without exposing a persistence vendor to UI. */
export function createPreferencesService(
  store: LocalPreferencesStore,
  dataset: DatasetStateSource,
): PreferencesService {
  return {
    listFavorites: async () => {
      const state = dataset.getState();
      const generation = 'generation' in state ? state.generation : null;
      const [favorites, tombstones] = await Promise.all([
        store.listFavorites(),
        store.listProductTombstones(),
      ]);
      const tombstoneByProductId = new Map(
        tombstones.map((tombstone: ProductTombstone) => [
          tombstone.productId,
          tombstone,
        ]),
      );
      return favorites.map((favorite) => {
        const tombstone =
          favorite.status === 'removed'
            ? tombstoneByProductId.get(favorite.productId)
            : undefined;
        return {
          ...favorite,
          status: generation ? favorite.status : 'not-checkable',
          removedAt: tombstone?.removedAt ?? null,
        };
      });
    },
    isFavorite: async (productId) => {
      const parsed = parseStableId('MedicationProduct', productId);
      if (!parsed.ok) return false;
      return store.hasFavorite(parsed.id);
    },
    addFavorite: (input) => store.addFavorite(input),
    removeFavorite: (productId) => store.removeFavorite(productId),
    listRecentSearches: () => store.listRecentSearches(),
    recordOpenedSearch: (query, datasetVersionId) => {
      const trimmedQuery = query.trim();
      if (!trimmedQuery)
        return Promise.reject(
          new Error('An empty query cannot be saved as a recent search.'),
        );
      const parsedVersion = datasetVersionId
        ? parseStableId('DatasetVersion', datasetVersionId)
        : null;
      return store.addRecentSearch({
        query: trimmedQuery,
        lastKnownDatasetVersionId:
          parsedVersion?.ok === true ? parsedVersion.id : null,
      });
    },
    clearRecentSearches: () => store.clearRecentSearches(),
    exportPreferences: async (exportedAt) => {
      console.info('[diag:pref]', 'app.export:start', Date.now());
      try {
        const [favorites, recentSearches] = await Promise.all([
          store.listFavorites(),
          store.listRecentSearches(),
        ]);
        console.info('[diag:pref]', 'app.export:done', Date.now(), {
          favorites: favorites.length,
          recentSearches: recentSearches.length,
        });
        return buildPreferencesExport({
          exportedAt,
          favorites,
          recentSearches,
        });
      } catch (caught) {
        console.info('[diag:pref]', 'app.export:err', Date.now(), {
          name: caught instanceof Error ? caught.name : typeof caught,
          message: caught instanceof Error ? caught.message : String(caught),
        });
        throw caught;
      }
    },
    previewFavoritesRestore: async (rawText, byteLength) => {
      const parsed = parsePreferencesBackup(rawText, byteLength);
      if (!parsed.ok) return parsed;
      const existing = await store.listFavorites();
      const existingIds = new Set(existing.map((entry) => entry.productId));
      let existingCount = 0;
      for (const item of parsed.favorites) {
        if (existingIds.has(item.productId)) existingCount += 1;
      }
      const newCount = parsed.favorites.length - existingCount;
      return {
        ok: true,
        preview: {
          exportedAt: parsed.exportedAt,
          totalInBackup: parsed.favorites.length,
          duplicateInBackup: parsed.duplicateEntriesInFile,
          newCount,
          existingCount,
          ignoredRecentSearchesCount: parsed.ignoredRecentSearchesCount,
          favorites: parsed.favorites,
        },
      };
    },
    restoreFavorites: (favorites) => store.restoreFavorites(favorites),
    clearAllLocalData: () => store.clearAllLocalData(),
  };
}

function unavailable(): Promise<never> {
  return Promise.reject(new Error('Local preferences are unavailable.'));
}

/** Used by isolated view tests that inject dataset state without a local store. */
export const unavailablePreferencesService: PreferencesService = {
  listFavorites: unavailable,
  isFavorite: unavailable,
  addFavorite: unavailable,
  removeFavorite: unavailable,
  listRecentSearches: unavailable,
  recordOpenedSearch: unavailable,
  clearRecentSearches: unavailable,
  exportPreferences: unavailable,
  previewFavoritesRestore: unavailable,
  restoreFavorites: unavailable,
  clearAllLocalData: unavailable,
};
