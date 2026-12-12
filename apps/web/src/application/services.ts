import type {
  BootstrapInfo,
  BootstrapInfoProvider,
  DatasetStateSource,
  DatasetUpdateState,
} from '@intermed/domain';
import type { AppConfig } from '../config';
import {
  unavailableMedicationSearch,
  type MedicationSearchService,
} from './medication-search';
import {
  unavailableMedicationDetail,
  type MedicationDetailService,
} from './medication-detail';
import {
  unavailablePreferencesService,
  type PreferencesService,
} from './preferences';

/**
 * Narrow user-controlled dataset update actions exposed to presentation
 * components without leaking `@intermed/local-store` outside `Bootstrap.tsx`.
 */
export interface DatasetUpdateActions {
  readonly enabled: boolean;
  checkForUpdate(): Promise<DatasetUpdateState>;
  downloadAndActivate(): Promise<DatasetUpdateState>;
}

/** Inert actions used in mock mode or when no local dataset store is wired. */
export const disabledDatasetUpdateActions: DatasetUpdateActions = {
  enabled: false,
  checkForUpdate: async () => ({ status: 'never-downloaded' }),
  downloadAndActivate: async () => ({ status: 'never-downloaded' }),
};

export interface AppServices {
  readonly runtimeMode?: AppConfig['mode'];
  readonly localStoreSchemaVersion?: number | null;
  readonly info: BootstrapInfo;
  readonly dataset: DatasetStateSource;
  readonly datasetUpdates?: DatasetUpdateActions;
  readonly medicationSearch: MedicationSearchService;
  readonly medicationDetail: MedicationDetailService;
  readonly preferences: PreferencesService;
}

/**
 * Create application services from the injected bootstrap information provider,
 * the injected local dataset state source, and optional update actions.
 */
export function createServices(
  config: AppConfig,
  provider: BootstrapInfoProvider,
  dataset: DatasetStateSource,
  medicationSearch: MedicationSearchService = unavailableMedicationSearch,
  medicationDetail: MedicationDetailService = unavailableMedicationDetail,
  preferences: PreferencesService = unavailablePreferencesService,
  localStoreSchemaVersion: number | null = null,
  datasetUpdates: DatasetUpdateActions = disabledDatasetUpdateActions,
): AppServices {
  if (config.mode !== 'mock' && config.mode !== 'published')
    throw new Error('Unsupported runtime mode');
  return {
    info: provider.getInfo(),
    runtimeMode: config.mode,
    localStoreSchemaVersion,
    dataset,
    datasetUpdates,
    medicationSearch,
    medicationDetail,
    preferences,
  };
}
