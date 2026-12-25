export const REPORT_VERSION = 'pidb-v3-preflight-report-v1';

export const TOP_LEVEL_SECTIONS = [
  'NIVEAU2ER',
  'STOFTYPER',
  'STOFFER',
  'STOFGRUPPER',
  'STOFGRUPPERINGER',
  'SUBSTANSER',
  'PRAEPARATGRUPPERINGER',
  'PRAEPARATER',
  'TEKSTER',
  'REFERENCETYPER',
  'REFERENCER',
  'INTERAKTIONER',
  'INTERAKTION_STOFGRUPPER',
  'NIVEAU3ER',
  'NIVEAU3_STOFFER',
  'REFERENCETILKNYTNINGER',
  'REFERENCESTOFFER',
  'KLINISKEBETYDNINGER',
  'DOKUMENTATIONSGRADER',
  'REKOMMANDATIONER',
  'CYP_NAVNE',
  'CYP_EGENSKABER',
  'CYP_KILDER',
  'LINKSTEDER',
  'LINKTYPER',
  'LINKS',
] as const;

export type TopLevelSection = (typeof TOP_LEVEL_SECTIONS)[number];

export type RowType =
  | 'substance'
  | 'interaction'
  | 'level2'
  | 'level3'
  | 'reference'
  | 'referenceLink'
  | 'documentationTerm'
  | 'clinicalSignificanceTerm'
  | 'recommendationTerm';

export const ROW_TYPES = new Map<string, RowType>([
  ['STOFFER/STOF', 'substance'],
  ['INTERAKTIONER/INTERAKTION', 'interaction'],
  ['NIVEAU2ER/NIVEAU2', 'level2'],
  ['NIVEAU3ER/NIVEAU3', 'level3'],
  ['REFERENCER/REFERENCE', 'reference'],
  ['REFERENCETILKNYTNINGER/REFERENCETILKNYTNING', 'referenceLink'],
  ['DOKUMENTATIONSGRADER/DOKUMENTATIONSGRAD', 'documentationTerm'],
  ['KLINISKEBETYDNINGER/KLINISKBETYDNING', 'clinicalSignificanceTerm'],
  ['REKOMMANDATIONER/REKOMMANDATION', 'recommendationTerm'],
]);

export const ANALYZED_ROW_SECTIONS = new Set<TopLevelSection>(
  [...ROW_TYPES.keys()].map(
    (path) => path.slice(0, path.indexOf('/')) as TopLevelSection,
  ),
);

export const PROSE_CAPTURE_FIELDS = new Set([
  'Tekst',
  'Rekommandationstekst',
  'Abstract_Summary',
]);

export const CAPTURE_FIELDS: Readonly<Record<RowType, ReadonlySet<string>>> = {
  substance: new Set(['ID_Stof']),
  interaction: new Set(['ID_Interaktion']),
  level2: new Set(['ID_Niveau2', 'ID_Interaktion']),
  level3: new Set([
    'ID_Niveau2',
    'ID_Niveau3',
    'ID_Dokumentationsgrad',
    'ID_KliniskBetydning',
    'ID_Rekommandation',
    'Tekst',
    'Rekommandationstekst',
    'ID_Stof1',
    'ID_Stof2',
  ]),
  reference: new Set(['ID_Reference', 'Abstract_Summary']),
  referenceLink: new Set(['ID_Interaktion', 'ID_Reference']),
  documentationTerm: new Set(['ID_Dokumentationsgrad']),
  clinicalSignificanceTerm: new Set(['ID_KliniskBetydning']),
  recommendationTerm: new Set(['ID_Rekommandation']),
};

export const LIFECYCLE_FIELD_PATTERN =
  /^(?:status|lifecycle|recordstatus|withdrawn|superseded)$/i;

export interface PidbV3PreflightOptions {
  readonly maxFileBytes?: number;
  readonly maxElements?: number;
  readonly maxDepth?: number;
  readonly maxFieldCharacters?: number;
  readonly expectedBytes?: number;
  readonly expectedSha256?: string;
}

export interface IdentitySummary {
  rows: number;
  uniqueIds: number;
  duplicateIdRows: number;
  missingIdRows: number;
}

export interface PidbV3PreflightReport {
  readonly reportVersion: typeof REPORT_VERSION;
  readonly input: {
    readonly sha256: string;
    readonly bytes: number;
    readonly encoding: string;
    readonly rootVersion: string;
    readonly includeConsumerFields: boolean;
    readonly rootNameAttributePresent: boolean;
    readonly undeclaredRootAttributeCount: number;
  };
  readonly structure: {
    readonly elements: number;
    readonly uniqueElementPaths: number;
    readonly maxDepth: number;
    readonly rowsBySection: Readonly<Record<TopLevelSection, number>>;
    readonly documentedTopLevelSectionsMissing: number;
    readonly unexpectedTopLevelSections: number;
    readonly duplicateTopLevelSections: number;
    readonly rowsWithDuplicateCapturedFields: number;
    readonly unexpectedRowsInAnalyzedSections: number;
    readonly scalarFieldsWithNestedMarkup: number;
  };
  readonly identities: {
    readonly substances: IdentitySummary;
    readonly interactions: IdentitySummary;
    readonly level2: IdentitySummary;
    readonly level3: IdentitySummary;
    readonly references: IdentitySummary;
    readonly documentationTerms: IdentitySummary;
    readonly clinicalSignificanceTerms: IdentitySummary;
    readonly recommendationTerms: IdentitySummary;
  };
  readonly joins: {
    readonly level3RowsWithMissingSubstanceReference: number;
    readonly level3RowsWithUnknownSubstanceReference: number;
    readonly level3RowsWithMissingLevel2Reference: number;
    readonly level3RowsWithUnknownLevel2Reference: number;
    readonly level2RowsWithMissingInteractionReference: number;
    readonly level2RowsWithUnknownInteractionReference: number;
    readonly referenceLinksWithMissingInteractionReference: number;
    readonly referenceLinksWithUnknownInteractionReference: number;
    readonly referenceLinksWithMissingReference: number;
    readonly referenceLinksWithUnknownReference: number;
  };
  readonly vocabularies: {
    readonly level3RowsWithMissingDocumentationCode: number;
    readonly level3RowsWithUnknownDocumentationCode: number;
    readonly level3RowsWithMissingClinicalSignificanceCode: number;
    readonly level3RowsWithUnknownClinicalSignificanceCode: number;
    readonly level3RowsWithMissingRecommendationCode: number;
    readonly level3RowsWithUnknownRecommendationCode: number;
  };
  readonly pairAnalysis: {
    readonly uniqueUnorderedSubstancePairs: number;
    readonly rowsExcludedFromPairAnalysis: number;
    readonly duplicatePairGroups: number;
    readonly rowsInDuplicatePairGroups: number;
    readonly maxRowsInPairGroup: number;
    readonly duplicatePairGroupsPendingClinicalContext: number;
    readonly groupsWithDistinctLevel2Parents: number;
    readonly groupsWithBothSourceOrientations: number;
    readonly groupsWithDifferingRecommendationCode: number;
    readonly groupsWithDifferingDocumentationSignificanceRecommendationTuple: number;
    readonly groupsWithDifferingText: number;
  };
  readonly contentGaps: {
    readonly level3RowsWithMissingRecommendationText: number;
    readonly referenceRowsWithNonemptyAbstract: number;
    readonly level3RowsWithExplicitLifecycleOrStatusField: number;
  };
  readonly issues: readonly {
    readonly code: string;
    readonly severity: 'compatibility' | 'integrity' | 'limitation';
    readonly count: number;
    readonly detail: string;
  }[];
  readonly limitations: readonly string[];
}
