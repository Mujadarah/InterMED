import {
  createAppwritePublishedDatasetReader,
  createHttpsPublishedBundleLoader,
  mockBootstrapProvider,
} from '@intermed/data-access';
import type {
  DatasetStateSource,
  PublishedBundleLoader,
  PublishedDatasetReader,
} from '@intermed/domain';
import {
  buildSyntheticCatalogueBundle,
  createLocalDatasetStore,
  decodeBundleBytes,
  LOCAL_DATASET_SCHEMA_GENERATION,
  SYNTHETIC_DATASET,
  type LocalDatasetStore,
  type SyntheticBundle,
} from '@intermed/local-store';
import {
  createDatasetUpdateService,
  type DatasetUpdateService,
  unavailableDatasetUpdateService,
} from './application/dataset-update';
import {
  createMedicationSearchService,
  type MedicationSearchService,
  unavailableMedicationSearch,
} from './application/medication-search';
import {
  createMedicationDetailService,
  type MedicationDetailService,
  unavailableMedicationDetail,
} from './application/medication-detail';
import {
  createPreferencesService,
  type PreferencesService,
  unavailablePreferencesService,
} from './application/preferences';
import { createServices } from './application/services';
import { App } from './presentation/App';
import { parseConfig } from './config';
import type { AppConfig } from './config';
import type { ShellController } from './application/shell';
import { developmentShell } from './application/shell';

const APPWRITE_DATABASE_ID = 'intermed-datasets';
const APPWRITE_VERSIONS_TABLE_ID = 'dataset-versions';
const APPWRITE_BUNDLES_TABLE_ID = 'dataset-bundles';

/**
 * Composition root: the only production module allowed to construct the local
 * dataset store (enforced by scripts/check-boundaries.mjs). The store is opened
 * once per page and never downloads anything by itself.
 */
const browserDatasets = new Map<string, LocalDatasetStore>();
const datasetUpdateServices = new WeakMap<
  LocalDatasetStore,
  DatasetUpdateService
>();
const medicationSearchServices = new WeakMap<
  LocalDatasetStore,
  MedicationSearchService
>();
const medicationDetailServices = new WeakMap<
  LocalDatasetStore,
  MedicationDetailService
>();
const preferencesServices = new WeakMap<
  LocalDatasetStore,
  PreferencesService
>();

/**
 * Contributor-mode synthetic reader and loader. Builds fictional development
 * data lazily only after an explicit user click, preserving the non-clinical
 * synthetic banner without making any network requests.
 */
function createSyntheticFixtureSource(): {
  readonly reader: PublishedDatasetReader;
  readonly loader: PublishedBundleLoader;
} {
  let bundlePromise: Promise<SyntheticBundle> | null = null;
  const getBundle = () =>
    (bundlePromise ??= buildSyntheticCatalogueBundle({
      label: 'contributor-mock',
      dataset: SYNTHETIC_DATASET,
    }));

  const reader: PublishedDatasetReader = {
    getManifest: async (dataset) => {
      if (dataset !== SYNTHETIC_DATASET)
        return { status: 'absent', reason: 'not-published' };
      const bundle = await getBundle();
      return { status: 'available', value: bundle.manifest };
    },
    getBundleDescriptor: async (datasetVersionId) => {
      const bundle = await getBundle();
      return bundle.descriptor.datasetVersionId === datasetVersionId
        ? { status: 'available', value: bundle.descriptor }
        : { status: 'absent', reason: 'not-found' };
    },
  };

  const loader: PublishedBundleLoader = {
    loadBundle: async (descriptor) => {
      const bundle = await getBundle();
      if (bundle.descriptor.datasetVersionId !== descriptor.datasetVersionId)
        return { status: 'absent', reason: 'not-found' };
      const text = decodeBundleBytes(new TextEncoder().encode(bundle.text));
      return text === null
        ? { status: 'unavailable', reason: 'invalid-response' }
        : { status: 'available', text };
    },
  };

  return { reader, loader };
}

function storeConfigKey(config: AppConfig): string {
  if (!config.publishedDatasets) return 'contributor-mock';
  const { endpoint, projectId, publishedBucketId } = config.publishedDatasets;
  return `published:${endpoint}|${projectId}|${publishedBucketId}`;
}

function browserDatasetStore(config: AppConfig): LocalDatasetStore {
  const key = storeConfigKey(config);
  let store = browserDatasets.get(key);
  if (!store) {
    if (config.publishedDatasets) {
      const fetchLike = (url: string, options?: RequestInit) =>
        globalThis.fetch(url, options);
      const reader = createAppwritePublishedDatasetReader({
        endpoint: config.publishedDatasets.endpoint,
        projectId: config.publishedDatasets.projectId,
        databaseId: APPWRITE_DATABASE_ID,
        versionsTableId: APPWRITE_VERSIONS_TABLE_ID,
        bundlesTableId: APPWRITE_BUNDLES_TABLE_ID,
        bundleBucketId: config.publishedDatasets.publishedBucketId,
        fetchLike,
      });
      const loader = createHttpsPublishedBundleLoader({
        fetchLike,
        decodeBytes: decodeBundleBytes,
      });
      store = createLocalDatasetStore({ reader, loader });
    } else {
      const { reader, loader } = createSyntheticFixtureSource();
      store = createLocalDatasetStore({
        dataset: SYNTHETIC_DATASET,
        reader,
        loader,
      });
    }
    browserDatasets.set(key, store);
  }
  return store;
}

function datasetUpdateFor(store: LocalDatasetStore): DatasetUpdateService {
  let service = datasetUpdateServices.get(store);
  if (!service) {
    service = createDatasetUpdateService(store.updates);
    datasetUpdateServices.set(store, service);
  }
  return service;
}

/** The shared reader closures both medication services need from a store. */
function readerDependencies(store: LocalDatasetStore) {
  return {
    activeGenerationId: () => {
      const state = store.getState();
      return 'generation' in state
        ? (state.generation?.generationId ?? null)
        : null;
    },
    openReader: () => store.openReader(),
  };
}

function medicationSearchFor(
  store: LocalDatasetStore,
): MedicationSearchService {
  let service = medicationSearchServices.get(store);
  if (!service) {
    service = createMedicationSearchService(readerDependencies(store));
    medicationSearchServices.set(store, service);
  }
  return service;
}

function medicationDetailFor(
  store: LocalDatasetStore,
): MedicationDetailService {
  let service = medicationDetailServices.get(store);
  if (!service) {
    service = createMedicationDetailService(readerDependencies(store));
    medicationDetailServices.set(store, service);
  }
  return service;
}

function preferencesFor(store: LocalDatasetStore): PreferencesService {
  let service = preferencesServices.get(store);
  if (!service) {
    service = createPreferencesService(store.preferences, store);
    preferencesServices.set(store, service);
  }
  return service;
}

/**
 * Validate the public environment and render the shell with mock services.
 * Render a configuration alert when validation fails.
 * Use the supplied shell controller, defaulting to inert development actions.
 */
export function Bootstrap({
  env,
  shell = developmentShell,
  dataset,
  localStore: injectedLocalStore,
  medicationSearch,
  medicationDetail,
}: {
  env: Record<string, unknown>;
  shell?: ShellController;
  dataset?: DatasetStateSource;
  localStore?: LocalDatasetStore;
  medicationSearch?: MedicationSearchService;
  medicationDetail?: MedicationDetailService;
}) {
  let config: AppConfig;
  try {
    config = parseConfig(env);
  } catch {
    return (
      <div className="shell">
        <p className="development-notice">Development · Not for clinical use</p>
        <main>
          <div role="alert">
            <h1>Configuration unavailable</h1>
            <p>
              Use the documented contributor mock configuration and restart the
              app. No cloud services have been enabled.
            </p>
          </div>
        </main>
      </div>
    );
  }
  const localStore =
    injectedLocalStore ?? (dataset ? undefined : browserDatasetStore(config));
  const datasetSource = dataset ?? localStore!;
  const datasetUpdateService = localStore?.updates
    ? datasetUpdateFor(localStore)
    : unavailableDatasetUpdateService;
  const searchService =
    medicationSearch ??
    (localStore
      ? medicationSearchFor(localStore)
      : unavailableMedicationSearch);
  const detailService =
    medicationDetail ??
    (localStore
      ? medicationDetailFor(localStore)
      : unavailableMedicationDetail);
  const preferencesService = localStore
    ? preferencesFor(localStore)
    : unavailablePreferencesService;
  return (
    <App
      services={createServices(
        config,
        mockBootstrapProvider,
        datasetSource,
        searchService,
        detailService,
        preferencesService,
        localStore ? LOCAL_DATASET_SCHEMA_GENERATION : null,
        datasetUpdateService,
      )}
      shell={shell}
    />
  );
}
