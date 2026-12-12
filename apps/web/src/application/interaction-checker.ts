import {
  evaluateInteractions,
  mergeProviderResults,
  uniquePairs,
  type ActiveIngredient,
  type ActiveIngredientId,
  type DatasetVersionId,
  type DrugInteractionProvider,
  type GenerationReader,
  type InteractionDisagreement,
  type InteractionEvaluation,
  type LocalDatasetGeneration,
  type MedicationProductId,
  type ProviderAvailability,
  type ProviderResult,
  type ProviderRightsStatus,
} from '@intermed/domain';

/**
 * Default pair limit covering up to 40 unique active ingredients
 * (40 * 39 / 2 = 780 unordered pairs). Exceeding this limit returns an
 * explicit `pair-limit-exceeded` incomplete outcome rather than truncating.
 */
export const DEFAULT_MAX_INTERACTION_PAIRS = 780;

/** Allowlisted operational metadata for diagnostics and status banners. */
export interface InteractionProviderStatus {
  readonly status: 'available' | 'unavailable';
  readonly providerId: string | null;
  readonly sourceId: string | null;
  readonly sourceVersion: string | null;
  readonly availability: ProviderAvailability | null;
  readonly rightsStatus: ProviderRightsStatus | 'unapproved';
  readonly synthetic: boolean;
  readonly clinicalReleaseApproved: boolean;
  readonly reason?: string;
}

export interface InteractionCheckRequest {
  readonly productIds: readonly MedicationProductId[];
  readonly ingredientIds?: readonly ActiveIngredientId[];
  readonly online: boolean;
  readonly maxPairs?: number;
}

export type InteractionCheckOutcome =
  | {
      readonly status: 'ready';
      readonly generationId: string;
      readonly generation: LocalDatasetGeneration;
      readonly provider: InteractionProviderStatus;
      readonly evaluation: InteractionEvaluation;
      readonly productNames: Readonly<Record<string, string>>;
      readonly ingredientNames: Readonly<Record<string, string>>;
      readonly disagreements: readonly InteractionDisagreement[];
    }
  | {
      readonly status: 'no-dataset';
      readonly provider: InteractionProviderStatus;
    }
  | {
      readonly status: 'error';
      readonly provider: InteractionProviderStatus;
    };

export interface InteractionCheckerService {
  /** Allowlisted metadata for status and diagnostics; contains no user input. */
  getProviderStatus(): InteractionProviderStatus;
  /** List active ingredients from the active pinned local generation. */
  listSelectableIngredients(): Promise<readonly ActiveIngredient[]>;
  /** Evaluate selected products and direct ingredients against the pinned generation. */
  evaluate(request: InteractionCheckRequest): Promise<InteractionCheckOutcome>;
}

export interface InteractionCheckerDependencies {
  readonly activeGenerationId: () => string | null;
  readonly openReader: () => Promise<GenerationReader | null>;
  readonly provider: DrugInteractionProvider & { readonly synthetic?: boolean };
  readonly secondaryProviders?: readonly DrugInteractionProvider[];
  readonly now?: () => string;
}

function describeProviderStatus(
  provider: DrugInteractionProvider & { readonly synthetic?: boolean },
): InteractionProviderStatus {
  try {
    const descriptor = provider.describe();
    const synthetic = Boolean(provider.synthetic);
    const clinicalReleaseApproved =
      !synthetic && descriptor.rightsStatus === 'permitted';
    return {
      status:
        descriptor.rightsStatus === 'permitted' ? 'available' : 'unavailable',
      providerId: descriptor.providerId,
      sourceId: descriptor.sourceId,
      sourceVersion: descriptor.sourceVersion,
      availability: descriptor.availability,
      rightsStatus: descriptor.rightsStatus,
      synthetic,
      clinicalReleaseApproved,
      ...(descriptor.rightsStatus !== 'permitted'
        ? { reason: 'rights-not-permitted' }
        : {}),
    };
  } catch {
    return {
      status: 'unavailable',
      providerId: null,
      sourceId: null,
      sourceVersion: null,
      availability: null,
      rightsStatus: 'unknown',
      synthetic: Boolean(provider.synthetic),
      clinicalReleaseApproved: false,
      reason: 'provider-description-error',
    };
  }
}

export function createInteractionCheckerService(
  dependencies: InteractionCheckerDependencies,
): InteractionCheckerService {
  const providerStatus = describeProviderStatus(dependencies.provider);

  return {
    getProviderStatus: () => providerStatus,

    listSelectableIngredients: async () => {
      if (!dependencies.activeGenerationId()) return [];
      const reader = await dependencies.openReader();
      if (!reader) return [];
      try {
        const ingredients = (await reader.ingredients?.()) ?? [];
        return [...ingredients].sort((left, right) =>
          left.preferredName.localeCompare(right.preferredName),
        );
      } finally {
        reader.release();
      }
    },

    evaluate: async (request): Promise<InteractionCheckOutcome> => {
      const generationId = dependencies.activeGenerationId();
      if (!generationId)
        return { status: 'no-dataset', provider: providerStatus };

      const reader = await dependencies.openReader();
      if (!reader) return { status: 'no-dataset', provider: providerStatus };

      try {
        const snapshot = await reader.catalogueSnapshot?.();
        if (!snapshot) return { status: 'error', provider: providerStatus };

        const datasetVersionId = reader.generationId as DatasetVersionId;
        const maxPairs = request.maxPairs ?? DEFAULT_MAX_INTERACTION_PAIRS;
        const evaluation = await evaluateInteractions(
          {
            snapshot,
            productIds: request.productIds,
            ...(request.ingredientIds
              ? { ingredientIds: request.ingredientIds }
              : {}),
            datasetVersionId,
          },
          dependencies.provider,
          {
            online: request.online,
            maxPairs,
            ...(dependencies.now ? { now: dependencies.now } : {}),
          },
        );

        let disagreements: readonly InteractionDisagreement[] =
          evaluation.disagreements ?? [];

        if (
          dependencies.secondaryProviders &&
          dependencies.secondaryProviders.length > 0 &&
          evaluation.status !== 'unavailable' &&
          !evaluation.pairLimit
        ) {
          const pairOutcome = uniquePairs(evaluation.evaluatedIngredientIds, {
            maxPairs,
          });
          if (pairOutcome.status === 'ready' && pairOutcome.pairs.length > 0) {
            const providerRequest = {
              ingredientIds: evaluation.evaluatedIngredientIds,
              pairs: pairOutcome.pairs,
              context: { requiredContextLimitations: [] as const },
              datasetVersionId,
              online: request.online,
            };
            const allProviders: readonly DrugInteractionProvider[] = [
              dependencies.provider,
              ...dependencies.secondaryProviders,
            ];
            const settled = await Promise.allSettled(
              allProviders.map((provider) =>
                provider.evaluate(providerRequest),
              ),
            );
            const results: ProviderResult[] = settled
              .filter(
                (entry): entry is PromiseFulfilledResult<ProviderResult> =>
                  entry.status === 'fulfilled',
              )
              .map((entry) => entry.value);
            if (results.length >= 2) {
              const [first, second, ...rest] = results;
              if (first && second) {
                const merged = mergeProviderResults([first, second, ...rest]);
                disagreements = merged.disagreements;
              }
            }
          }
        }

        const productNames: Record<string, string> = {};
        for (const product of snapshot.products) {
          const strength =
            product.strengthText.status === 'present' &&
            product.strengthText.value.trim()
              ? ` ${product.strengthText.value.trim()}`
              : '';
          productNames[product.id] = `${product.commercialName}${strength}`;
        }
        const ingredientNames: Record<string, string> = {};
        for (const ingredient of snapshot.activeIngredients)
          ingredientNames[ingredient.id] = ingredient.preferredName;

        return {
          status: 'ready',
          generationId: reader.generationId,
          generation: reader.generation,
          provider: providerStatus,
          evaluation,
          productNames,
          ingredientNames,
          disagreements,
        };
      } catch {
        return { status: 'error', provider: providerStatus };
      } finally {
        reader.release();
      }
    },
  };
}

export const unavailableInteractionProviderStatus: InteractionProviderStatus = {
  status: 'unavailable',
  providerId: null,
  sourceId: null,
  sourceVersion: null,
  availability: null,
  rightsStatus: 'unapproved',
  synthetic: false,
  clinicalReleaseApproved: false,
  reason: 'no-approved-provider',
};

/** Used when no local store or interaction provider is configured. */
export const unavailableInteractionChecker: InteractionCheckerService = {
  getProviderStatus: () => unavailableInteractionProviderStatus,
  listSelectableIngredients: async () => [],
  evaluate: async () => ({
    status: 'no-dataset',
    provider: unavailableInteractionProviderStatus,
  }),
};
