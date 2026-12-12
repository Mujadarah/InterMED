import {
  canonicalPair,
  deriveStableId,
  type ActiveIngredientId,
  type CanonicalIngredientPair,
  type DataSourceId,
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

/**
 * Explicitly nonclinical synthetic interaction provider for development only.
 * Records use fictional active substances from the synthetic medication fixture
 * and must never be used to guide patient care.
 */

export const SYNTHETIC_INTERACTION_PROVIDER_ID =
  'synthetic-nonclinical-provider';
export const SYNTHETIC_INTERACTION_PROVIDER_NAME =
  'Synthetic Interaction Fixture (nonclinical)';
export const SYNTHETIC_INTERACTION_SOURCE_KEY = 'source.synthetic.interactions';
export const SYNTHETIC_INTERACTION_SOURCE_VERSION = 'synthetic-1.0';
const SYNTHETIC_CATALOGUE_SOURCE_KEY = 'source.synthetic';
const SYNTHETIC_UPDATED_AT = '2026-10-06T00:00:00.000Z';

function mustDataSourceId(key: string): DataSourceId {
  const derived = deriveStableId('DataSource', 'intermed', key);
  if (!derived.ok)
    throw new Error(`Synthetic DataSource id was rejected: ${key}`);
  return derived.id;
}

function mustIngredientId(sourceRecordKey: string): ActiveIngredientId {
  const derived = deriveStableId(
    'ActiveIngredient',
    SYNTHETIC_CATALOGUE_SOURCE_KEY,
    sourceRecordKey,
  );
  if (!derived.ok)
    throw new Error(
      `Synthetic ActiveIngredient id was rejected: ${sourceRecordKey}`,
    );
  return derived.id;
}

export const SYNTHETIC_INTERACTION_SOURCE_ID = mustDataSourceId(
  SYNTHETIC_INTERACTION_SOURCE_KEY,
);

const FICTIVOLINUM = mustIngredientId('AI-FICTIVOLINUM');
const PLACEBEXIUM = mustIngredientId('AI-PLACEBEXIUM');
const SYNTHETINUM = mustIngredientId('AI-SYNTHETINUM');
const SYNTHETONE = mustIngredientId('AI-SYNTHETONE');

function pairKey(pair: CanonicalIngredientPair): string {
  return JSON.stringify(pair);
}

interface SyntheticInteractionTemplate {
  readonly id: string;
  readonly pair: CanonicalIngredientPair;
  readonly severity?: string;
  readonly mechanism?: string;
  readonly clinicalEffect?: string;
  readonly management?: string;
  readonly monitoring?: string;
  readonly alternatives?: string;
  readonly evidenceLevel?: string;
  readonly sourceInteractionId: string;
  readonly evidence: readonly Omit<InteractionEvidence, 'retrievedAt'>[];
}

const SYNTHETIC_TEMPLATES: readonly SyntheticInteractionTemplate[] = [
  {
    id: 'syn-ix-fictivolinum-placebexium',
    pair: canonicalPair(FICTIVOLINUM, PLACEBEXIUM),
    severity: 'Major (synthetic source term)',
    mechanism:
      'Synthetic additive pharmacodynamic effect modeled for development testing.',
    clinicalEffect:
      'Fictional increased risk of synthetic bleeding marker elevation.',
    management:
      'Synthetic guidance: review combination necessity and apply fictional gastroprotection.',
    monitoring:
      'Monitor fictional coagulation marker within 3 to 5 days of co-administration.',
    alternatives:
      'Consider a fictional non-interacting substitute from the synthetic fixture.',
    evidenceLevel: 'Synthetic fixture level A (nonclinical)',
    sourceInteractionId: 'SYN-IX-001',
    evidence: [
      {
        id: 'syn-ev-fictivolinum-placebexium-1',
        interactionId: 'syn-ix-fictivolinum-placebexium',
        sourceId: SYNTHETIC_INTERACTION_SOURCE_ID,
        sourceReferenceId: 'SYN-REF-001',
        title:
          'Synthetic Fictivolinum–Placebexium interaction fixture (nonclinical)',
        organization: 'Fictional Test Authority',
        publicationDate: '2026-10-06',
        evidenceLevel: 'Synthetic fixture level A',
        sourceTerminology: 'Synthetic severity scale',
        sourceVersion: SYNTHETIC_INTERACTION_SOURCE_VERSION,
        reviewStatus: 'synthetic-nonclinical',
      },
    ],
  },
  {
    id: 'syn-ix-fictivolinum-synthetinum',
    pair: canonicalPair(FICTIVOLINUM, SYNTHETINUM),
    severity: 'Moderate (synthetic source term)',
    mechanism:
      'Synthetic metabolic competition example for combination product expansion.',
    clinicalEffect:
      'Fictional increased exposure to Synthetinum in synthetic development tests.',
    management:
      'Synthetic guidance: review dose spacing in nonclinical test scenarios.',
    // Deliberately omit monitoring, alternatives, and evidenceLevel to verify
    // missing-field presentation in the UI.
    sourceInteractionId: 'SYN-IX-002',
    evidence: [],
  },
  {
    id: 'syn-ix-fictivolinum-synthetone',
    pair: canonicalPair(FICTIVOLINUM, SYNTHETONE),
    severity: 'Minor (synthetic source term)',
    clinicalEffect:
      'Fictional transient clearance shift in synthetic development fixture.',
    management:
      'Synthetic guidance: no routine dose change required in test fixture.',
    sourceInteractionId: 'SYN-IX-003',
    evidence: [],
  },
];

const TEMPLATE_BY_PAIR = new Map(
  SYNTHETIC_TEMPLATES.map((template) => [pairKey(template.pair), template]),
);

export interface SyntheticInteractionProviderOptions {
  readonly providerId?: string;
  readonly sourceId?: DataSourceId;
  readonly sourceVersion?: string;
  readonly availability?: ProviderAvailability;
  readonly rightsStatus?: ProviderRightsStatus;
  readonly now?: () => string;
}

/**
 * Create a deterministic, explicitly nonclinical synthetic DrugInteractionProvider.
 * All returned records are synthetic fixtures for development and testing only.
 */
export function createSyntheticInteractionProvider(
  options: SyntheticInteractionProviderOptions = {},
): DrugInteractionProvider {
  const descriptor: ProviderDescriptor = {
    providerId: options.providerId ?? SYNTHETIC_INTERACTION_PROVIDER_ID,
    sourceId: options.sourceId ?? SYNTHETIC_INTERACTION_SOURCE_ID,
    sourceVersion:
      options.sourceVersion ?? SYNTHETIC_INTERACTION_SOURCE_VERSION,
    availability: options.availability ?? 'offline-licensed',
    capabilities: { evaluableContextLimitations: [] },
    rightsStatus: options.rightsStatus ?? 'permitted',
  };
  const now = options.now ?? (() => new Date().toISOString());

  return {
    describe: () => descriptor,
    evaluate: async (request: ProviderRequest): Promise<ProviderResult> => {
      const retrievedAt = now();
      const pairCoverage: ProviderPairCoverage[] = [];
      const records: DrugInteraction[] = [];
      const evidence: InteractionEvidence[] = [];

      for (const rawPair of request.pairs) {
        const pair = canonicalPair(rawPair[0], rawPair[1]);
        const template = TEMPLATE_BY_PAIR.get(pairKey(pair));
        if (!template) {
          pairCoverage.push({
            pair,
            status: 'covered-no-record',
            retrievedAt,
          });
          continue;
        }
        pairCoverage.push({
          pair,
          status: 'reported',
          retrievedAt,
        });
        records.push({
          id: template.id,
          ingredientAId: pair[0],
          ingredientBId: pair[1],
          ...(template.severity ? { severity: template.severity } : {}),
          ...(template.mechanism ? { mechanism: template.mechanism } : {}),
          ...(template.clinicalEffect
            ? { clinicalEffect: template.clinicalEffect }
            : {}),
          ...(template.management ? { management: template.management } : {}),
          ...(template.monitoring ? { monitoring: template.monitoring } : {}),
          ...(template.alternatives
            ? { alternatives: template.alternatives }
            : {}),
          ...(template.evidenceLevel
            ? { evidenceLevel: template.evidenceLevel }
            : {}),
          contextLimitations: [],
          evidenceIds: template.evidence.map((item) => item.id),
          sourceId: descriptor.sourceId,
          sourceInteractionId: template.sourceInteractionId,
          sourceVersion: descriptor.sourceVersion,
          datasetVersionId: request.datasetVersionId,
          lastUpdated: SYNTHETIC_UPDATED_AT,
          recordStatus: 'current',
          updateHistory: [
            {
              sourceVersion: descriptor.sourceVersion,
              changedAt: SYNTHETIC_UPDATED_AT,
              change: 'created',
            },
          ],
        });
        for (const item of template.evidence) {
          evidence.push({
            ...item,
            sourceId: descriptor.sourceId,
            sourceVersion: descriptor.sourceVersion,
            retrievedAt,
          });
        }
      }

      return {
        providerId: descriptor.providerId,
        sourceId: descriptor.sourceId,
        sourceVersion: descriptor.sourceVersion,
        status: 'available',
        pairCoverage,
        records,
        evidence,
        retrievedAt,
      };
    },
  };
}

export const syntheticInteractionProvider: DrugInteractionProvider =
  createSyntheticInteractionProvider();
