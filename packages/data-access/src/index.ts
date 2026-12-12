import type { BootstrapInfoProvider } from '@intermed/domain';

export const mockBootstrapProvider: BootstrapInfoProvider = {
  getInfo: () => ({
    label: 'Contributor mock mode',
    referenceData: 'unavailable',
  }),
};

export {
  syntheticMedicationFixture,
  syntheticSwapFixture,
} from './synthetic-fixture';
export { createInMemoryMedicationCatalogueSource } from './in-memory-catalogue-source';
export { validateSyntheticSource } from './validate-synthetic-source';
export type {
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
export { createLocalInteractionProvider } from './local-interaction-provider';
export type {
  LocalInteractionGenerationPayload,
  LocalInteractionProvider,
  LocalInteractionProviderOptions,
} from './local-interaction-provider';
export {
  createSyntheticInteractionProvider,
  SYNTHETIC_INTERACTION_PROVIDER_ID,
  SYNTHETIC_INTERACTION_SOURCE_KEY,
  SYNTHETIC_INTERACTION_SOURCE_VERSION,
} from './synthetic-interaction-provider';
export type {
  SyntheticInteractionProvider,
  SyntheticInteractionProviderOptions,
  SyntheticInteractionRule,
} from './synthetic-interaction-provider';
