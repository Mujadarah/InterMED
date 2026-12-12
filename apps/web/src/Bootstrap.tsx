import {
  createAppwritePublishedDatasetReader,
  createHttpPublishedBundleLoader,
  mockBootstrapProvider,
  type BundleFetchLike,
  type FetchLike,
} from '@intermed/data-access';
import type {
  BootstrapInfoProvider,
  DatasetStateSource,
} from '@intermed/domain';
import {
  createLocalDatasetStore,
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
  createServices,
  disabledDatasetUpdateActions,
  type DatasetUpdateActions,
} from './application/services';
import { App } from './presentation/App';
import { parseConfig } from './config';
import type { AppConfig } from './config';
import type { ShellController } from './application/shell';
import { developmentShell } from './application/shell';

const publishedBootstrapProvider: BootstrapInfoProvider = {
  getInfo: () => ({
    label: 'Published dataset mode',
    referenceData: 'unavailable',
  }),
};

/**
 * Composition root: the only production module allowed to construct the local
 * dataset store (enforced by scripts/check-boundaries.mjs). The store is opened
 * once per page and never downloads anything by itself.
 */
let browserDataset: LocalDatasetStore | undefined;
let browserDatasetKey: string | undefined;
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

function defaultClientVersion(): string {
  const version = import.meta.env['INTERMED_CLIENT_VERSION'];
  return typeof version === 'string' && version.length > 0 ? version : '0.0.0';
}

function storeKeyFor(config: AppConfig, clientVersion: string): string {
  if (config.mode !== 'published') return `mock:${clientVersion}`;
  const {
    endpoint,
    projectId,
    publishedBucketId,
    databaseId,
    versionsTableId,
    bundlesTableId,
  } = config.publishedDatasets;
  return [
    'published',
    clientVersion,
    endpoint,
    projectId,
    publishedBucketId,
    databaseId,
    versionsTableId,
    bundlesTableId,
  ].join('|');
}

function createStoreForConfig(
  config: AppConfig,
  clientVersion: string,
  fetchImpl?: FetchLike & BundleFetchLike,
): LocalDatasetStore {
  if (config.mode !== 'published')
    return createLocalDatasetStore({ clientVersion });
  const transport =
    fetchImpl ??
    ((
      url: string,
      options?: {
        readonly method?: 'GET';
        readonly headers?: Readonly<Record<string, string>>;
      },
    ) => globalThis.fetch(url, options));
  const {
    endpoint,
    projectId,
    publishedBucketId,
    databaseId,
    versionsTableId,
    bundlesTableId,
  } = config.publishedDatasets;
  const reader = createAppwritePublishedDatasetReader({
    endpoint,
    projectId,
    databaseId,
    versionsTableId,
    bundlesTableId,
    bundleBucketId: publishedBucketId,
    fetchLike: transport,
  });
  const loader = createHttpPublishedBundleLoader({
    projectId,
    fetchLike: transport,
  });
  return createLocalDatasetStore({
    reader,
    loader,
    clientVersion,
  });
}

function browserDatasetStore(
  config: AppConfig,
  clientVersion: string,
  fetchImpl?: FetchLike & BundleFetchLike,
): LocalDatasetStore {
  if (fetchImpl) return createStoreForConfig(config, clientVersion, fetchImpl);
  const key = storeKeyFor(config, clientVersion);
  if (!browserDataset || browserDatasetKey !== key) {
    browserDataset = createStoreForConfig(config, clientVersion);
    browserDatasetKey = key;
  }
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

function updateActionsFor(
  config: AppConfig,
  store: LocalDatasetStore | undefined,
): DatasetUpdateActions {
  if (config.mode !== 'published' || !store)
    return disabledDatasetUpdateActions;
  return {
    enabled: true,
    checkForUpdate: () => store.updates.checkForUpdate(),
    downloadAndActivate: () => store.updates.downloadAndActivate(),
  };
}

/**
 * Validate the public environment and render the shell with mock or published
 * dataset services. Render a configuration alert when validation fails.
 * Use the supplied shell controller, defaulting to inert development actions.
 */
export function Bootstrap({
  env,
  shell = developmentShell,
  dataset,
  localStore: injectedLocalStore,
  medicationSearch,
  medicationDetail,
  datasetUpdates: injectedDatasetUpdates,
  clientVersion,
  fetchLike,
}: {
  env: Record<string, unknown>;
  shell?: ShellController;
  dataset?: DatasetStateSource;
  localStore?: LocalDatasetStore;
  medicationSearch?: MedicationSearchService;
  medicationDetail?: MedicationDetailService;
  datasetUpdates?: DatasetUpdateActions;
  clientVersion?: string;
  fetchLike?: FetchLike & BundleFetchLike;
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
  const resolvedClientVersion = clientVersion ?? defaultClientVersion();
  const localStore =
    injectedLocalStore ??
    (dataset
      ? undefined
      : browserDatasetStore(config, resolvedClientVersion, fetchLike));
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
  const datasetUpdates =
    injectedDatasetUpdates ?? updateActionsFor(config, localStore);
  const bootstrapProvider =
    config.mode === 'published'
      ? publishedBootstrapProvider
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
        datasetUpdates,
      )}
      shell={shell}
    />
  );
}
