import type {
  BootstrapInfo,
  BootstrapInfoProvider,
  DatasetStateSource,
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
import {
  unavailableInteractionService,
  type InteractionService,
} from './interactions';

export interface AppServices {
  readonly runtimeMode?: AppConfig['mode'];
  readonly localStoreSchemaVersion?: number | null;
  readonly info: BootstrapInfo;
  readonly dataset: DatasetStateSource;
  readonly medicationSearch: MedicationSearchService;
  readonly medicationDetail: MedicationDetailService;
  readonly preferences: PreferencesService;
  readonly interactions?: InteractionService;
}

/**
 * Create application services from the injected bootstrap information provider
 * and the injected local dataset state source.
 * @throws {Error} When the configured mode is not mock or production.
 */
export function createServices(
  config: AppConfig,
  provider: BootstrapInfoProvider,
  dataset: DatasetStateSource,
  medicationSearch: MedicationSearchService = unavailableMedicationSearch,
  medicationDetail: MedicationDetailService = unavailableMedicationDetail,
  preferences: PreferencesService = unavailablePreferencesService,
  localStoreSchemaVersion: number | null = null,
  interactions: InteractionService = unavailableInteractionService,
): AppServices {
  if (config.mode !== 'mock' && config.mode !== 'production')
    throw new Error('Only mock and production modes are supported');
  return {
    info: provider.getInfo(),
    runtimeMode: config.mode,
    localStoreSchemaVersion,
    dataset,
    medicationSearch,
    medicationDetail,
    preferences,
    interactions,
  };
}
