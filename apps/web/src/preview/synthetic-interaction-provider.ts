import {
  canonicalPair,
  deriveStableId,
  type ActiveIngredientId,
  type CanonicalIngredientPair,
  type DataSourceId,
  type DatasetVersionId,
  type DrugInteraction,
  type DrugInteractionProvider,
  type InteractionEvidence,
  type ProviderDescriptor,
  type ProviderPairCoverage,
  type ProviderRequest,
  type ProviderResult,
} from '@intermed/domain';

export const SYNTHETIC_INTERACTION_PROVIDER_ID = 'synthetic-ddi-local';
export const SYNTHETIC_INTERACTION_SOURCE_KEY = 'source.synthetic.ddi';
export const SYNTHETIC_INTERACTION_SOURCE_VERSION =
  'Synthetic DDI Fixture v1.0';

function mustSourceId(sourceKey: string): DataSourceId {
  const derived = deriveStableId('DataSource', 'intermed', sourceKey);
  if (!derived.ok)
    throw new Error(`Invalid synthetic interaction source key: ${sourceKey}`);
  return derived.id;
}

function mustIngredientId(
  sourceKey: string,
  recordKey: string,
): ActiveIngredientId {
  const derived = deriveStableId('ActiveIngredient', sourceKey, recordKey);
  if (!derived.ok)
    throw new Error(`Invalid synthetic ingredient key: ${recordKey}`);
  return derived.id;
}

const DEFAULT_SYNTHETIC_CATALOGUE_SOURCE = 'source.synthetic';
const DEFAULT_FICTIVOLINUM_ID = mustIngredientId(
  DEFAULT_SYNTHETIC_CATALOGUE_SOURCE,
  'AI-FICTIVOLINUM',
);
const DEFAULT_PLACEBEXIUM_ID = mustIngredientId(
  DEFAULT_SYNTHETIC_CATALOGUE_SOURCE,
  'AI-PLACEBEXIUM',
);
export interface SyntheticInteractionRule {
  readonly id: string;
  readonly pair: CanonicalIngredientPair;
  readonly severity: string;
  readonly clinicalEffect: string;
  readonly mechanism?: string;
  readonly management?: string;
  readonly monitoring?: string;
  readonly alternatives?: string;
  readonly evidenceLevel?: string;
  readonly lastUpdated: string;
  readonly evidenceTitle: string;
  readonly evidenceOrganization?: string;
}

export interface SyntheticInteractionProvider extends DrugInteractionProvider {
  readonly synthetic: true;
}

const DEFAULT_RULES: readonly SyntheticInteractionRule[] = [
  {
    id: 'syn-ddi-fictivolinum-placebexium',
    pair: canonicalPair(DEFAULT_FICTIVOLINUM_ID, DEFAULT_PLACEBEXIUM_ID),
    severity: 'Fixture band A',
    clinicalEffect: 'Fictional record for interface verification only.',
    lastUpdated: '2026-10-08T00:00:00.000Z',
    evidenceTitle: 'Synthetic fixture 001',
  },
];

function pairKey(pair: CanonicalIngredientPair): string {
  return JSON.stringify(canonicalPair(pair[0], pair[1]));
}

function buildRecordFromRule(
  rule: SyntheticInteractionRule,
  sourceId: DataSourceId,
  sourceVersion: string,
  datasetVersionId: DatasetVersionId,
  retrievedAt: string,
): {
  readonly record: DrugInteraction;
  readonly evidence: InteractionEvidence;
} {
  const [ingredientAId, ingredientBId] = canonicalPair(
    rule.pair[0],
    rule.pair[1],
  );
  const evidenceId = `${rule.id}-ev-1`;
  const record: DrugInteraction = {
    id: rule.id,
    ingredientAId,
    ingredientBId,
    severity: rule.severity,
    clinicalEffect: rule.clinicalEffect,
    ...(rule.mechanism ? { mechanism: rule.mechanism } : {}),
    ...(rule.management ? { management: rule.management } : {}),
    ...(rule.monitoring ? { monitoring: rule.monitoring } : {}),
    ...(rule.alternatives ? { alternatives: rule.alternatives } : {}),
    ...(rule.evidenceLevel ? { evidenceLevel: rule.evidenceLevel } : {}),
    contextLimitations: [],
    evidenceIds: [evidenceId],
    sourceId,
    sourceInteractionId: rule.id,
    sourceVersion,
    datasetVersionId,
    lastUpdated: rule.lastUpdated,
    recordStatus: 'current',
    updateHistory: [],
  };
  const evidence: InteractionEvidence = {
    id: evidenceId,
    interactionId: rule.id,
    sourceId,
    title: rule.evidenceTitle,
    ...(rule.evidenceOrganization
      ? { organization: rule.evidenceOrganization }
      : {}),
    ...(rule.evidenceLevel ? { evidenceLevel: rule.evidenceLevel } : {}),
    sourceVersion,
    retrievedAt,
    reviewStatus: 'unreviewed',
  };
  return { record, evidence };
}

/**
 * Development-only synthetic `DrugInteractionProvider` for contributor mock
 * mode and automated end-to-end validation. Always tagged `synthetic: true`
 * and never eligible for clinical release claims.
 */
export function createSyntheticInteractionProvider(): SyntheticInteractionProvider {
  const sourceId = mustSourceId(SYNTHETIC_INTERACTION_SOURCE_KEY);
  const sourceVersion = SYNTHETIC_INTERACTION_SOURCE_VERSION;
  const rules = DEFAULT_RULES;
  const covered = new Set([
    DEFAULT_FICTIVOLINUM_ID,
    DEFAULT_PLACEBEXIUM_ID,
    mustIngredientId(DEFAULT_SYNTHETIC_CATALOGUE_SOURCE, 'AI-SYNTHETINUM'),
  ]);
  const rulesByPair = new Map<string, SyntheticInteractionRule[]>();
  for (const rule of rules) {
    const key = pairKey(rule.pair);
    const existing = rulesByPair.get(key);
    if (existing) existing.push(rule);
    else rulesByPair.set(key, [rule]);
  }

  const descriptor: ProviderDescriptor = {
    providerId: SYNTHETIC_INTERACTION_PROVIDER_ID,
    sourceId,
    sourceVersion,
    availability: 'offline-licensed',
    rightsStatus: 'permitted',
    capabilities: {
      evaluableContextLimitations: [],
    },
  };
  return {
    synthetic: true,
    describe: () => descriptor,
    evaluate: async (request: ProviderRequest): Promise<ProviderResult> => {
      const retrievedAt = new Date().toISOString();
      const records: DrugInteraction[] = [];
      const evidence: InteractionEvidence[] = [];
      const pairCoverage: ProviderPairCoverage[] = [];

      for (const rawPair of request.pairs) {
        const pair = canonicalPair(rawPair[0], rawPair[1]);
        if (!covered.has(pair[0]) || !covered.has(pair[1])) {
          pairCoverage.push({
            pair,
            status: 'not-covered',
            retrievedAt,
            reason: 'ingredient-not-covered',
          });
          continue;
        }
        const matched = rulesByPair.get(pairKey(pair)) ?? [];
        if (matched.length > 0) {
          for (const rule of matched) {
            const built = buildRecordFromRule(
              rule,
              descriptor.sourceId,
              descriptor.sourceVersion,
              request.datasetVersionId,
              retrievedAt,
            );
            records.push(built.record);
            evidence.push(built.evidence);
          }
          pairCoverage.push({
            pair,
            status: 'reported',
            retrievedAt,
          });
        } else {
          pairCoverage.push({
            pair,
            status: 'covered-no-record',
            retrievedAt,
          });
        }
      }

      return {
        providerId: descriptor.providerId,
        sourceId: descriptor.sourceId,
        sourceVersion: descriptor.sourceVersion,
        status: 'available',
        retrievedAt,
        pairCoverage,
        records,
        evidence,
      };
    },
  };
}
