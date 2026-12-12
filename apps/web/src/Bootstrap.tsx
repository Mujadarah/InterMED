import { mockBootstrapProvider } from '@intermed/data-access';
import type { DatasetStateSource } from '@intermed/domain';
import {
  buildSyntheticCatalogueBundle,
  SYNTHETIC_DATASET,
  SYNTHETIC_DEFAULT_PRODUCTS,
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
import { createServices } from './application/services';
import { App } from './presentation/App';
import {
  formatDocumentTitle,
  useDocumentTitle,
} from './presentation/route-title';
import { parseConfig } from './config';
import type { AppConfig } from './config';
import type { ShellController } from './application/shell';
import { developmentShell } from './application/shell';

/**
 * Composition root: the only production module allowed to construct the local
 * dataset store (enforced by scripts/check-boundaries.mjs). The store is opened
 * once per page and never downloads anything by itself.
 */
let browserDataset: LocalDatasetStore | undefined;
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

function browserDatasetStore(): LocalDatasetStore {
  browserDataset ??=
    import.meta.env.MODE === 'clinical-preview'
      ? createLocalDatasetStore({
          name: 'intermed-fictional-preview',
          dataset: SYNTHETIC_DATASET,
        })
      : createLocalDatasetStore();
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
  const localStore =
    injectedLocalStore ?? (dataset ? undefined : browserDatasetStore());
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
      )}
      shell={shell}
    />
  );
}
