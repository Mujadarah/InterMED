import type { BootstrapInfoProvider } from '@intermed/domain';

export const mockBootstrapProvider: BootstrapInfoProvider = {
  getInfo: () => ({
    label: 'Contributor mock mode',
    referenceData: 'unavailable',
  }),
};

export const productionBootstrapProvider: BootstrapInfoProvider = {
  getInfo: () => ({
    label: 'Production published-catalogue mode',
    referenceData: 'published-catalogue',
  }),
};

export {
  syntheticMedicationFixture,
  syntheticSwapFixture,
} from './synthetic-fixture';
export { createInMemoryMedicationCatalogueSource } from './in-memory-catalogue-source';
export {
  validateCatalogueSource,
  validateSyntheticSource,
} from './validate-synthetic-source';
export type {
  CatalogueSourceDocument,
  SourceValidationIssue,
  SyntheticMedicationSource,
  SyntheticValidationResult,
} from './validate-synthetic-source';
export {
  mockPublishedDatasetReader,
  syntheticPublishedBundleDescriptor,
  syntheticPublishedDatasetManifest,
} from './published-dataset-mock';
export { createAppwritePublishedDatasetReader } from './appwrite-published-dataset-reader';
export type {
  AppwritePublishedDatasetReaderOptions,
  FetchLike,
  FetchLikeOptions,
  FetchLikeResponse,
} from './appwrite-published-dataset-reader';
export { createUnavailableInteractionProvider } from './interactions/unavailable-provider';
export { createOfflineSnapshotInteractionProvider } from './interactions/offline-snapshot-provider';
export type {
  OfflineInteractionSnapshot,
  OfflineSnapshotProviderOptions,
  ReviewedIngredientCrosswalk,
} from './interactions/offline-snapshot-provider';
export { createOnlineProxyInteractionProvider } from './interactions/online-proxy-provider';
export type {
  OnlineProxyProviderOptions,
  ProxyFetchLike,
  ProxyFetchOptions,
  ProxyFetchResponse,
} from './interactions/online-proxy-provider';
