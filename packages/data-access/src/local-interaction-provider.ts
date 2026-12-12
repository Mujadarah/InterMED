import {
  canonicalPair,
  type CanonicalIngredientPair,
  type DataSourceId,
  type DrugInteraction,
  type DrugInteractionProvider,
  type IngredientCrosswalkEntry,
  type InteractionEvidence,
  type ProviderAvailability,
  type ProviderDescriptor,
  type ProviderPairCoverage,
  type ProviderRequest,
  type ProviderResult,
  type ProviderRightsStatus,
} from '@intermed/domain';

export interface LocalInteractionGenerationPayload {
  readonly records: readonly DrugInteraction[];
  readonly evidence: readonly InteractionEvidence[];
  readonly crosswalks: readonly IngredientCrosswalkEntry[];
  readonly retrievedAt?: string;
}

export interface LocalInteractionProviderOptions {
  readonly providerId: string;
  readonly sourceId: DataSourceId;
  readonly sourceVersion: string;
  readonly availability: ProviderAvailability;
  readonly rightsStatus: ProviderRightsStatus;
  readonly synthetic?: boolean;
  readonly evaluableContextLimitations?: readonly string[];
  readonly now?: () => string;
  readonly readGeneration: (
    generationId: string,
  ) => Promise<LocalInteractionGenerationPayload | null>;
}

export interface LocalInteractionProvider extends DrugInteractionProvider {
  readonly synthetic: boolean;
}

function pairLookupKey(pair: CanonicalIngredientPair): string {
  return JSON.stringify(pair);
}

/**
 * Vendor-neutral `DrugInteractionProvider` adapter that reads generation-scoped
 * interaction records, linked evidence and reviewed ingredient crosswalks from
 * a pinned local store reader without importing `@intermed/local-store`.
 */
export function createLocalInteractionProvider(
  options: LocalInteractionProviderOptions,
): LocalInteractionProvider {
  const now = options.now ?? (() => new Date().toISOString());
  const descriptor: ProviderDescriptor = {
    providerId: options.providerId,
    sourceId: options.sourceId,
    sourceVersion: options.sourceVersion,
    availability: options.availability,
    rightsStatus: options.rightsStatus,
    capabilities: {
      evaluableContextLimitations: [
        ...(options.evaluableContextLimitations ?? []),
      ],
    },
  };

  function unavailableResult(
    pairs: readonly CanonicalIngredientPair[],
    reason: string,
    retrievedAt: string,
  ): ProviderResult {
    return {
      providerId: descriptor.providerId,
      sourceId: descriptor.sourceId,
      sourceVersion: descriptor.sourceVersion,
      status: 'unavailable',
      reason,
      retrievedAt,
      pairCoverage: pairs.map((pair) => ({
        pair: canonicalPair(pair[0], pair[1]),
        status: 'not-covered',
        retrievedAt,
        reason,
      })),
      records: [],
      evidence: [],
    };
  }

  return {
    synthetic: options.synthetic ?? false,
    describe: () => descriptor,
    evaluate: async (request: ProviderRequest): Promise<ProviderResult> => {
      const retrievedAt = now();
      if (descriptor.rightsStatus !== 'permitted')
        return unavailableResult(
          request.pairs,
          'rights-not-permitted',
          retrievedAt,
        );
      if (descriptor.availability === 'online-only' && !request.online)
        return unavailableResult(request.pairs, 'online-required', retrievedAt);
      if (request.signal?.aborted)
        return unavailableResult(
          request.pairs,
          'provider-aborted',
          retrievedAt,
        );

      const payload = await options.readGeneration(request.datasetVersionId);
      if (!payload)
        return unavailableResult(
          request.pairs,
          'local-dataset-missing',
          retrievedAt,
        );

      const effectiveRetrievedAt = payload.retrievedAt ?? retrievedAt;
      const requestedKeys = new Set(
        request.pairs.map((pair) =>
          pairLookupKey(canonicalPair(pair[0], pair[1])),
        ),
      );

      const reviewedIngredients = new Set(
        payload.crosswalks
          .filter(
            (entry) =>
              entry.sourceId === descriptor.sourceId &&
              entry.reviewStatus === 'reviewed',
          )
          .map((entry) => entry.canonicalIngredientId),
      );

      const matchingRecords = payload.records.filter((record) => {
        if (record.sourceId !== descriptor.sourceId) return false;
        if (record.datasetVersionId !== request.datasetVersionId) return false;
        const key = pairLookupKey(
          canonicalPair(record.ingredientAId, record.ingredientBId),
        );
        return requestedKeys.has(key);
      });

      const currentRecordPairKeys = new Set(
        matchingRecords
          .filter((record) => record.recordStatus === 'current')
          .map((record) =>
            pairLookupKey(
              canonicalPair(record.ingredientAId, record.ingredientBId),
            ),
          ),
      );

      const evidenceIds = new Set(
        matchingRecords.flatMap((record) => record.evidenceIds),
      );
      const matchingRecordIds = new Set(
        matchingRecords.map((record) => record.id),
      );
      const matchingEvidence = payload.evidence.filter(
        (item) =>
          item.sourceId === descriptor.sourceId &&
          matchingRecordIds.has(item.interactionId) &&
          evidenceIds.has(item.id),
      );

      const pairCoverage: ProviderPairCoverage[] = request.pairs.map((pair) => {
        const canonical = canonicalPair(pair[0], pair[1]);
        const key = pairLookupKey(canonical);
        if (currentRecordPairKeys.has(key))
          return {
            pair: canonical,
            status: 'reported',
            retrievedAt: effectiveRetrievedAt,
          };
        if (
          reviewedIngredients.has(canonical[0]) &&
          reviewedIngredients.has(canonical[1])
        )
          return {
            pair: canonical,
            status: 'covered-no-record',
            retrievedAt: effectiveRetrievedAt,
          };
        return {
          pair: canonical,
          status: 'not-covered',
          retrievedAt: effectiveRetrievedAt,
          reason:
            payload.crosswalks.length === 0
              ? 'no-local-interaction-data'
              : 'ingredient-not-in-reviewed-crosswalk',
        };
      });

      return {
        providerId: descriptor.providerId,
        sourceId: descriptor.sourceId,
        sourceVersion: descriptor.sourceVersion,
        status: 'available',
        retrievedAt: effectiveRetrievedAt,
        pairCoverage,
        records: matchingRecords,
        evidence: matchingEvidence,
      };
    },
  };
}
