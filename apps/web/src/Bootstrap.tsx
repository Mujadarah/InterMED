import { Pilot } from './presentation/Pilot';
import { mockBootstrapProvider } from '@intermed/data-access';
import type {
  DatasetStateSource,
  PublishedBundleLoader,
  PublishedDatasetManifest,
  PublishedDatasetReader,
} from '@intermed/domain';
import {
  buildSyntheticCatalogueBundle,
  checkManifest,
  checkBundle,
  decodeBundleBytes,
  SYNTHETIC_DEFAULT_PRODUCTS,
  createLocalDatasetStore,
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
import {
  formatDocumentTitle,
  useDocumentTitle,
} from './presentation/route-title';
import { parseConfig } from './config';
import type { AppConfig, PublishedDatasetConfig } from './config';
import type { ShellController } from './application/shell';
import { developmentShell } from './application/shell';
import {
  createAppwriteCatalogueSource,
  resolveAppwriteCatalogueConfig,
  type AppwriteCatalogueSourceOverrides,
} from './infrastructure/appwrite-catalogue-source';

declare const __INTERMED_SHELL_TEST_APPWRITE__:
  AppwriteCatalogueSourceOverrides | undefined;

/**
 * Composition root: the only production module allowed to construct the local
 * dataset store (enforced by scripts/check-boundaries.mjs). The store is opened
 * once per page and never downloads anything by itself.
 */
let browserDataset: LocalDatasetStore | undefined;
let syntheticPreviewDataset: LocalDatasetStore | undefined;
let shellTestCatalogueDataset: LocalDatasetStore | undefined;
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
      label: 'dataset-controls-preview',
      dataset: SYNTHETIC_DATASET,
    }).catch((error: unknown) => {
      bundlePromise = null;
      throw error;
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
      return { status: 'available', text: bundle.text };
    },
  };

  return { reader, loader };
}

function browserDatasetStore(
  publishedDatasets?: PublishedDatasetConfig,
): LocalDatasetStore {
  // The standard build neither includes the fictional catalogue nor changes
  // its database. Opt-in modes use separate IndexedDB namespaces.
  if (
    import.meta.env.MODE === 'shell-test-catalogue' ||
    import.meta.env.MODE === 'shell-test-anmdmr'
  ) {
    if (!shellTestCatalogueDataset) {
      const appwriteConfig = resolveAppwriteCatalogueConfig(
        publishedDatasets,
        typeof __INTERMED_SHELL_TEST_APPWRITE__ !== 'undefined'
          ? __INTERMED_SHELL_TEST_APPWRITE__
          : undefined,
      );
      const hosted = import.meta.env.MODE === 'shell-test-anmdmr';
      const store = createLocalDatasetStore({
        name: hosted
          ? 'intermed-shell-test-anmdmr'
          : 'intermed-shell-test-catalogue',
        dataset: hosted ? 'anmdmr' : SYNTHETIC_DATASET,
        ...createAppwriteCatalogueSource({
          config: appwriteConfig,
          decodeBundleBytes,
        }),
      });
      shellTestCatalogueDataset = store;
      const updates = datasetUpdateFor(store);
      // Automatically download on first online open and check/activate newer
      // verified versions on subsequent online runs. Offline reopens skip
      // network completely and keep the persisted local generation ready.
      void store.open().then((state) => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          return state;
        }
        if (
          state.status === 'never-downloaded' ||
          state.status === 'ready' ||
          state.status === 'update-failed'
        ) {
          return updates.downloadAndActivate().catch(() => {});
        }
        return state;
      });
    }
    return shellTestCatalogueDataset;
  }
  if (import.meta.env.MODE === 'dataset-preview') {
    syntheticPreviewDataset ??= createLocalDatasetStore({
      name: 'intermed-dataset-preview',
      dataset: SYNTHETIC_DATASET,
      ...createSyntheticFixtureSource(),
    });
    return syntheticPreviewDataset;
  }
  browserDataset ??=
    import.meta.env.MODE === 'clinical-preview'
      ? createLocalDatasetStore({
          name: 'intermed-fictional-preview',
          dataset: SYNTHETIC_DATASET,
        })
      : createLocalDatasetStore();
  return browserDataset;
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
      <p className="development-notice">
        {import.meta.env.MODE === 'shell-test-anmdmr'
          ? 'Shell Test'
          : 'Development'}{' '}
        · Not for clinical use
      </p>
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
    return <ConfigurationError />;
  }
  if (import.meta.env.MODE === 'catalogue-pilot') {
    browserDataset ??= createLocalDatasetStore({
      name: 'intermed-private-pilot',
      dataset: 'intermed-pilot',
    });
    const store = browserDataset;
    return (
      <Pilot
        store={store}
        shell={shell}
        importFile={(file) => importPilot(store, file)}
      />
    );
  }
  const localStore =
    injectedLocalStore ??
    (dataset ? undefined : browserDatasetStore(config.publishedDatasets));
  const datasetSource = dataset ?? localStore!;
  const datasetUpdateService =
    localStore?.updates &&
    (injectedLocalStore === localStore ||
      import.meta.env.MODE === 'dataset-preview' ||
      import.meta.env.MODE === 'shell-test-catalogue' ||
      import.meta.env.MODE === 'shell-test-anmdmr')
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
        import.meta.env.MODE === 'clinical-preview' && localStore
          ? {
              openReader: () => localStore.openReader(),
              load: async () => {
                const bundle = await buildSyntheticCatalogueBundle({
                  label: 'preview',
                  products: [
                    ...SYNTHETIC_DEFAULT_PRODUCTS,
                    {
                      key: 'SP-OTHER',
                      name: 'Other fixture',
                      ingredientKeys: ['AI-PLACEBEXIUM'],
                    },
                  ],
                });
                const state = await localStore.updates.stageAndActivate(
                  bundle.manifest,
                  bundle.text,
                );
                if (state.status !== 'ready')
                  throw new Error('Example data unavailable');
              },
            }
          : undefined,
        datasetUpdateService,
      )}
      shell={shell}
    />
  );
}

async function importPilot(store: LocalDatasetStore, file: File) {
  if (file.size > 2_000_000) throw Error();
  const raw = decodeBundleBytes(new Uint8Array(await file.arrayBuffer()));
  if (!raw) throw Error();
  const { format, manifest, text } = JSON.parse(raw) as {
    format: unknown;
    manifest: PublishedDatasetManifest;
    text: unknown;
  };
  if (
    format !== 'intermed-pilot-1' ||
    typeof text !== 'string' ||
    checkManifest(manifest, 'intermed-pilot')
  )
    throw Error();
  const checked = await checkBundle(manifest, text);
  if (!checked.ok) throw Error();
  const { products, datasetVersions, dataSources } = checked.snapshot;
  const version = datasetVersions[0];
  if (
    !version ||
    datasetVersions.length !== 1 ||
    version.version !== manifest.version ||
    version.importedAt !== manifest.importedAt ||
    !products.length ||
    products.length > 50 ||
    dataSources.some((s) => !s.url.startsWith('https://'))
  )
    throw Error();
  const state = await store.updates.stageAndActivate(manifest, text);
  if (
    state.status !== 'ready' ||
    state.generation.generationId !== manifest.datasetVersionId
  )
    throw Error();
}
