import { describe, expect, it } from 'vitest';
import {
  canonicalPair,
  deriveStableId,
  mergeProviderResults,
  type ActiveIngredientId,
  type DataSourceId,
  type DatasetVersionId,
  type DrugInteraction,
  type IngredientCrosswalkEntry,
  type InteractionEvidence,
} from '@intermed/domain';
import { createLocalInteractionProvider } from './local-interaction-provider';
import {
  createSyntheticInteractionProvider,
  SYNTHETIC_INTERACTION_PROVIDER_ID,
  SYNTHETIC_INTERACTION_SOURCE_VERSION,
} from './synthetic-interaction-provider';

function mustId<K extends 'DataSource' | 'DatasetVersion' | 'ActiveIngredient'>(
  kind: K,
  source: string,
  key: string,
) {
  const result = deriveStableId(kind, source, key);
  if (!result.ok) throw new Error(`Bad id ${kind}:${key}`);
  return result.id;
}

const SOURCE_A = mustId(
  'DataSource',
  'intermed',
  'source.local.ddi',
) as DataSourceId;
const SOURCE_B = mustId(
  'DataSource',
  'intermed',
  'source.second.ddi',
) as DataSourceId;
const GEN_ID = mustId(
  'DatasetVersion',
  'source.synthetic',
  'gen-1',
) as DatasetVersionId;
const ING_A = mustId(
  'ActiveIngredient',
  'source.synthetic',
  'AI-FICTIVOLINUM',
) as ActiveIngredientId;
const ING_B = mustId(
  'ActiveIngredient',
  'source.synthetic',
  'AI-PLACEBEXIUM',
) as ActiveIngredientId;
const ING_C = mustId(
  'ActiveIngredient',
  'source.synthetic',
  'AI-SYNTHETINUM',
) as ActiveIngredientId;

describe('createLocalInteractionProvider', () => {
  it('returns reported records, linked evidence and covered-no-record pairs for reviewed crosswalks', async () => {
    const record: DrugInteraction = {
      id: 'local-ddi-1',
      ingredientAId: ING_A,
      ingredientBId: ING_B,
      severity: 'Major',
      clinicalEffect: 'Increased anticoagulant effect.',
      management: 'Monitor INR closely.',
      contextLimitations: [],
      evidenceIds: ['local-ev-1'],
      sourceId: SOURCE_A,
      sourceVersion: 'local-ddi-2026.1',
      datasetVersionId: GEN_ID,
      lastUpdated: '2026-10-08T00:00:00.000Z',
      recordStatus: 'current',
      updateHistory: [],
    };
    const evidence: InteractionEvidence = {
      id: 'local-ev-1',
      interactionId: 'local-ddi-1',
      sourceId: SOURCE_A,
      title: 'Local reviewed monograph',
      sourceVersion: 'local-ddi-2026.1',
      retrievedAt: '2026-10-08T00:00:00.000Z',
      reviewStatus: 'reviewed',
    };
    const crosswalks: IngredientCrosswalkEntry[] = [
      {
        id: 'cw-a',
        canonicalIngredientId: ING_A,
        sourceId: SOURCE_A,
        sourceIngredientId: 'EXT-A',
        mappingVersion: 'v1',
        reviewStatus: 'reviewed',
      },
      {
        id: 'cw-b',
        canonicalIngredientId: ING_B,
        sourceId: SOURCE_A,
        sourceIngredientId: 'EXT-B',
        mappingVersion: 'v1',
        reviewStatus: 'reviewed',
      },
      {
        id: 'cw-c',
        canonicalIngredientId: ING_C,
        sourceId: SOURCE_A,
        sourceIngredientId: 'EXT-C',
        mappingVersion: 'v1',
        reviewStatus: 'reviewed',
      },
    ];

    const provider = createLocalInteractionProvider({
      providerId: 'local-licensed-provider',
      sourceId: SOURCE_A,
      sourceVersion: 'local-ddi-2026.1',
      availability: 'offline-licensed',
      rightsStatus: 'permitted',
      now: () => '2026-10-09T00:00:00.000Z',
      readGeneration: async () => ({
        records: [record],
        evidence: [evidence],
        crosswalks,
      }),
    });

    const result = await provider.evaluate({
      ingredientIds: [ING_A, ING_B, ING_C],
      pairs: [canonicalPair(ING_A, ING_B), canonicalPair(ING_A, ING_C)],
      context: { requiredContextLimitations: [] },
      datasetVersionId: GEN_ID,
      online: false,
    });

    expect(result.status).toBe('available');
    expect(result.records).toEqual([record]);
    expect(result.evidence).toEqual([evidence]);
    expect(result.pairCoverage).toEqual([
      expect.objectContaining({
        pair: canonicalPair(ING_A, ING_B),
        status: 'reported',
      }),
      expect.objectContaining({
        pair: canonicalPair(ING_A, ING_C),
        status: 'covered-no-record',
      }),
    ]);
  });

  it('blocks offline use for online-only providers and blocks unpermitted rights', async () => {
    const onlineOnly = createLocalInteractionProvider({
      providerId: 'online-only-provider',
      sourceId: SOURCE_A,
      sourceVersion: '1.0',
      availability: 'online-only',
      rightsStatus: 'permitted',
      readGeneration: async () => ({
        records: [],
        evidence: [],
        crosswalks: [],
      }),
    });
    const offlineResult = await onlineOnly.evaluate({
      ingredientIds: [ING_A, ING_B],
      pairs: [canonicalPair(ING_A, ING_B)],
      context: { requiredContextLimitations: [] },
      datasetVersionId: GEN_ID,
      online: false,
    });
    expect(offlineResult.status).toBe('unavailable');
    expect(offlineResult.reason).toBe('online-required');

    const unpermitted = createLocalInteractionProvider({
      providerId: 'unpermitted-provider',
      sourceId: SOURCE_A,
      sourceVersion: '1.0',
      availability: 'offline-licensed',
      rightsStatus: 'not-permitted',
      readGeneration: async () => ({
        records: [],
        evidence: [],
        crosswalks: [],
      }),
    });
    const rightsResult = await unpermitted.evaluate({
      ingredientIds: [ING_A, ING_B],
      pairs: [canonicalPair(ING_A, ING_B)],
      context: { requiredContextLimitations: [] },
      datasetVersionId: GEN_ID,
      online: true,
    });
    expect(rightsResult.status).toBe('unavailable');
    expect(rightsResult.reason).toBe('rights-not-permitted');
  });
});

describe('createSyntheticInteractionProvider', () => {
  it('returns synthetic reported and covered-no-record pairs and supports multi-provider disagreement checks', async () => {
    const primary = createSyntheticInteractionProvider({
      now: () => '2026-10-09T00:00:00.000Z',
    });
    expect(primary.synthetic).toBe(true);
    expect(primary.describe()).toMatchObject({
      providerId: SYNTHETIC_INTERACTION_PROVIDER_ID,
      sourceVersion: SYNTHETIC_INTERACTION_SOURCE_VERSION,
      availability: 'offline-licensed',
      rightsStatus: 'permitted',
    });

    const primaryResult = await primary.evaluate({
      ingredientIds: [ING_A, ING_B, ING_C],
      pairs: [canonicalPair(ING_A, ING_B), canonicalPair(ING_A, ING_C)],
      context: { requiredContextLimitations: [] },
      datasetVersionId: GEN_ID,
      online: false,
    });
    expect(primaryResult.status).toBe('available');
    expect(primaryResult.records).toHaveLength(1);
    expect(primaryResult.records[0]?.severity).toBe('Major');
    expect(primaryResult.pairCoverage).toEqual([
      expect.objectContaining({ status: 'reported' }),
      expect.objectContaining({ status: 'covered-no-record' }),
    ]);

    const secondary = createSyntheticInteractionProvider({
      providerId: 'synthetic-ddi-secondary',
      sourceId: SOURCE_B,
      sourceVersion: 'Synthetic DDI Secondary v2.0',
      now: () => '2026-10-09T00:00:00.000Z',
      rules: [
        {
          id: 'syn-ddi-second-1',
          pair: canonicalPair(ING_A, ING_B),
          severity: 'Moderate',
          clinicalEffect:
            'Secondary synthetic source reports moderate severity.',
          lastUpdated: '2026-10-08T00:00:00.000Z',
          evidenceTitle: 'Secondary synthetic fixture',
        },
      ],
    });
    const secondaryResult = await secondary.evaluate({
      ingredientIds: [ING_A, ING_B, ING_C],
      pairs: [canonicalPair(ING_A, ING_B), canonicalPair(ING_A, ING_C)],
      context: { requiredContextLimitations: [] },
      datasetVersionId: GEN_ID,
      online: false,
    });

    const merged = mergeProviderResults([primaryResult, secondaryResult]);
    expect(merged.disagreements).toHaveLength(1);
    expect(merged.disagreements[0]?.reasons).toEqual(['severity-terms-differ']);
    expect(
      merged.disagreements[0]?.severityTerms.map((t) => t.severity),
    ).toEqual(['Major', 'Moderate']);
  });
});
