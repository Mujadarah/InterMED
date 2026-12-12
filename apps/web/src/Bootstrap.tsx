import {
  createAppwritePublishedDatasetReader,
  mockBootstrapProvider,
  productionBootstrapProvider,
} from '@intermed/data-access';
import type {
  DatasetStateSource,
  PublishedBundleLoader,
} from '@intermed/domain';
import {
  createLocalDatasetStore,
  decodeBundleBytes,
  LOCAL_DATASET_SCHEMA_GENERATION,
  type LocalDatasetStore,
} from '@intermed/local-store';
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
import {
  unavailableInteractionService,
  type InteractionService,
} from './application/interactions';
import { createServices } from './application/services';
import { App } from './presentation/App';
import {
  formatDocumentTitle,
  useDocumentTitle,
} from './presentation/route-title';
import { parseConfig } from './config';
import type { AppConfig, PublishedDatasetConfig } from './config';
import type { ShellController } from './application/shell';
import { developmentShell } from './application/shell';

const DEFAULT_PUBLISHED_DATABASE_ID = 'published-datasets';
const DEFAULT_VERSIONS_TABLE_ID = 'dataset-versions';
const DEFAULT_BUNDLES_TABLE_ID = 'dataset-bundles';

/**
 * Composition root: the only production module allowed to construct the local
 * dataset store (enforced by scripts/check-boundaries.mjs). The store is opened
 * once per page and never downloads anything by itself.
 */
let browserDataset: LocalDatasetStore | undefined;
const productionDatasets = new Map<string, LocalDatasetStore>();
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

function createPublishedBundleLoader(): PublishedBundleLoader {
  return {
    async loadBundle(descriptor) {
      let response: Response;
      try {
        response = await globalThis.fetch(descriptor.url, {
          method: 'GET',
          cache: 'no-store',
        });
      } catch {
        return { status: 'unavailable', reason: 'transport-error' };
      }
      if (response.status === 404) {
        return { status: 'absent', reason: 'not-found' };
      }
      if (response.status >= 400 && response.status < 500) {
        return { status: 'unavailable', reason: 'denied' };
      }
      if (!response.ok) {
        return { status: 'unavailable', reason: 'transport-error' };
      }
      try {
        const bytes = new Uint8Array(await response.arrayBuffer());
        const text = decodeBundleBytes(bytes);
        if (text === null) {
          return { status: 'unavailable', reason: 'invalid-response' };
        }
        return { status: 'available', text };
      } catch {
        return { status: 'unavailable', reason: 'invalid-response' };
      }
    },
  };
}

function productionDatasetStore(
  published: PublishedDatasetConfig,
): LocalDatasetStore {
  const key = JSON.stringify(published);
  let store = productionDatasets.get(key);
  if (!store) {
    const reader = createAppwritePublishedDatasetReader({
      endpoint: published.endpoint,
      projectId: published.projectId,
      databaseId: published.databaseId ?? DEFAULT_PUBLISHED_DATABASE_ID,
      versionsTableId: published.versionsTableId ?? DEFAULT_VERSIONS_TABLE_ID,
      bundlesTableId: published.bundlesTableId ?? DEFAULT_BUNDLES_TABLE_ID,
      bundleBucketId: published.publishedBucketId,
      fetchLike: (url, options) => globalThis.fetch(url, options),
    });
    store = createLocalDatasetStore({
      reader,
      loader: createPublishedBundleLoader(),
    });
    productionDatasets.set(key, store);
  }
  return store;
}

function browserDatasetStore(config: AppConfig): LocalDatasetStore {
  if (config.mode === 'production' && config.publishedDatasets) {
    return productionDatasetStore(config.publishedDatasets);
  }
  browserDataset ??= createLocalDatasetStore();
  return browserDataset;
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
    service = createMedicationSearchService({
      ...readerDependencies(store),
      datasetState: store,
    });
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

function ConfigurationError() {
  useDocumentTitle(formatDocumentTitle('Configuration unavailable'));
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
  interactions = unavailableInteractionService,
}: {
  env: Record<string, unknown>;
  shell?: ShellController;
  dataset?: DatasetStateSource;
  localStore?: LocalDatasetStore;
  medicationSearch?: MedicationSearchService;
  medicationDetail?: MedicationDetailService;
  interactions?: InteractionService;
}) {
  let config: AppConfig;
  try {
    config = parseConfig(env);
  } catch {
    return <ConfigurationError />;
  }
  const localStore =
    injectedLocalStore ?? (dataset ? undefined : browserDatasetStore(config));
  const datasetSource = dataset ?? localStore!;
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
  const bootstrapProvider =
    config.mode === 'production'
      ? productionBootstrapProvider
      : mockBootstrapProvider;
  return (
    <App
      services={createServices(
        config,
        bootstrapProvider,
        datasetSource,
        searchService,
        detailService,
        preferencesService,
        localStore ? LOCAL_DATASET_SCHEMA_GENERATION : null,
        interactions,
      )}
      shell={shell}
    />
  );
}
