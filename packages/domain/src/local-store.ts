/**
 * Vendor-neutral contracts for local dataset storage.
 *
 * This module holds pure types only. The concrete IndexedDB/Dexie adapters and
 * the update pipeline live in `@intermed/local-store`, which the application
 * composition root injects. No storage vendor, browser global or network
 * identifier appears here (enforced by scripts/check-boundaries.mjs).
 */

import type {
  ActiveIngredient,
  ATCCode,
  DataSource,
  DatasetVersion,
  DosageForm,
  Manufacturer,
  MappingReviewStatus,
  MarketingAuthorizationHolder,
  MedicationIngredient,
  MedicationProduct,
  RegulatoryDocument,
} from './entities';
import type { MedicationCatalogueSnapshot } from './catalogue';
import type {
  DrugInteraction,
  InteractionEvidence,
  ProviderAvailability,
  ProviderRightsStatus,
} from './interactions/types';
import type {
  MedicationSearchIndexEntry,
  MedicationSearchRecord,
} from './medication-search';
import type {
  ActiveIngredientId,
  DataSourceId,
  DatasetVersionId,
  MedicationProductId,
} from './ids';
import type {
  PublishedBundleDescriptor,
  PublishedDatasetAbsentReason,
  PublishedDatasetManifest,
  PublishedDatasetUnavailableReason,
} from './published-dataset';

/**
 * One locally stored dataset generation: the immutable rows of one published
 * bundle plus the provenance shown in diagnostics and status output.
 */
export interface LocalDatasetGeneration {
  /** Local generation key. Equal to the published dataset version id. */
  readonly generationId: string;
  /** Dataset key identifying the published reference collection. */
  readonly dataset: string;
  /** InterMED publication version of this generation. */
  readonly version: string;
  /** Data schema version this generation follows. */
  readonly schemaVersion: string;
  /** Source identifiers whose material this generation derives from. */
  readonly sourceIds: readonly string[];
  /** InterMED publication time, when the publisher supplied one. */
  readonly publishedAt: string | null;
  /** InterMED import time of the source material behind this generation. */
  readonly importedAt: string;
  /** Local time the bundle finished downloading. Age is measured from here. */
  readonly downloadedAt: string;
  /** Bundle integrity checksum recorded at publication. A corruption check. */
  readonly checksum: string;
  /** Source-supplied coverage summary preserved verbatim. */
  readonly coverage: string;
  /** Published record counts per entity. */
  readonly recordCounts: Readonly<Record<string, number>>;
  /**
   * Whether the generation derives from synthetic development fixtures only.
   * Synthetic generations must be labelled "not for clinical use" in any UI.
   */
  readonly synthetic: boolean;
}

/** A published generation that is not active locally. Used by update states. */
export interface LocalDatasetCandidate {
  readonly generationId: string;
  readonly version: string;
  readonly publishedAt: string | null;
}

/** One ingredient join and its optional canonical ingredient from a detail read. */
export interface MedicationProductDetailIngredient {
  readonly medicationIngredient: MedicationIngredient;
  readonly activeIngredient: ActiveIngredient | null;
}

/** Source-preserving related records assembled from one pinned generation. */
export interface MedicationProductDetail {
  readonly generation: LocalDatasetGeneration;
  readonly product: MedicationProduct;
  readonly ingredients: readonly MedicationProductDetailIngredient[];
  readonly dosageForm: DosageForm | null;
  readonly atcCodes: readonly ATCCode[];
  readonly manufacturers: readonly Manufacturer[];
  readonly marketingAuthorizationHolder: MarketingAuthorizationHolder | null;
  readonly regulatoryDocuments: readonly RegulatoryDocument[];
  readonly dataSource: DataSource | null;
  readonly datasetVersion: DatasetVersion | null;
}

/**
 * Why an update was rejected or could not run. A failed update always keeps
 * the previously active generation; nothing is cleared to make room.
 */
export type DatasetUpdateFailureReason =
  | 'manifest-unavailable'
  | 'invalid-manifest'
  | 'incompatible-schema'
  | 'bundle-unavailable'
  | 'invalid-bundle'
  | 'checksum-mismatch'
  | 'integrity-failed'
  | 'count-mismatch'
  | 'interrupted'
  | 'writer-busy'
  | 'local-data-cleared';

/**
 * Visible local dataset state. It is deliberately explicit: a missing dataset,
 * a restricted store and an evicted store are different situations with
 * different recovery paths, and none of them may be shown as an empty
 * catalogue.
 */
export type DatasetUpdateState =
  /** The local database is being opened. */
  | { readonly status: 'opening' }
  /** No compatible dataset has ever been downloaded into this browser. */
  | { readonly status: 'never-downloaded' }
  /** A generation is active and readable. */
  | { readonly status: 'ready'; readonly generation: LocalDatasetGeneration }
  /** A background manifest check is running. The active generation stays usable. */
  | {
      readonly status: 'checking';
      readonly generation: LocalDatasetGeneration | null;
    }
  /** A newer compatible generation was published and is not downloaded yet. */
  | {
      readonly status: 'update-available';
      readonly generation: LocalDatasetGeneration | null;
      readonly candidate: LocalDatasetCandidate;
    }
  /** A candidate bundle is downloading. The active generation stays usable. */
  | {
      readonly status: 'downloading';
      readonly generation: LocalDatasetGeneration | null;
      readonly candidate: LocalDatasetCandidate;
    }
  /** A downloaded bundle is being staged. Not active until the pointer switch. */
  | {
      readonly status: 'staging';
      readonly generation: LocalDatasetGeneration | null;
      readonly candidate: LocalDatasetCandidate;
    }
  /** The update was rejected or interrupted. The previous generation is kept. */
  | {
      readonly status: 'update-failed';
      readonly reason: DatasetUpdateFailureReason;
      readonly generation: LocalDatasetGeneration | null;
    }
  /** This browser exposes no usable local database API. */
  | { readonly status: 'storage-unavailable' }
  /** The database API exists but this browser/profile refuses to use it. */
  | { readonly status: 'storage-restricted' }
  /** A write hit the storage quota. Staging was aborted; the active data is kept. */
  | {
      readonly status: 'storage-quota';
      readonly generation: LocalDatasetGeneration | null;
    }
  /** The active pointer exists but its rows are gone (evicted or deleted). */
  | { readonly status: 'evicted'; readonly generationId: string }
  /** The stored database was written by a newer, unsupported schema. */
  | { readonly status: 'unsupported-schema' }
  /** Another tab or app version changed the database under this connection. */
  | { readonly status: 'reload-required' };

/** Read access to the state of the local dataset store. */
export interface DatasetStateSource {
  /** Current state. The identity is stable until the store changes. */
  getState(): DatasetUpdateState;
  /** Subscribe to state changes and return an unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/**
 * One reviewed (or unreviewed) crosswalk entry mapping a canonical active
 * ingredient identifier to a provider's source ingredient identifier inside a
 * pinned local generation.
 */
export interface IngredientCrosswalkEntry {
  readonly id: string;
  readonly canonicalIngredientId: ActiveIngredientId;
  readonly sourceId: DataSourceId;
  readonly sourceIngredientId: string;
  readonly mappingVersion: string;
  readonly reviewStatus: MappingReviewStatus;
}

/**
 * Generation-scoped interaction records, linked evidence and ingredient
 * crosswalks stored alongside a local catalogue generation.
 */
export interface LocalInteractionDataset {
  readonly providerId: string;
  readonly sourceId: DataSourceId;
  readonly sourceVersion: string;
  readonly availability: ProviderAvailability;
  readonly rightsStatus: ProviderRightsStatus;
  readonly synthetic: boolean;
  readonly retrievedAt: string;
  readonly records: readonly DrugInteraction[];
  readonly evidence: readonly InteractionEvidence[];
  readonly crosswalks: readonly IngredientCrosswalkEntry[];
}

/**
 * Reader pinned to exactly one generation for its lifetime. Search, detail and
 * interaction evaluation must use one pinned reader so a pointer switch in the
 * middle of an evaluation can never mix two generations.
 */
export interface GenerationReader {
  /** The generation this reader is pinned to. */
  readonly generationId: string;
  /** Provenance of the pinned generation. */
  readonly generation: LocalDatasetGeneration;
  /** One product of the pinned generation, or null when absent. */
  product(id: MedicationProductId): Promise<MedicationProduct | null>;
  /** One active ingredient of the pinned generation, or null when absent. */
  ingredient(id: ActiveIngredientId): Promise<ActiveIngredient | null>;
  /** Product-to-ingredient links of one product of the pinned generation. */
  productIngredients(
    productId: MedicationProductId,
  ): Promise<readonly MedicationIngredient[]>;
  /** Related product detail records from this reader's pinned generation. */
  productDetail(
    productId: MedicationProductId,
  ): Promise<MedicationProductDetail | null>;
  /** Generation-scoped name lookup. Prefix is matched on a folded name. */
  productsByNamePrefix(prefix: string): Promise<readonly MedicationProduct[]>;
  /** Generation-scoped DCI lookup. Prefix is matched on a folded DCI token. */
  ingredientsByDciPrefix(prefix: string): Promise<readonly ActiveIngredient[]>;
  /** Products carrying one ATC code in the pinned generation. */
  productsByAtcCode(code: string): Promise<readonly MedicationProduct[]>;
  /** Product ids of the pinned generation, in stable id order. */
  productIds(): Promise<readonly MedicationProductId[]>;
  /**
   * Search projections of products and their searchable labels from this
   * pinned generation only. Implementations may scan once to build an
   * in-memory index; callers must not combine rows from another generation.
   */
  searchRecords(): Promise<readonly MedicationSearchRecord[]>;
  /** Active ingredients of the pinned generation, for direct ingredient input. */
  ingredients?(): Promise<readonly ActiveIngredient[]>;
  /** Atomic catalogue snapshot of the pinned generation for interaction evaluation. */
  catalogueSnapshot?(): Promise<MedicationCatalogueSnapshot>;
  /** Generation-scoped interaction records stored locally. */
  interactionRecords?(): Promise<readonly DrugInteraction[]>;
  /** Generation-scoped interaction evidence records stored locally. */
  interactionEvidence?(): Promise<readonly InteractionEvidence[]>;
  /** Generation-scoped ingredient crosswalk entries stored locally. */
  ingredientCrosswalks?(): Promise<readonly IngredientCrosswalkEntry[]>;
  /**
   * Slim, pre-folded search index entries from this pinned generation only.
   * Returns only stable product ids and folded search terms without retaining
   * full product entities.
   */
  searchIndexEntries(): Promise<readonly MedicationSearchIndexEntry[]>;
  /**
   * Batch-hydrate at most `MAX_MEDICATION_SEARCH_RESULTS` product ids into
   * complete search records inside one read-only transaction scoped to this
   * pinned generation, preserving requested id order.
   */
  searchRecordsByIds(
    productIds: readonly MedicationProductId[],
  ): Promise<readonly MedicationSearchRecord[]>;
  /**
   * Release the retention pin this reader holds on its generation. Optional:
   * an unreleased pin only retains data longer, never less.
   */
  release(): void;
}

/**
 * Outcome of a rollback: `previous-incomplete` when the retained previous
 * generation lost rows and would only read back as evicted (Greptile round 2
 * finding 4), `none` when no previous generation is retained.
 */
export type RollbackResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'none' | 'previous-incomplete' };

/** Local generations: pinning, rollback and safe retention/garbage collection. */
export interface DatasetGenerationRepository {
  /**
   * Pin the active generation and return a reader for it. Returns null when no
   * generation is active, the active generation was evicted, or storage is in
   * one of the unavailable states.
   */
  openReader(): Promise<GenerationReader | null>;
  /** Pin one specific generation. Returns null when it is not readable. */
  openPinnedReader(generationId: string): Promise<GenerationReader | null>;
  /**
   * Switch the active pointer back to the retained previous generation,
   * verifying its completeness inside the switching transaction. Never moves
   * the pointer when the previous generation is missing, not ready or has
   * lost rows.
   */
  rollback(): Promise<RollbackResult>;
  /**
   * Delete staged leftovers and ready generations that are neither active,
   * previous, pinned here, nor inside the cross-tab retention window.
   * Returns the removed generation ids. Never removes the active generation.
   */
  collect(): Promise<readonly string[]>;
}

/** Reason a favorite is or is not resolvable in the active generation. */
export type FavoriteStatus = 'available' | 'removed' | 'unresolved';

/**
 * A local favorite. The stable product identifier is the identity: a catalogue
 * replacement may mark it removed, but never remaps it to a similar product.
 */
export interface FavoriteEntry {
  readonly productId: MedicationProductId;
  readonly createdAt: string;
  readonly lastKnownDisplayName: string;
  readonly lastKnownDatasetVersionId: DatasetVersionId | null;
  readonly status: FavoriteStatus;
}

/** One locally retained search query. Query text is never logged or sent. */
export interface RecentSearchEntry {
  readonly id: string;
  readonly query: string;
  readonly occurredAt: string;
  readonly lastKnownDatasetVersionId: DatasetVersionId | null;
}

/** Tombstone for a favorited product that a later generation no longer has. */
export interface ProductTombstone {
  readonly productId: MedicationProductId;
  readonly lastKnownDisplayName: string;
  readonly removedAt: string;
}

/**
 * Outcome of the explicit clear-all of local data (R78). Clearing is a writer
 * operation and is refused while another tab is staging or activating, instead
 * of racing it and leaving orphaned rows behind.
 */
export type ClearLocalDataResult =
  | { readonly status: 'cleared' }
  | { readonly status: 'refused'; readonly reason: 'writer-busy' };

/**
 * Local preferences. They live outside dataset generations, use stable product
 * identifiers and migrate independently of catalogue replacement.
 */
export interface LocalPreferencesStore {
  listFavorites(): Promise<readonly FavoriteEntry[]>;
  addFavorite(input: {
    readonly productId: MedicationProductId;
    readonly lastKnownDisplayName: string;
    readonly lastKnownDatasetVersionId: DatasetVersionId | null;
  }): Promise<FavoriteEntry>;
  removeFavorite(productId: MedicationProductId): Promise<void>;
  listRecentSearches(): Promise<readonly RecentSearchEntry[]>;
  addRecentSearch(input: {
    readonly query: string;
    readonly lastKnownDatasetVersionId: DatasetVersionId | null;
  }): Promise<RecentSearchEntry>;
  clearRecentSearches(): Promise<void>;
  listProductTombstones(): Promise<readonly ProductTombstone[]>;
  /**
   * Delete every local dataset and preference record. Explicit user action.
   * Runs under the dataset writer lock and is refused with `writer-busy` while
   * another tab is writing; nothing is deleted then. A completed clear also
   * invalidates updates that are already in flight: they stop without writing
   * instead of restoring what the user just deleted.
   */
  clearAllLocalData(): Promise<ClearLocalDataResult>;
}

/**
 * Background check, download and activation of published generations.
 * `stageBundle` takes the bundle payload directly so tests and the test-only
 * browser harness can drive the pipeline without any network access.
 */
export interface DatasetUpdatePipeline {
  /** Check the published manifest only. Never downloads a bundle. */
  checkForUpdate(): Promise<DatasetUpdateState>;
  /** Check, download, validate, stage and activate the published generation. */
  downloadAndActivate(): Promise<DatasetUpdateState>;
  /** Validate and stage one supplied bundle. Does not change the active pointer. */
  stageBundle(
    manifest: PublishedDatasetManifest,
    bundleText: string,
  ): Promise<DatasetUpdateState>;
  /** Activate one already staged generation with a single pointer switch. */
  activate(generationId: string): Promise<DatasetUpdateState>;
  /** Stage and then activate one supplied bundle. */
  stageAndActivate(
    manifest: PublishedDatasetManifest,
    bundleText: string,
  ): Promise<DatasetUpdateState>;
}

/**
 * The whole local store: dataset generations, the update pipeline and
 * preferences. Only the application composition root constructs it.
 */
export interface LocalCatalogueStore
  extends DatasetStateSource, DatasetGenerationRepository {
  readonly updates: DatasetUpdatePipeline;
  readonly preferences: LocalPreferencesStore;
  /** Open the local database and derive the current state. Idempotent. */
  open(): Promise<DatasetUpdateState>;
  /** Close the local connection. Later calls reopen when needed. */
  close(): void;
}

/** Result of loading one published bundle's bytes as text. */
export type PublishedBundleRead =
  | { readonly status: 'available'; readonly text: string }
  | {
      readonly status: 'absent';
      readonly reason: PublishedDatasetAbsentReason;
    }
  | {
      readonly status: 'unavailable';
      readonly reason: PublishedDatasetUnavailableReason;
    };

/**
 * Vendor-neutral bundle loading. The concrete loader is injected; the update
 * pipeline never touches a network API itself.
 *
 * A concrete loader receives raw bundle bytes and owns the text boundary. It
 * must decode them strictly and losslessly with `decodeBundleBytes` from
 * `@intermed/local-store` (fatal UTF-8, BOM preserved) and report
 * `unavailable` — for example with reason `invalid-response` — when that
 * helper returns null, never a lossy replacement: the pipeline re-encodes the
 * text and compares the manifest's SHA-256 transport checksum against the
 * publisher's exact bytes, so a loader that strips a BOM or substitutes
 * malformed sequences breaks that check.
 */
export interface PublishedBundleLoader {
  loadBundle(
    descriptor: PublishedBundleDescriptor,
  ): Promise<PublishedBundleRead>;
}
