import {
  deriveStableId,
  INTERMED_ID_NAMESPACE,
  type DataSourceId,
  type DrugInteractionProvider,
  type ProviderDescriptor,
  type ProviderResult,
} from '@intermed/domain';

function unavailableSourceId(): DataSourceId {
  const derived = deriveStableId(
    'DataSource',
    INTERMED_ID_NAMESPACE,
    'interaction.provider.unapproved',
  );
  if (!derived.ok) {
    throw new Error('Could not derive unapproved interaction source id');
  }
  return derived.id;
}

/**
 * Phase 1 default interaction provider.
 *
 * Honestly reports `unavailable` with `rightsStatus: 'not-permitted'` until a
 * clinical interaction provider clears both legal rights and clinical review.
 */
export function createUnavailableInteractionProvider(
  options: {
    readonly reason?: string;
    readonly now?: () => string;
  } = {},
): DrugInteractionProvider {
  const sourceId = unavailableSourceId();
  const reason = options.reason ?? 'no-approved-provider';
  const now = options.now ?? (() => new Date().toISOString());

  const descriptor: ProviderDescriptor = {
    providerId: 'unapproved-interaction-provider',
    sourceId,
    sourceVersion: '0.0.0',
    availability: 'offline-licensed',
    capabilities: { evaluableContextLimitations: [] },
    rightsStatus: 'not-permitted',
  };

  return {
    describe: () => descriptor,
    evaluate: async (request): Promise<ProviderResult> => ({
      providerId: descriptor.providerId,
      sourceId: descriptor.sourceId,
      sourceVersion: descriptor.sourceVersion,
      status: 'unavailable',
      pairCoverage: request.pairs.map((pair) => ({
        pair,
        status: 'not-covered',
        reason,
      })),
      records: [],
      evidence: [],
      retrievedAt: now(),
      reason,
    }),
  };
}
