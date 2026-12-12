import type {
  GenerationReader,
  BootstrapInfo,
  BootstrapInfoProvider,
  DatasetStateSource,
} from '@intermed/domain';
import type { AppConfig } from '../config';
import {
  unavailableDatasetUpdateService,
  type DatasetUpdateService,
} from './dataset-update';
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

export interface PreviewStore {
  openReader(): Promise<GenerationReader | null>;
  load(): Promise<void>;
}
export interface AppServices {
  readonly preview?: PreviewStore | undefined;
  readonly runtimeMode?: AppConfig['mode'];
  readonly localStoreSchemaVersion?: number | null;
  readonly info: BootstrapInfo;
  readonly dataset: DatasetStateSource;
  readonly datasetUpdate?: DatasetUpdateService;
  readonly medicationSearch: MedicationSearchService;
  readonly medicationDetail: MedicationDetailService;
  readonly preferences: PreferencesService;
}

/**
 * Create application services from the injected bootstrap information provider
 * and the injected local dataset state source.
 * @throws {Error} When the configured mode is not mock.
 */
export function createServices(
  config: AppConfig,
  provider: BootstrapInfoProvider,
  dataset: DatasetStateSource,
  medicationSearch: MedicationSearchService = unavailableMedicationSearch,
  medicationDetail: MedicationDetailService = unavailableMedicationDetail,
  preferences: PreferencesService = unavailablePreferencesService,
  localStoreSchemaVersion: number | null = null,
  preview?: PreviewStore,
  datasetUpdate: DatasetUpdateService = unavailableDatasetUpdateService,
): AppServices {
  if (config.mode !== 'mock') throw new Error('Only mock mode is supported');
  return {
    preview,
    info: provider.getInfo(),
    runtimeMode: config.mode,
    localStoreSchemaVersion,
    dataset,
    datasetUpdate,
    medicationSearch,
    medicationDetail,
    preferences,
  };
}
