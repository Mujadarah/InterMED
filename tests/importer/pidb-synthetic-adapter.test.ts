import { describe, expect, it } from 'vitest';
import {
  canonicalPair,
  evaluateInteractions,
  uniquePairs,
  type ActiveIngredientId,
  type DatasetVersionId,
  type ProviderRequest,
  type SourcePermissionRecord,
} from '@intermed/domain';
import {
  adaptPidbSyntheticXml,
  createPidbSyntheticInteractionProvider,
  PIDB_SYNTHETIC_ADAPTER_VERSION,
  PIDB_SYNTHETIC_ROOT_NAME,
  PIDB_SYNTHETIC_SOURCE_KEY,
} from '../../packages/importer/src';
import {
  emptyCatalogue,
  ingredient,
  mustId,
  SOURCE_KEY,
} from '../domain/builders';

const NOW = '2026-06-01T00:00:00.000Z';
const CONTENT_VERSION = 'fictional-content-2026-01';

const INGREDIENT_A = mustId('ActiveIngredient', SOURCE_KEY, 'AI-PIDB-FICT-A');
const INGREDIENT_B = mustId('ActiveIngredient', SOURCE_KEY, 'AI-PIDB-FICT-B');
const INGREDIENT_C = mustId('ActiveIngredient', SOURCE_KEY, 'AI-PIDB-FICT-C');

const CROSSWALK = {
  mappingVersion: 'synthetic-crosswalk-v1',
  entries: [
    {
      sourceIngredientId: 'FICT-STOF-A',
      canonicalIngredientId: INGREDIENT_A,
    },
    {
      sourceIngredientId: 'FICT-STOF-B',
      canonicalIngredientId: INGREDIENT_B,
    },
    {
      sourceIngredientId: 'FICT-STOF-C',
      canonicalIngredientId: INGREDIENT_C,
    },
  ],
} as const;

function syntheticFixtureXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<UDTRAEK navn="${PIDB_SYNTHETIC_ROOT_NAME}" version="${PIDB_SYNTHETIC_ADAPTER_VERSION}" fixtureContentVersion="${CONTENT_VERSION}" fixtureCreatedAt="2026-01-01T00:00:00.000Z" fixtureExpiresAt="2027-01-01T00:00:00.000Z">
  <NIVEAU2ER>
    <NIVEAU2>
      <ID_Niveau2>FICT-L2-EXACT</ID_Niveau2>
      <Versionsdato>fictional-version-date-001</Versionsdato>
      <ID_Interaktion>FICT-IA-EXACT</ID_Interaktion>
      <Litteraturgennemgang>Fictional literature-review placeholder.</Litteraturgennemgang>
      <Klasseeffekt>Fictional class-effect placeholder.</Klasseeffekt>
    </NIVEAU2>
    <NIVEAU2>
      <ID_Niveau2>FICT-L2-CLASS</ID_Niveau2>
      <Versionsdato>fictional-version-date-002</Versionsdato>
      <ID_Interaktion>FICT-IA-CLASS</ID_Interaktion>
      <Litteraturgennemgang>Fictional class-only review placeholder.</Litteraturgennemgang>
      <Klasseeffekt>Fictional class-only text; not an exact pair evaluation.</Klasseeffekt>
    </NIVEAU2>
  </NIVEAU2ER>
  <STOFFER>
    <STOF><ID_Stof>FICT-STOF-A</ID_Stof><ID_Stoftype>FICT-TYPE</ID_Stoftype><Navn>Fictivol alpha</Navn><Sortering>1</Sortering><Tekst_XML>Fictional substance placeholder.</Tekst_XML><Dosis></Dosis><Metabolisering></Metabolisering></STOF>
    <STOF><ID_Stof>FICT-STOF-B</ID_Stof><ID_Stoftype>FICT-TYPE</ID_Stoftype><Navn>Fictivol beta</Navn><Sortering>2</Sortering><Tekst_XML>Fictional substance placeholder.</Tekst_XML><Dosis></Dosis><Metabolisering></Metabolisering></STOF>
    <STOF><ID_Stof>FICT-STOF-C</ID_Stof><ID_Stoftype>FICT-TYPE</ID_Stoftype><Navn>Fictivol gamma</Navn><Sortering>3</Sortering><Tekst_XML>Fictional substance placeholder.</Tekst_XML><Dosis></Dosis><Metabolisering></Metabolisering></STOF>
  </STOFFER>
  <STOFGRUPPER>
    <STOFGRUPPE><ID_Stofgruppe>FICT-GROUP-A</ID_Stofgruppe><Navn>Fictional group A</Navn></STOFGRUPPE>
    <STOFGRUPPE><ID_Stofgruppe>FICT-GROUP-C</ID_Stofgruppe><Navn>Fictional group C</Navn></STOFGRUPPE>
  </STOFGRUPPER>
  <STOFGRUPPERINGER>
    <STOFGRUPPERING><ID_Stofgruppering>FICT-MEM-A</ID_Stofgruppering><ID_Stof>FICT-STOF-A</ID_Stof><ID_Stofgruppe>FICT-GROUP-A</ID_Stofgruppe></STOFGRUPPERING>
    <STOFGRUPPERING><ID_Stofgruppering>FICT-MEM-C</ID_Stofgruppering><ID_Stof>FICT-STOF-C</ID_Stof><ID_Stofgruppe>FICT-GROUP-C</ID_Stofgruppe></STOFGRUPPERING>
  </STOFGRUPPERINGER>
  <INTERAKTIONER>
    <INTERAKTION><ID_Interaktion>FICT-IA-EXACT</ID_Interaktion><Redigeringsdato>fictional-edit-date-001</Redigeringsdato><Litteraturdato>fictional-literature-date-001</Litteraturdato><Nr>1</Nr></INTERAKTION>
    <INTERAKTION><ID_Interaktion>FICT-IA-CLASS</ID_Interaktion><Redigeringsdato>fictional-edit-date-002</Redigeringsdato><Litteraturdato>fictional-literature-date-002</Litteraturdato><Nr>2</Nr></INTERAKTION>
  </INTERAKTIONER>
  <INTERAKTION_STOFGRUPPER>
    <INTERAKTION_STOFGRUPPE><ID_Interaktion_Stofgruppe>FICT-IG-A</ID_Interaktion_Stofgruppe><ID_Interaktion>FICT-IA-CLASS</ID_Interaktion><ID_Stofgruppe>FICT-GROUP-A</ID_Stofgruppe><ID_Stofgruppe1_Sort>1</ID_Stofgruppe1_Sort><ID_Stofgruppe2_Sort>2</ID_Stofgruppe2_Sort><Sortering_Stofgruppe1>1</Sortering_Stofgruppe1><Sortering_Stofgruppe2>2</Sortering_Stofgruppe2></INTERAKTION_STOFGRUPPE>
    <INTERAKTION_STOFGRUPPE><ID_Interaktion_Stofgruppe>FICT-IG-C</ID_Interaktion_Stofgruppe><ID_Interaktion>FICT-IA-CLASS</ID_Interaktion><ID_Stofgruppe>FICT-GROUP-C</ID_Stofgruppe><ID_Stofgruppe1_Sort>1</ID_Stofgruppe1_Sort><ID_Stofgruppe2_Sort>2</ID_Stofgruppe2_Sort><Sortering_Stofgruppe1>1</Sortering_Stofgruppe1><Sortering_Stofgruppe2>2</Sortering_Stofgruppe2></INTERAKTION_STOFGRUPPE>
  </INTERAKTION_STOFGRUPPER>
  <NIVEAU3ER>
    <NIVEAU3>
      <ID_Niveau2>FICT-L2-EXACT</ID_Niveau2>
      <ID_Niveau3>FICT-L3-0001</ID_Niveau3>
      <ID_Dokumentationsgrad>FICT-DOC-1</ID_Dokumentationsgrad>
      <ID_KliniskBetydning>FICT-CLIN-1</ID_KliniskBetydning>
      <ID_Rekommandation>FICT-REC-1</ID_Rekommandation>
      <Tekst>Fictional exact-pair text for adapter verification only.</Tekst>
      <Rekommandationstekst>Fictional management placeholder; not advice.</Rekommandationstekst>
      <ID_Stof1>FICT-STOF-B</ID_Stof1>
      <ID_Stof2>FICT-STOF-A</ID_Stof2>
      <INTERMED_SYNTHETIC_RECORD_STATUS>current</INTERMED_SYNTHETIC_RECORD_STATUS>
    </NIVEAU3>
  </NIVEAU3ER>
  <REFERENCER>
    <REFERENCE><ID_Reference>FICT-REF-1</ID_Reference><ID_Referencetype>FICT-REF-TYPE</ID_Referencetype><Ref_Manager_Nr>FICT-001</Ref_Manager_Nr><Forfatter_forkortelse>Fictional author placeholder</Forfatter_forkortelse><Abstract_Summary>Fictional abstract placeholder; not a publication.</Abstract_Summary></REFERENCE>
  </REFERENCER>
  <REFERENCETILKNYTNINGER>
    <REFERENCETILKNYTNING><ID_Referencetilknytning>FICT-REFLINK-1</ID_Referencetilknytning><ID_Interaktion>FICT-IA-EXACT</ID_Interaktion><ID_Reference>FICT-REF-1</ID_Reference></REFERENCETILKNYTNING>
  </REFERENCETILKNYTNINGER>
  <KLINISKEBETYDNINGER>
    <KLINISKBETYDNING><ID_KliniskBetydning>FICT-CLIN-1</ID_KliniskBetydning><Forkortelse>FCT</Forkortelse><Navn>Fictional clinical-significance term</Navn><Tekst>Fictional significance explanation.</Tekst><Sorteringsnr>1</Sorteringsnr></KLINISKBETYDNING>
  </KLINISKEBETYDNINGER>
  <DOKUMENTATIONSGRADER>
    <DOKUMENTATIONSGRAD><ID_Dokumentationsgrad>FICT-DOC-1</ID_Dokumentationsgrad><Forkortelse>FDC</Forkortelse><Navn>Fictional documentation term</Navn><Tekst>Fictional documentation explanation.</Tekst><Sorteringsnr>1</Sorteringsnr></DOKUMENTATIONSGRAD>
  </DOKUMENTATIONSGRADER>
  <REKOMMANDATIONER>
    <REKOMMANDATION><ID_Rekommandation>FICT-REC-1</ID_Rekommandation><Tekst>Fictional recommendation category text.</Tekst><Sorteringsnr>1</Sorteringsnr></REKOMMANDATION>
  </REKOMMANDATIONER>
</UDTRAEK>`;
}

function incompleteExactPairRow(
  level3Id: string,
  sourceIngredientId1: string,
  sourceIngredientId2: string,
): string {
  return (
    '<NIVEAU3><ID_Niveau2>FICT-L2-EXACT</ID_Niveau2><ID_Niveau3>' +
    level3Id +
    '</ID_Niveau3><ID_Dokumentationsgrad>FICT-DOC-1</ID_Dokumentationsgrad><ID_KliniskBetydning>FICT-CLIN-1</ID_KliniskBetydning><ID_Rekommandation>FICT-REC-1</ID_Rekommandation><Tekst></Tekst><Rekommandationstekst></Rekommandationstekst><ID_Stof1>' +
    sourceIngredientId1 +
    '</ID_Stof1><ID_Stof2>' +
    sourceIngredientId2 +
    '</ID_Stof2></NIVEAU3>'
  );
}

function withIncompletePairRow(
  row: string,
  position: 'before-valid' | 'after-valid',
): string {
  const xml = syntheticFixtureXml();
  return position === 'before-valid'
    ? xml.replace('<NIVEAU3ER>', '<NIVEAU3ER>'.concat(row))
    : xml.replace('</NIVEAU3ER>', row.concat('</NIVEAU3ER>'));
}

function syntheticPermission(
  overrides: Partial<SourcePermissionRecord> = {},
): SourcePermissionRecord {
  return {
    sourceKey: PIDB_SYNTHETIC_SOURCE_KEY,
    sourceVersion: CONTENT_VERSION,
    state: 'approved',
    rightsStatus: 'granted',
    grantedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2027-01-01T00:00:00.000Z',
    allowedUses: ['offline-cache', 'display', 'transformation'],
    prohibitedUses: ['commercial-use'],
    rightsReference: 'SYNTHETIC-RIGHTS-FIXTURE-NOT-REAL',
    clinicalReviewReference: 'SYNTHETIC-CLINICAL-REVIEW-FIXTURE-NOT-REAL',
    ...overrides,
  };
}

function adapt(
  xml = syntheticFixtureXml(),
  permissionRecord?: SourcePermissionRecord | null,
) {
  return adaptPidbSyntheticXml(xml, {
    now: NOW,
    crosswalk: CROSSWALK,
    permissionRecord:
      permissionRecord === undefined ? syntheticPermission() : permissionRecord,
  });
}

function requestFor(
  ingredientIds: readonly ActiveIngredientId[],
  datasetVersionId: DatasetVersionId,
  online = true,
): ProviderRequest {
  const pairs = uniquePairs(ingredientIds);
  if (pairs.status !== 'ready') throw new Error('test pair setup failed');
  return {
    ingredientIds,
    pairs: pairs.pairs,
    context: { requiredContextLimitations: [] },
    datasetVersionId,
    online,
  };
}

function directSelectionFor(
  ingredientIds: readonly ActiveIngredientId[],
  datasetVersionId: DatasetVersionId,
) {
  const interactionSourceId = mustId(
    'DataSource',
    'intermed',
    PIDB_SYNTHETIC_SOURCE_KEY,
  );
  const sourceIngredientIds = new Map([
    [INGREDIENT_A, 'FICT-STOF-A'],
    [INGREDIENT_B, 'FICT-STOF-B'],
    [INGREDIENT_C, 'FICT-STOF-C'],
  ]);
  const allIngredients = [
    ingredient('AI-PIDB-FICT-A', 'Fictivol alpha'),
    ingredient('AI-PIDB-FICT-B', 'Fictivol beta'),
    ingredient('AI-PIDB-FICT-C', 'Fictivol gamma'),
  ].map((item) => ({
    ...item,
    datasetVersionId,
    externalMappings: [
      {
        sourceId: interactionSourceId,
        sourceIngredientId:
          sourceIngredientIds.get(item.id) ?? item.sourceRecordKey,
        mappingVersion: 'synthetic-crosswalk-v1',
        reviewStatus: 'reviewed' as const,
      },
    ],
  }));
  const baseSnapshot = emptyCatalogue({
    activeIngredients: allIngredients.filter((item) =>
      ingredientIds.includes(item.id),
    ),
  });
  return {
    snapshot: {
      ...baseSnapshot,
      datasetVersions: baseSnapshot.datasetVersions.map((version) => ({
        ...version,
        id: datasetVersionId,
      })),
    },
    productIds: [],
    datasetVersionId,
    ingredientIds,
  } as const;
}

describe('synthetic PIDB XML adapter', () => {
  it('adapts an exact synthetic pair while preserving source terminology and provenance', () => {
    const result = adapt();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.issues).toEqual([]);
    expect(result.value.interactions).toHaveLength(1);
    const [record] = result.value.interactions;
    expect(record).toBeDefined();
    if (!record) return;
    expect(canonicalPair(record.ingredientAId, record.ingredientBId)).toEqual(
      canonicalPair(INGREDIENT_A, INGREDIENT_B),
    );
    expect(record.severity).toBe('Fictional clinical-significance term');
    expect(record.evidenceLevel).toBe('Fictional documentation term');
    expect(record.clinicalEffect).toBe(
      'Fictional exact-pair text for adapter verification only.',
    );
    expect(record.management).toBe(
      'Fictional management placeholder; not advice.',
    );
    expect(record.sourceInteractionId).toBe('FICT-L3-0001');
    expect(record.sourceVersion).toBe(CONTENT_VERSION);
    expect(record.lastUpdated).toBe('fictional-version-date-001');
    expect(record.recordStatus).toBe('current');
    expect(record.updateHistory).toEqual([]);
    expect(record).not.toHaveProperty('normalizedSeverity');
    expect(record).not.toHaveProperty('mechanism');
    expect(record).not.toHaveProperty('monitoring');
    expect(record).not.toHaveProperty('alternatives');
    expect(result.value.exactSourceRecords[0]?.sourceIngredientIds).toEqual([
      'FICT-STOF-B',
      'FICT-STOF-A',
    ]);
    expect(result.value.evidence).toHaveLength(1);
    expect(result.value.evidence[0]).toMatchObject({
      interactionId: record.id,
      sourceReferenceId: 'FICT-REF-1',
      sourceVersion: CONTENT_VERSION,
      reviewStatus: 'unreviewed-synthetic-fixture',
    });
    expect(result.value.evidence[0]).not.toHaveProperty('urlOrDoi');
    expect(result.value.metadata.contentVersion).toBe(CONTENT_VERSION);
    expect(result.value.crosswalkVersion).toBe('synthetic-crosswalk-v1');
  });

  it('evaluates exact and reversed pairs as the same unordered pair offline', async () => {
    const result = adapt();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const provider = createPidbSyntheticInteractionProvider(result.value);
    const forward = await provider.evaluate(
      requestFor(
        [INGREDIENT_A, INGREDIENT_B],
        result.value.datasetVersionId,
        false,
      ),
    );
    const reverse = await provider.evaluate({
      ...requestFor(
        [INGREDIENT_B, INGREDIENT_A],
        result.value.datasetVersionId,
        false,
      ),
      pairs: [canonicalPair(INGREDIENT_B, INGREDIENT_A)],
    });
    expect(forward.status).toBe('available');
    expect(forward.pairCoverage).toHaveLength(1);
    expect(forward.pairCoverage[0]?.status).toBe('reported');
    expect(forward.records.map((record) => record.id)).toEqual(
      reverse.records.map((record) => record.id),
    );
    expect(reverse.pairCoverage[0]?.status).toBe('reported');
    expect(forward.records[0]?.ingredientAId).toBe(
      reverse.records[0]?.ingredientAId,
    );
  });

  it('keeps class-only, absent, and reported exact-pair states distinct', async () => {
    const result = adapt();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const provider = createPidbSyntheticInteractionProvider(result.value);
    const evaluation = await provider.evaluate(
      requestFor(
        [INGREDIENT_A, INGREDIENT_B, INGREDIENT_C],
        result.value.datasetVersionId,
      ),
    );
    const byPair = new Map(
      evaluation.pairCoverage.map((coverage) => [
        JSON.stringify(coverage.pair),
        coverage,
      ]),
    );
    expect(
      byPair.get(JSON.stringify(canonicalPair(INGREDIENT_A, INGREDIENT_B)))
        ?.status,
    ).toBe('reported');
    const classOnly = byPair.get(
      JSON.stringify(canonicalPair(INGREDIENT_A, INGREDIENT_C)),
    );
    expect(classOnly?.status).toBe('not-covered');
    expect(classOnly?.reason).toBe('class-effect-only-not-exact-evaluation');
    const absent = byPair.get(
      JSON.stringify(canonicalPair(INGREDIENT_B, INGREDIENT_C)),
    );
    expect(absent?.status).toBe('not-covered');
    expect(absent?.reason).toBe(
      'no-exact-source-record-absence-is-not-evaluation',
    );
    expect(
      evaluation.pairCoverage.some(
        (coverage) => coverage.status === 'covered-no-record',
      ),
    ).toBe(false);
    expect(evaluation.records).toHaveLength(1);
    expect(result.value.classEffects).toHaveLength(1);
  });

  it('does not guess unmapped or unknown source ingredient identities', async () => {
    const xml = syntheticFixtureXml().replace(
      '<ID_Stof2>FICT-STOF-A</ID_Stof2>',
      '<ID_Stof2>FICT-STOF-UNDECLARED</ID_Stof2>',
    );
    const result = adapt(xml);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.interactions).toEqual([]);
    expect(result.value.unresolvedRecords[0]?.reason).toBe(
      'unknown-source-ingredient',
    );
    const provider = createPidbSyntheticInteractionProvider(result.value);
    const evaluation = await provider.evaluate(
      requestFor([INGREDIENT_A, INGREDIENT_B], result.value.datasetVersionId),
    );
    expect(evaluation.records).toEqual([]);
    expect(evaluation.pairCoverage[0]?.status).toBe('not-covered');
  });

  it('fails closed for duplicate or ambiguous crosswalk entries', () => {
    const duplicate = adaptPidbSyntheticXml(syntheticFixtureXml(), {
      now: NOW,
      crosswalk: {
        mappingVersion: 'synthetic-crosswalk-v1',
        entries: [
          CROSSWALK.entries[0]!,
          { ...CROSSWALK.entries[0]!, canonicalIngredientId: INGREDIENT_B },
        ],
      },
      permissionRecord: syntheticPermission(),
    });
    expect(duplicate).toMatchObject({
      ok: false,
      code: 'duplicate-crosswalk-entry',
    });

    const ambiguousCanonical = adaptPidbSyntheticXml(syntheticFixtureXml(), {
      now: NOW,
      crosswalk: {
        mappingVersion: 'synthetic-crosswalk-v1',
        entries: [
          CROSSWALK.entries[0]!,
          {
            sourceIngredientId: 'FICT-STOF-OTHER',
            canonicalIngredientId: INGREDIENT_A,
          },
        ],
      },
      permissionRecord: syntheticPermission(),
    });
    expect(ambiguousCanonical).toMatchObject({
      ok: false,
      code: 'ambiguous-crosswalk-target',
    });
  });

  it('fails closed for duplicate source ids or conflicting exact pair data', () => {
    const duplicateSubstance = adapt(
      syntheticFixtureXml().replace(
        '</STOFFER>',
        '<STOF><ID_Stof>FICT-STOF-A</ID_Stof><ID_Stoftype>FICT-TYPE</ID_Stoftype><Navn>Conflict</Navn><Sortering>9</Sortering><Tekst_XML></Tekst_XML><Dosis></Dosis><Metabolisering></Metabolisering></STOF></STOFFER>',
      ),
    );
    expect(duplicateSubstance).toMatchObject({
      ok: false,
      code: 'duplicate-source-id',
    });

    const conflictingPair = adapt(
      syntheticFixtureXml().replace(
        '</NIVEAU3ER>',
        `<NIVEAU3><ID_Niveau2>FICT-L2-EXACT</ID_Niveau2><ID_Niveau3>FICT-L3-0002</ID_Niveau3><ID_Dokumentationsgrad>FICT-DOC-1</ID_Dokumentationsgrad><ID_KliniskBetydning>FICT-CLIN-1</ID_KliniskBetydning><ID_Rekommandation>FICT-REC-1</ID_Rekommandation><Tekst>Conflicting fictional text.</Tekst><Rekommandationstekst>Conflicting fictional management.</Rekommandationstekst><ID_Stof1>FICT-STOF-A</ID_Stof1><ID_Stof2>FICT-STOF-B</ID_Stof2><INTERMED_SYNTHETIC_RECORD_STATUS>current</INTERMED_SYNTHETIC_RECORD_STATUS></NIVEAU3></NIVEAU3ER>`,
      ),
    );
    expect(conflictingPair).toMatchObject({
      ok: false,
      code: 'conflicting-source-record',
    });
  });

  it('keeps unknown dictionary codes unknown rather than normalizing them', () => {
    const xml = syntheticFixtureXml()
      .replace(
        'FICT-CLIN-1</ID_KliniskBetydning>',
        'FICT-UNKNOWN-CLIN</ID_KliniskBetydning>',
      )
      .replace(
        'FICT-DOC-1</ID_Dokumentationsgrad>',
        'FICT-UNKNOWN-DOC</ID_Dokumentationsgrad>',
      )
      .replace(
        'FICT-REC-1</ID_Rekommandation>',
        'FICT-UNKNOWN-REC</ID_Rekommandation>',
      );
    const result = adapt(xml);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.issues.map((issue) => issue.code).sort()).toEqual([
      'unknown-documentation-code',
      'unknown-recommendation-code',
      'unknown-significance-code',
    ]);
    const [record] = result.value.interactions;
    expect(record).toBeDefined();
    if (!record) return;
    expect(record).not.toHaveProperty('severity');
    expect(record).not.toHaveProperty('evidenceLevel');
    expect(record.management).toBe(
      'Fictional management placeholder; not advice.',
    );
    expect(record).not.toHaveProperty('normalizedSeverity');
  });

  it('skips incomplete exact records instead of inventing required source fields', () => {
    const xml = syntheticFixtureXml().replace(
      '<INTERMED_SYNTHETIC_RECORD_STATUS>current</INTERMED_SYNTHETIC_RECORD_STATUS>',
      '',
    );
    const result = adapt(xml);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.interactions).toEqual([]);
    expect(result.value.unresolvedRecords[0]?.reason).toBe(
      'missing-required-field',
    );
  });

  it.each([
    [
      'incomplete first, source XML order',
      'before-valid',
      'FICT-STOF-B',
      'FICT-STOF-A',
    ],
    [
      'valid first, source XML order',
      'after-valid',
      'FICT-STOF-B',
      'FICT-STOF-A',
    ],
    [
      'incomplete first, reversed source XML order',
      'before-valid',
      'FICT-STOF-A',
      'FICT-STOF-B',
    ],
    [
      'valid first, reversed source XML order',
      'after-valid',
      'FICT-STOF-A',
      'FICT-STOF-B',
    ],
  ] as const)(
    'fails closed for an incomplete duplicate pair: %s',
    (_label, position, sourceIngredientId1, sourceIngredientId2) => {
      const result = adapt(
        withIncompletePairRow(
          incompleteExactPairRow(
            'FICT-L3-INCOMPLETE-DUPLICATE',
            sourceIngredientId1,
            sourceIngredientId2,
          ),
          position,
        ),
      );
      expect(result).toMatchObject({
        ok: false,
        code: 'conflicting-source-record',
      });
    },
  );

  it('keeps the valid single-row control and unresolved nonconflicting incomplete row distinct', () => {
    const validOnly = adapt();
    expect(validOnly.ok).toBe(true);
    if (!validOnly.ok) return;
    expect(validOnly.value.interactions).toHaveLength(1);

    const nonconflicting = adapt(
      withIncompletePairRow(
        incompleteExactPairRow(
          'FICT-L3-INCOMPLETE-NONCONFLICT',
          'FICT-STOF-A',
          'FICT-STOF-C',
        ),
        'after-valid',
      ),
    );
    expect(nonconflicting.ok).toBe(true);
    if (!nonconflicting.ok) return;
    expect(nonconflicting.value.interactions).toHaveLength(1);
    expect(nonconflicting.value.unresolvedRecords).toHaveLength(1);
    expect(nonconflicting.value.unresolvedRecords[0]).toMatchObject({
      level3Id: 'FICT-L3-INCOMPLETE-NONCONFLICT',
      reason: 'missing-required-field',
    });
  });

  it.each([
    [
      'removed',
      '<INTERAKTION><ID_Interaktion>FICT-IA-EXACT</ID_Interaktion><Redigeringsdato>fictional-edit-date-001</Redigeringsdato><Litteraturdato>fictional-literature-date-001</Litteraturdato><Nr>1</Nr></INTERAKTION>',
      '',
    ],
    [
      'renamed',
      '<INTERAKTION><ID_Interaktion>FICT-IA-EXACT</ID_Interaktion><Redigeringsdato>fictional-edit-date-001</Redigeringsdato><Litteraturdato>fictional-literature-date-001</Litteraturdato><Nr>1</Nr></INTERAKTION>',
      '<INTERAKTION><ID_Interaktion>FICT-IA-OTHER</ID_Interaktion><Redigeringsdato>fictional-edit-date-001</Redigeringsdato><Litteraturdato>fictional-literature-date-001</Litteraturdato><Nr>1</Nr></INTERAKTION>',
    ],
  ])(
    'does not report an exact row when its parent interaction declaration is %s',
    (_label, search, replacement) => {
      const result = adapt(syntheticFixtureXml().replace(search, replacement));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.interactions).toEqual([]);
      expect(result.value.unresolvedRecords).toHaveLength(1);
      expect(result.value.unresolvedRecords[0]?.reason).toBe(
        'unknown-interaction-parent',
      );
      expect(result.value.issues.map((issue) => issue.code)).toContain(
        'unknown-interaction-parent',
      );
    },
  );

  it('rejects repeated contract fields and sections instead of merging conflicts', () => {
    const repeatedStatus = adapt(
      syntheticFixtureXml().replace(
        '<INTERMED_SYNTHETIC_RECORD_STATUS>current</INTERMED_SYNTHETIC_RECORD_STATUS>',
        '<INTERMED_SYNTHETIC_RECORD_STATUS>current</INTERMED_SYNTHETIC_RECORD_STATUS><INTERMED_SYNTHETIC_RECORD_STATUS>withdrawn</INTERMED_SYNTHETIC_RECORD_STATUS>',
      ),
    );
    expect(repeatedStatus).toMatchObject({
      ok: false,
      code: 'duplicate-xml-element',
    });

    const repeatedSection = adapt(
      syntheticFixtureXml().replace(
        '</UDTRAEK>',
        '<NIVEAU3ER></NIVEAU3ER></UDTRAEK>',
      ),
    );
    expect(repeatedSection).toMatchObject({
      ok: false,
      code: 'duplicate-xml-element',
    });
  });

  it.each([
    [
      'a DTD',
      '<!DOCTYPE UDTRAEK [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>',
      'unsafe-xml',
    ],
    ['a custom entity declaration', '<!ENTITY expansion "boom">', 'unsafe-xml'],
  ])('rejects unsafe XML containing %s', (_label, declaration, code) => {
    const xml = syntheticFixtureXml().replace(
      '<UDTRAEK ',
      declaration + '\n<UDTRAEK ',
    );
    const result = adapt(xml);
    expect(result).toMatchObject({ ok: false, code });
  });

  it('rejects malformed and oversize input before adaptation', () => {
    expect(adapt('<UDTRAEK>')).toMatchObject({
      ok: false,
      code: 'malformed-xml',
    });
    const malformedNumericEntity = adapt(
      syntheticFixtureXml().replace(
        'Fictional exact-pair text',
        'Fictional exact-pair text&#x20zz;',
      ),
    );
    expect(malformedNumericEntity).toMatchObject({
      ok: false,
      code: 'malformed-xml',
    });
    const missingAttributeSeparator = adapt(
      syntheticFixtureXml().replace(
        'navn="' + PIDB_SYNTHETIC_ROOT_NAME + '" version=',
        'navn="' + PIDB_SYNTHETIC_ROOT_NAME + '"version=',
      ),
    );
    expect(missingAttributeSeparator).toMatchObject({
      ok: false,
      code: 'malformed-xml',
    });
    const oversized = adapt(syntheticFixtureXml(), syntheticPermission());
    expect(oversized.ok).toBe(true);
    const tooSmall = adaptPidbSyntheticXml(syntheticFixtureXml(), {
      now: NOW,
      crosswalk: CROSSWALK,
      permissionRecord: syntheticPermission(),
      maxBytes: 128,
    });
    expect(tooSmall).toMatchObject({ ok: false, code: 'oversized-input' });
  });

  it.each([
    [
      'missing fixture version',
      ' fixtureContentVersion="' + CONTENT_VERSION + '"',
      '',
      'missing-metadata',
    ],
    [
      'incompatible contract version',
      'version="' + PIDB_SYNTHETIC_ADAPTER_VERSION + '"',
      'version="wrong-contract"',
      'incompatible-metadata',
    ],
  ])('rejects %s', (_label, search, replacement, code) => {
    const xml = syntheticFixtureXml().replace(search, replacement);
    expect(adapt(xml)).toMatchObject({ ok: false, code });
  });

  it('returns invalid metadata rather than throwing for padded fixture versions', () => {
    const result = adapt(
      syntheticFixtureXml().replace(
        'fixtureContentVersion="fictional-content-2026-01"',
        'fixtureContentVersion=" fictional-content-2026-01"',
      ),
    );
    expect(result).toMatchObject({ ok: false, code: 'invalid-metadata' });
  });

  it('keeps stale fixture data unavailable rather than clinically current', async () => {
    const xml = syntheticFixtureXml().replace(
      'fixtureExpiresAt="2027-01-01T00:00:00.000Z"',
      'fixtureExpiresAt="2026-06-01T00:00:00.000Z"',
    );
    const result = adapt(xml);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.stale).toBe(true);
    const provider = createPidbSyntheticInteractionProvider(result.value);
    const evaluation = await provider.evaluate(
      requestFor([INGREDIENT_A, INGREDIENT_B], result.value.datasetVersionId),
    );
    expect(evaluation.status).toBe('unavailable');
    expect(evaluation.reason).toBe('stale-synthetic-fixture');
    expect(evaluation.records).toEqual([]);
  });

  it('gates unapproved and revoked rights before evaluation', async () => {
    const unapproved = adapt(syntheticFixtureXml(), null);
    expect(unapproved.ok).toBe(true);
    if (!unapproved.ok) return;
    expect(unapproved.value.descriptor.rightsStatus).toBe('unknown');
    const unapprovedProvider = createPidbSyntheticInteractionProvider(
      unapproved.value,
    );
    const direct = await unapprovedProvider.evaluate(
      requestFor(
        [INGREDIENT_A, INGREDIENT_B],
        unapproved.value.datasetVersionId,
      ),
    );
    expect(direct.status).toBe('unavailable');
    expect(direct.reason).toBe('rights-not-permitted');

    const revoked = adapt(
      syntheticFixtureXml(),
      syntheticPermission({ state: 'revoked' }),
    );
    expect(revoked.ok).toBe(true);
    if (!revoked.ok) return;
    expect(revoked.value.descriptor.rightsStatus).toBe('not-permitted');
    const evaluation = await evaluateInteractions(
      directSelectionFor(
        [INGREDIENT_A, INGREDIENT_B],
        revoked.value.datasetVersionId,
      ),
      createPidbSyntheticInteractionProvider(revoked.value),
      { online: true, now: () => NOW },
    );
    expect(evaluation.status).toBe('unavailable');
    expect(evaluation.unavailableReason).toBe('rights-not-permitted');
    expect(evaluation.interactions).toEqual([]);
  });

  it('passes vendor-neutral evaluation offline only when the synthetic permission gate is satisfied', async () => {
    const result = adapt();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const evaluation = await evaluateInteractions(
      directSelectionFor(
        [INGREDIENT_A, INGREDIENT_B],
        result.value.datasetVersionId,
      ),
      createPidbSyntheticInteractionProvider(result.value),
      { online: false, now: () => NOW },
    );
    expect(evaluation.status).toBe('reported');
    expect(evaluation.coverageComplete).toBe(true);
    expect(evaluation.interactions.map((record) => record.id)).toEqual(
      result.value.interactions.map((record) => record.id),
    );
    expect(evaluation.evaluatedPairCoverage[0]?.status).toBe('reported');
  });

  it('does not claim unsupported formulation or route context', async () => {
    const result = adapt();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.value.descriptor.capabilities.evaluableContextLimitations,
    ).toEqual([]);
    const provider = createPidbSyntheticInteractionProvider(result.value);
    const request = requestFor(
      [INGREDIENT_A, INGREDIENT_B],
      result.value.datasetVersionId,
    );
    const evaluation = await provider.evaluate({
      ...request,
      context: { requiredContextLimitations: ['formulation'] },
    });
    expect(evaluation.pairCoverage[0]?.status).toBe('unsupported-context');
    expect(evaluation.records).toEqual([]);
  });
});
