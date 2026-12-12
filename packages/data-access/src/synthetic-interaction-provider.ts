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
  type ProviderAvailability,
  type ProviderDescriptor,
  type ProviderPairCoverage,
  type ProviderRequest,
  type ProviderResult,
  type ProviderRightsStatus,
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
const DEFAULT_WARFARIN_ID = mustIngredientId(
  DEFAULT_SYNTHETIC_CATALOGUE_SOURCE,
  'AI-WARFARIN',
);
const DEFAULT_AMOXICILLIN_ID = mustIngredientId(
  DEFAULT_SYNTHETIC_CATALOGUE_SOURCE,
  'AI-AMOXICILLIN',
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

export interface SyntheticInteractionProviderOptions {
  readonly providerId?: string;
  readonly sourceId?: DataSourceId;
  readonly sourceVersion?: string;
  readonly availability?: ProviderAvailability;
  readonly rightsStatus?: ProviderRightsStatus;
  readonly evaluableContextLimitations?: readonly string[];
  readonly rules?: readonly SyntheticInteractionRule[];
  readonly uncoveredIngredientIds?: readonly ActiveIngredientId[];
  readonly now?: () => string;
}

export interface SyntheticInteractionProvider extends DrugInteractionProvider {
  readonly synthetic: true;
}

const DEFAULT_RULES: readonly SyntheticInteractionRule[] = [
  {
    id: 'syn-ddi-fictivolinum-placebexium',
    pair: canonicalPair(DEFAULT_FICTIVOLINUM_ID, DEFAULT_PLACEBEXIUM_ID),
    severity: 'Major',
    clinicalEffect:
      'Synthetic fixture: increased systemic exposure and bleeding-like surrogate risk.',
    mechanism:
      'Synthetic fixture: competitive hepatic clearance inhibition in fictional test data.',
    management:
      'Synthetic fixture: monitor laboratory markers closely and adjust regimen if needed.',
    monitoring: 'Synthetic fixture: repeat surrogate panel at 48–72 hours.',
    evidenceLevel: 'Synthetic fixture (nonclinical)',
    lastUpdated: '2026-10-08T00:00:00.000Z',
    evidenceTitle:
      'Synthetic DDI Fixture Record 001 (Development only — not for clinical use)',
    evidenceOrganization: 'InterMED Synthetic Test Fixture',
  },
  {
    id: 'syn-ddi-warfarin-amoxicillin',
    pair: canonicalPair(DEFAULT_WARFARIN_ID, DEFAULT_AMOXICILLIN_ID),
    severity: 'Major',
    clinicalEffect: 'Increased anticoagulant effect and bleeding risk.',
    mechanism:
      'Synthetic fixture: altered intestinal flora and vitamin K synthesis.',
    management: 'Monitor INR closely and adjust dose if needed.',
    evidenceLevel: 'Synthetic fixture (nonclinical)',
    lastUpdated: '2026-10-08T00:00:00.000Z',
    evidenceTitle:
      'Synthetic DDI Fixture Record 002 (Development only — not for clinical use)',
    evidenceOrganization: 'InterMED Synthetic Test Fixture',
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
export function createSyntheticInteractionProvider(
  options: SyntheticInteractionProviderOptions = {},
): SyntheticInteractionProvider {
  const now = options.now ?? (() => new Date().toISOString());
  const sourceId =
    options.sourceId ?? mustSourceId(SYNTHETIC_INTERACTION_SOURCE_KEY);
  const sourceVersion =
    options.sourceVersion ?? SYNTHETIC_INTERACTION_SOURCE_VERSION;
  const rules = options.rules ?? DEFAULT_RULES;
  const uncovered = new Set(options.uncoveredIngredientIds ?? []);
  const rulesByPair = new Map<string, SyntheticInteractionRule[]>();
  for (const rule of rules) {
    const key = pairKey(rule.pair);
    const existing = rulesByPair.get(key);
    if (existing) existing.push(rule);
    else rulesByPair.set(key, [rule]);
  }

  const descriptor: ProviderDescriptor = {
    providerId: options.providerId ?? SYNTHETIC_INTERACTION_PROVIDER_ID,
    sourceId,
    sourceVersion,
    availability: options.availability ?? 'offline-licensed',
    rightsStatus: options.rightsStatus ?? 'permitted',
    capabilities: {
      evaluableContextLimitations: [
        ...(options.evaluableContextLimitations ?? []),
      ],
    },
  };

  return {
    synthetic: true,
    describe: () => descriptor,
    evaluate: async (request: ProviderRequest): Promise<ProviderResult> => {
      const retrievedAt = now();
      if (descriptor.rightsStatus !== 'permitted') {
        return {
          providerId: descriptor.providerId,
          sourceId: descriptor.sourceId,
          sourceVersion: descriptor.sourceVersion,
          status: 'unavailable',
          reason: 'rights-not-permitted',
          retrievedAt,
          pairCoverage: request.pairs.map((pair) => ({
            pair: canonicalPair(pair[0], pair[1]),
            status: 'not-covered',
            retrievedAt,
            reason: 'rights-not-permitted',
          })),
          records: [],
          evidence: [],
        };
      }
      if (descriptor.availability === 'online-only' && !request.online) {
        return {
          providerId: descriptor.providerId,
          sourceId: descriptor.sourceId,
          sourceVersion: descriptor.sourceVersion,
          status: 'unavailable',
          reason: 'online-required',
          retrievedAt,
          pairCoverage: request.pairs.map((pair) => ({
            pair: canonicalPair(pair[0], pair[1]),
            status: 'not-covered',
            retrievedAt,
            reason: 'online-required',
          })),
          records: [],
          evidence: [],
        };
      }

      const records: DrugInteraction[] = [];
      const evidence: InteractionEvidence[] = [];
      const pairCoverage: ProviderPairCoverage[] = [];

      for (const rawPair of request.pairs) {
        const pair = canonicalPair(rawPair[0], rawPair[1]);
        if (uncovered.has(pair[0]) || uncovered.has(pair[1])) {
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
