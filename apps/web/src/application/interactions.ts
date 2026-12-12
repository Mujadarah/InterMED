import {
  evaluateInteractions,
  type ActiveIngredientId,
  type DataSourceId,
  type DatasetVersionId,
  type DrugInteractionProvider,
  type InteractionContext,
  type InteractionEvaluation,
  type MedicationCatalogueSnapshot,
  type MedicationProductId,
  type ProviderDescriptor,
} from '@intermed/domain';

export interface InteractionCheckInput {
  readonly snapshot: MedicationCatalogueSnapshot;
  readonly datasetVersionId: DatasetVersionId;
  readonly productIds: readonly MedicationProductId[];
  readonly ingredientIds?: readonly ActiveIngredientId[];
  readonly online: boolean;
  readonly context?: InteractionContext;
}

/**
 * Application-layer boundary for drug-interaction checking.
 * Phase 1 defaults to `unavailableInteractionService`, which exposes an honest
 * `unavailable` status without blocking catalogue browsing or pulling the
 * Phase 2 evaluation engine into the initial shell bundle. Phase 2 injects
 * either an `offline-licensed` snapshot provider or an `online-only` proxy
 * provider through `createInteractionService`.
 */
export interface InteractionService {
  describeProvider(): ProviderDescriptor;
  evaluate(input: InteractionCheckInput): Promise<InteractionEvaluation>;
}

const UNAVAILABLE_DESCRIPTOR: ProviderDescriptor = {
  providerId: 'intermed-interactions-unavailable',
  sourceId: 'ds_interactions_unconfigured' as DataSourceId,
  sourceVersion: 'none',
  availability: 'online-only',
  capabilities: { evaluableContextLimitations: [] },
  rightsStatus: 'not-permitted',
};

export function createInteractionService(
  provider: DrugInteractionProvider,
): InteractionService {
  return {
    describeProvider: () => provider.describe(),
    evaluate: (input) =>
      evaluateInteractions(
        {
          snapshot: input.snapshot,
          datasetVersionId: input.datasetVersionId,
          productIds: input.productIds,
          ...(input.ingredientIds !== undefined
            ? { ingredientIds: input.ingredientIds }
            : {}),
        },
        provider,
        {
          online: input.online,
          ...(input.context !== undefined ? { context: input.context } : {}),
        },
      ),
  };
}

export const unavailableInteractionService: InteractionService = {
  describeProvider: () => UNAVAILABLE_DESCRIPTOR,
  evaluate: async (input) => ({
    datasetVersionId: input.datasetVersionId,
    selectedProductToIngredientMappings: [],
    directIngredientIds: input.ingredientIds ?? [],
    evaluatedIngredientIds: [],
    unresolvedInputs: [],
    duplicateExposure: [],
    evaluatedPairCoverage: [],
    sourceVersions: [
      {
        providerId: UNAVAILABLE_DESCRIPTOR.providerId,
        sourceId: UNAVAILABLE_DESCRIPTOR.sourceId,
        sourceVersion: UNAVAILABLE_DESCRIPTOR.sourceVersion,
      },
    ],
    generatedAt: new Date().toISOString(),
    status: 'unavailable',
    interactionIds: [],
    interactions: [],
    inactiveRecords: [],
    evidence: [],
    coverageComplete: false,
    incompleteReasons: [],
    unavailableReason: 'no-approved-provider',
  }),
};
