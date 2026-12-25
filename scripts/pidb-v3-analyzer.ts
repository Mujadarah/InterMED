import { createHash } from 'node:crypto';
import { decodeXmlEntities, fail, type XmlEvent } from './pidb-v3-xml.ts';
import {
  ANALYZED_ROW_SECTIONS,
  CAPTURE_FIELDS,
  LIFECYCLE_FIELD_PATTERN,
  PROSE_CAPTURE_FIELDS,
  REPORT_VERSION,
  ROW_TYPES,
  TOP_LEVEL_SECTIONS,
  type IdentitySummary,
  type PidbV3PreflightReport,
  type RowType,
  type TopLevelSection,
} from './pidb-v3-model.ts';

interface IdentityTracker {
  rows: number;
  readonly ids: Set<string>;
  duplicateIdRows: number;
  missingIdRows: number;
}

function identityTracker(): IdentityTracker {
  return {
    rows: 0,
    ids: new Set<string>(),
    duplicateIdRows: 0,
    missingIdRows: 0,
  };
}

function trackIdentity(tracker: IdentityTracker, id: string): void {
  tracker.rows += 1;
  if (!present(id)) {
    tracker.missingIdRows += 1;
    return;
  }
  if (tracker.ids.has(id)) tracker.duplicateIdRows += 1;
  else tracker.ids.add(id);
}

function identitySummary(tracker: IdentityTracker): IdentitySummary {
  return {
    rows: tracker.rows,
    uniqueIds: tracker.ids.size,
    duplicateIdRows: tracker.duplicateIdRows,
    missingIdRows: tracker.missingIdRows,
  };
}

interface RowCapture {
  readonly type: RowType;
  readonly depth: number;
  readonly fields: Map<string, readonly string[]>;
  readonly fieldNames: Set<string>;
}

interface ActiveFieldPart {
  value: string;
  readonly decodeEntities: boolean;
}

interface ActiveFieldCapture {
  readonly depth: number;
  readonly name: string;
  parts: ActiveFieldPart[];
  characters: number;
  nestedMarkup: boolean;
}

interface Level2Row {
  readonly id: string;
  readonly interactionId: string;
}

interface Level3Row {
  readonly id: string;
  readonly level2Id: string;
  readonly documentationCode: string;
  readonly clinicalSignificanceCode: string;
  readonly recommendationCode: string;
  readonly textTupleHash: string;
  readonly recommendationTextMissing: boolean;
  readonly source1: string;
  readonly source2: string;
  readonly hasLifecycleField: boolean;
}

interface ReferenceRow {
  readonly id: string;
  readonly abstractNonempty: boolean;
}

interface ReferenceLinkRow {
  readonly interactionId: string;
  readonly referenceId: string;
}

function present(value: string): boolean {
  return value.trim().length > 0;
}

function firstField(row: RowCapture, name: string): string {
  return row.fields.get(name)?.[0] ?? '';
}

function hashText(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hashTextTuple(mainText: string, recommendationText: string): string {
  return hashText(JSON.stringify([mainText.trim(), recommendationText.trim()]));
}

export class PidbV3Analyzer {
  private readonly stack: string[] = [];
  private readonly uniquePaths = new Set<string>();
  private readonly rowsBySection = new Map<TopLevelSection, number>();
  private readonly seenTopLevelSections = new Set<string>();
  private readonly rootUndeclaredAttributes: string[] = [];
  private activeRow: RowCapture | undefined;
  private activeField: ActiveFieldCapture | undefined;
  private maxDepth = 0;
  private elementCount = 0;
  private unexpectedTopLevelSections = 0;
  private duplicateTopLevelSections = 0;
  private rowsWithDuplicateCapturedFields = 0;
  private unexpectedRowsInAnalyzedSections = 0;
  private scalarFieldsWithNestedMarkup = 0;
  private rootVersion = '';
  private includeConsumerFields = false;
  private rootNameAttributePresent = false;

  private readonly substances = identityTracker();
  private readonly interactions = identityTracker();
  private readonly level2 = identityTracker();
  private readonly level3 = identityTracker();
  private readonly references = identityTracker();
  private readonly documentationTerms = identityTracker();
  private readonly clinicalSignificanceTerms = identityTracker();
  private readonly recommendationTerms = identityTracker();
  private readonly level2Rows: Level2Row[] = [];
  private readonly level3Rows: Level3Row[] = [];
  private readonly referenceRows: ReferenceRow[] = [];
  private readonly referenceLinkRows: ReferenceLinkRow[] = [];

  private readonly maxFieldCharacters: number;

  constructor(maxFieldCharacters: number) {
    this.maxFieldCharacters = maxFieldCharacters;
    for (const section of TOP_LEVEL_SECTIONS)
      this.rowsBySection.set(section, 0);
  }

  handle(event: XmlEvent): void {
    if (event.type === 'text') {
      this.handleText(event);
      return;
    }
    if (event.type === 'start') this.handleStart(event.name, event.attributes);
    else this.handleEnd(event.name);
  }

  finish(metadata: {
    readonly sha256: string;
    readonly bytes: number;
    readonly encoding: string;
  }): PidbV3PreflightReport {
    const joins = this.computeJoins();
    const vocabularies = this.computeVocabularies();
    const pairAnalysis = this.computePairAnalysis();
    const contentGaps = this.computeContentGaps();
    const rowsBySection = Object.fromEntries(
      TOP_LEVEL_SECTIONS.map((section) => [
        section,
        this.rowsBySection.get(section) ?? 0,
      ]),
    ) as Record<TopLevelSection, number>;
    const documentedMissing = TOP_LEVEL_SECTIONS.filter(
      (section) => !this.seenTopLevelSections.has(section),
    ).length;
    const issues = this.buildIssues(
      documentedMissing,
      joins,
      vocabularies,
      pairAnalysis,
      contentGaps,
    );
    return {
      reportVersion: REPORT_VERSION,
      input: {
        sha256: metadata.sha256,
        bytes: metadata.bytes,
        encoding: metadata.encoding,
        rootVersion: this.rootVersion,
        includeConsumerFields: this.includeConsumerFields,
        rootNameAttributePresent: this.rootNameAttributePresent,
        undeclaredRootAttributeCount: this.rootUndeclaredAttributes.length,
      },
      structure: {
        elements: this.elementCount,
        uniqueElementPaths: this.uniquePaths.size,
        maxDepth: this.maxDepth,
        rowsBySection,
        documentedTopLevelSectionsMissing: documentedMissing,
        unexpectedTopLevelSections: this.unexpectedTopLevelSections,
        duplicateTopLevelSections: this.duplicateTopLevelSections,
        rowsWithDuplicateCapturedFields: this.rowsWithDuplicateCapturedFields,
        unexpectedRowsInAnalyzedSections: this.unexpectedRowsInAnalyzedSections,
        scalarFieldsWithNestedMarkup: this.scalarFieldsWithNestedMarkup,
      },
      identities: {
        substances: identitySummary(this.substances),
        interactions: identitySummary(this.interactions),
        level2: identitySummary(this.level2),
        level3: identitySummary(this.level3),
        references: identitySummary(this.references),
        documentationTerms: identitySummary(this.documentationTerms),
        clinicalSignificanceTerms: identitySummary(
          this.clinicalSignificanceTerms,
        ),
        recommendationTerms: identitySummary(this.recommendationTerms),
      },
      joins,
      vocabularies,
      pairAnalysis,
      contentGaps,
      issues,
      limitations: [
        'Aggregate structural assessment only; this is not clinical validation, coverage evaluation, or a full XSD validation.',
        'Duplicate unordered substance-pair rows are retained together for counting and remain unresolved pending clinical context; no row is selected or discarded.',
        'No lifecycle/status, directionality, evaluated-no-interaction, formulation, route or combination-context semantics are inferred.',
        'Only the documented professional V3 root shape with an explicit false consumer-field flag is recognized.',
        'Text and source identities are never emitted; in-memory values are used only for aggregate join and collision counts.',
        'Duplicate-pair text comparison uses a collision-safe two-value tuple after Unicode whitespace trimming at value boundaries; interior whitespace and line endings remain significant.',
        'Rights for translation, redistribution, commercial/public use and upstream abstracts remain unresolved by this technical preflight.',
      ],
    };
  }

  private handleStart(
    name: string,
    attributes: ReadonlyMap<string, string>,
  ): void {
    const depth = this.stack.length + 1;
    const parent = this.stack[this.stack.length - 1];
    const path = [...this.stack, name].join('/');
    this.uniquePaths.add(path);
    this.maxDepth = Math.max(this.maxDepth, depth);
    this.elementCount += 1;

    if (this.activeField && depth > this.activeField.depth) {
      if (!PROSE_CAPTURE_FIELDS.has(this.activeField.name))
        this.activeField.nestedMarkup = true;
    }

    if (depth === 1) {
      if (name !== 'UDTRAEK')
        fail('wrong-root', 'Root element must be UDTRAEK');
      this.handleRoot(attributes);
    }
    if (depth === 2) this.handleTopLevelSection(name);
    if (
      depth === 3 &&
      parent &&
      this.rowsBySection.has(parent as TopLevelSection)
    ) {
      const section = parent as TopLevelSection;
      this.rowsBySection.set(
        section,
        (this.rowsBySection.get(section) ?? 0) + 1,
      );
      const rowType = ROW_TYPES.get(`${section}/${name}`);
      if (rowType) {
        this.activeRow = {
          type: rowType,
          depth,
          fields: new Map<string, readonly string[]>(),
          fieldNames: new Set<string>(),
        };
      } else if (ANALYZED_ROW_SECTIONS.has(section)) {
        this.unexpectedRowsInAnalyzedSections += 1;
      }
    } else if (this.activeRow && depth === this.activeRow.depth + 1) {
      this.activeRow.fieldNames.add(name);
      if (CAPTURE_FIELDS[this.activeRow.type].has(name))
        this.activeField = {
          depth,
          name,
          parts: [],
          characters: 0,
          nestedMarkup: false,
        };
    }
    this.stack.push(name);
  }

  private handleRoot(attributes: ReadonlyMap<string, string>): void {
    const navn = attributes.get('navn') ?? '';
    const version = attributes.get('version') ?? '';
    const consumerFlag = attributes.get('iIncludeBorgerFelter');
    this.rootNameAttributePresent = present(navn);
    this.rootVersion = version;
    if (!this.rootNameAttributePresent)
      fail(
        'unsupported-root',
        'V3 professional root is missing required navn metadata',
      );
    if (version !== 'V3')
      fail('unsupported-version', 'Only UDTRAEK version V3 is recognized');
    if (consumerFlag !== 'False')
      fail(
        'unsupported-consumer-context',
        'Only the explicit professional export with iIncludeBorgerFelter=False is recognized',
      );
    this.includeConsumerFields = false;
    for (const name of [...attributes.keys()].sort()) {
      if (name !== 'navn' && name !== 'version')
        this.rootUndeclaredAttributes.push(name);
    }
  }

  private handleTopLevelSection(name: string): void {
    if (!this.rowsBySection.has(name as TopLevelSection)) {
      this.unexpectedTopLevelSections += 1;
      return;
    }
    if (this.seenTopLevelSections.has(name))
      this.duplicateTopLevelSections += 1;
    this.seenTopLevelSections.add(name);
  }

  private handleText(event: Extract<XmlEvent, { type: 'text' }>): void {
    if (!this.activeField) return;
    this.activeField.characters += event.value.length;
    if (this.activeField.characters > this.maxFieldCharacters)
      fail('input-too-large', 'XML field exceeds the parser bound');
    const last = this.activeField.parts[this.activeField.parts.length - 1];
    if (last && last.decodeEntities === event.decodeEntities)
      last.value += event.value;
    else
      this.activeField.parts.push({
        value: event.value,
        decodeEntities: event.decodeEntities,
      });
  }

  private handleEnd(name: string): void {
    const depth = this.stack.length;
    if (
      this.activeField &&
      depth === this.activeField.depth &&
      name === this.activeField.name &&
      this.activeRow
    ) {
      const decoded = this.activeField.parts
        .map((part) =>
          part.decodeEntities ? decodeXmlEntities(part.value) : part.value,
        )
        .join('');
      if (this.activeField.nestedMarkup) {
        this.scalarFieldsWithNestedMarkup += 1;
      } else {
        const existing = this.activeRow.fields.get(name) ?? [];
        this.activeRow.fields.set(name, [...existing, decoded]);
      }
      this.activeField = undefined;
    }
    if (
      this.activeRow &&
      depth === this.activeRow.depth &&
      ((this.activeRow.type === 'substance' && name === 'STOF') ||
        (this.activeRow.type === 'interaction' && name === 'INTERAKTION') ||
        (this.activeRow.type === 'level2' && name === 'NIVEAU2') ||
        (this.activeRow.type === 'level3' && name === 'NIVEAU3') ||
        (this.activeRow.type === 'reference' && name === 'REFERENCE') ||
        (this.activeRow.type === 'referenceLink' &&
          name === 'REFERENCETILKNYTNING') ||
        (this.activeRow.type === 'documentationTerm' &&
          name === 'DOKUMENTATIONSGRAD') ||
        (this.activeRow.type === 'clinicalSignificanceTerm' &&
          name === 'KLINISKBETYDNING') ||
        (this.activeRow.type === 'recommendationTerm' &&
          name === 'REKOMMANDATION'))
    ) {
      this.finishRow(this.activeRow);
      this.activeRow = undefined;
    }
    this.stack.pop();
  }

  private finishRow(row: RowCapture): void {
    if ([...row.fields.values()].some((values) => values.length > 1))
      this.rowsWithDuplicateCapturedFields += 1;
    switch (row.type) {
      case 'substance':
        trackIdentity(this.substances, firstField(row, 'ID_Stof'));
        break;
      case 'interaction':
        trackIdentity(this.interactions, firstField(row, 'ID_Interaktion'));
        break;
      case 'level2': {
        const record = {
          id: firstField(row, 'ID_Niveau2'),
          interactionId: firstField(row, 'ID_Interaktion'),
        };
        trackIdentity(this.level2, record.id);
        this.level2Rows.push(record);
        break;
      }
      case 'level3': {
        const source1 = firstField(row, 'ID_Stof1');
        const source2 = firstField(row, 'ID_Stof2');
        const record = {
          id: firstField(row, 'ID_Niveau3'),
          level2Id: firstField(row, 'ID_Niveau2'),
          documentationCode: firstField(row, 'ID_Dokumentationsgrad'),
          clinicalSignificanceCode: firstField(row, 'ID_KliniskBetydning'),
          recommendationCode: firstField(row, 'ID_Rekommandation'),
          textTupleHash: hashTextTuple(
            firstField(row, 'Tekst'),
            firstField(row, 'Rekommandationstekst'),
          ),
          recommendationTextMissing: !present(
            firstField(row, 'Rekommandationstekst'),
          ),
          source1,
          source2,
          hasLifecycleField: [...row.fieldNames].some((field) =>
            LIFECYCLE_FIELD_PATTERN.test(field),
          ),
        };
        trackIdentity(this.level3, record.id);
        this.level3Rows.push(record);
        break;
      }
      case 'reference': {
        const record = {
          id: firstField(row, 'ID_Reference'),
          abstractNonempty: present(firstField(row, 'Abstract_Summary')),
        };
        trackIdentity(this.references, record.id);
        this.referenceRows.push(record);
        break;
      }
      case 'referenceLink':
        this.referenceLinkRows.push({
          interactionId: firstField(row, 'ID_Interaktion'),
          referenceId: firstField(row, 'ID_Reference'),
        });
        break;
      case 'documentationTerm':
        trackIdentity(
          this.documentationTerms,
          firstField(row, 'ID_Dokumentationsgrad'),
        );
        break;
      case 'clinicalSignificanceTerm':
        trackIdentity(
          this.clinicalSignificanceTerms,
          firstField(row, 'ID_KliniskBetydning'),
        );
        break;
      case 'recommendationTerm':
        trackIdentity(
          this.recommendationTerms,
          firstField(row, 'ID_Rekommandation'),
        );
        break;
    }
  }

  private computeJoins(): PidbV3PreflightReport['joins'] {
    let missingSubstance = 0;
    let unknownSubstance = 0;
    let missingLevel2 = 0;
    let unknownLevel2 = 0;
    for (const row of this.level3Rows) {
      if (!present(row.source1) || !present(row.source2)) missingSubstance += 1;
      else if (
        !this.substances.ids.has(row.source1) ||
        !this.substances.ids.has(row.source2)
      )
        unknownSubstance += 1;
      if (!present(row.level2Id)) missingLevel2 += 1;
      else if (!this.level2.ids.has(row.level2Id)) unknownLevel2 += 1;
    }
    let missingInteraction = 0;
    let unknownInteraction = 0;
    for (const row of this.level2Rows) {
      if (!present(row.interactionId)) missingInteraction += 1;
      else if (!this.interactions.ids.has(row.interactionId))
        unknownInteraction += 1;
    }
    let missingLinkInteraction = 0;
    let unknownLinkInteraction = 0;
    let missingReference = 0;
    let unknownReference = 0;
    for (const row of this.referenceLinkRows) {
      if (!present(row.interactionId)) missingLinkInteraction += 1;
      else if (!this.interactions.ids.has(row.interactionId))
        unknownLinkInteraction += 1;
      if (!present(row.referenceId)) missingReference += 1;
      else if (!this.references.ids.has(row.referenceId)) unknownReference += 1;
    }
    return {
      level3RowsWithMissingSubstanceReference: missingSubstance,
      level3RowsWithUnknownSubstanceReference: unknownSubstance,
      level3RowsWithMissingLevel2Reference: missingLevel2,
      level3RowsWithUnknownLevel2Reference: unknownLevel2,
      level2RowsWithMissingInteractionReference: missingInteraction,
      level2RowsWithUnknownInteractionReference: unknownInteraction,
      referenceLinksWithMissingInteractionReference: missingLinkInteraction,
      referenceLinksWithUnknownInteractionReference: unknownLinkInteraction,
      referenceLinksWithMissingReference: missingReference,
      referenceLinksWithUnknownReference: unknownReference,
    };
  }

  private computeVocabularies(): PidbV3PreflightReport['vocabularies'] {
    let missingDocumentation = 0;
    let unknownDocumentation = 0;
    let missingClinical = 0;
    let unknownClinical = 0;
    let missingRecommendation = 0;
    let unknownRecommendation = 0;
    for (const row of this.level3Rows) {
      if (!present(row.documentationCode)) missingDocumentation += 1;
      else if (!this.documentationTerms.ids.has(row.documentationCode))
        unknownDocumentation += 1;
      if (!present(row.clinicalSignificanceCode)) missingClinical += 1;
      else if (
        !this.clinicalSignificanceTerms.ids.has(row.clinicalSignificanceCode)
      )
        unknownClinical += 1;
      if (!present(row.recommendationCode)) missingRecommendation += 1;
      else if (!this.recommendationTerms.ids.has(row.recommendationCode))
        unknownRecommendation += 1;
    }
    return {
      level3RowsWithMissingDocumentationCode: missingDocumentation,
      level3RowsWithUnknownDocumentationCode: unknownDocumentation,
      level3RowsWithMissingClinicalSignificanceCode: missingClinical,
      level3RowsWithUnknownClinicalSignificanceCode: unknownClinical,
      level3RowsWithMissingRecommendationCode: missingRecommendation,
      level3RowsWithUnknownRecommendationCode: unknownRecommendation,
    };
  }

  private computePairAnalysis(): PidbV3PreflightReport['pairAnalysis'] {
    const groups = new Map<string, Level3Row[]>();
    let excluded = 0;
    for (const row of this.level3Rows) {
      if (
        !present(row.source1) ||
        !present(row.source2) ||
        row.source1 === row.source2
      ) {
        excluded += 1;
        continue;
      }
      const key = [row.source1, row.source2].sort().join('\u001f');
      const existing = groups.get(key) ?? [];
      existing.push(row);
      groups.set(key, existing);
    }
    let duplicateGroups = 0;
    let rowsInDuplicateGroups = 0;
    let maxRows = 0;
    let distinctParents = 0;
    let bothOrientations = 0;
    let differingRecommendation = 0;
    let differingTuple = 0;
    let differingText = 0;
    for (const rows of groups.values()) {
      maxRows = Math.max(maxRows, rows.length);
      if (rows.length < 2) continue;
      duplicateGroups += 1;
      rowsInDuplicateGroups += rows.length;
      if (new Set(rows.map((row) => row.level2Id)).size > 1)
        distinctParents += 1;
      if (
        new Set(rows.map((row) => `${row.source1}\u001f${row.source2}`)).size >
        1
      )
        bothOrientations += 1;
      if (new Set(rows.map((row) => row.recommendationCode)).size > 1)
        differingRecommendation += 1;
      if (
        new Set(
          rows.map((row) =>
            [
              row.documentationCode,
              row.clinicalSignificanceCode,
              row.recommendationCode,
            ].join('\u001f'),
          ),
        ).size > 1
      )
        differingTuple += 1;
      if (new Set(rows.map((row) => row.textTupleHash)).size > 1)
        differingText += 1;
    }
    return {
      uniqueUnorderedSubstancePairs: groups.size,
      rowsExcludedFromPairAnalysis: excluded,
      duplicatePairGroups: duplicateGroups,
      rowsInDuplicatePairGroups: rowsInDuplicateGroups,
      maxRowsInPairGroup: maxRows,
      duplicatePairGroupsPendingClinicalContext: duplicateGroups,
      groupsWithDistinctLevel2Parents: distinctParents,
      groupsWithBothSourceOrientations: bothOrientations,
      groupsWithDifferingRecommendationCode: differingRecommendation,
      groupsWithDifferingDocumentationSignificanceRecommendationTuple:
        differingTuple,
      groupsWithDifferingText: differingText,
    };
  }

  private computeContentGaps(): PidbV3PreflightReport['contentGaps'] {
    return {
      level3RowsWithMissingRecommendationText: this.level3Rows.filter(
        (row) => row.recommendationTextMissing,
      ).length,
      referenceRowsWithNonemptyAbstract: this.referenceRows.filter(
        (row) => row.abstractNonempty,
      ).length,
      level3RowsWithExplicitLifecycleOrStatusField: this.level3Rows.filter(
        (row) => row.hasLifecycleField,
      ).length,
    };
  }

  private buildIssues(
    documentedMissing: number,
    joins: PidbV3PreflightReport['joins'],
    vocabularies: PidbV3PreflightReport['vocabularies'],
    pairAnalysis: PidbV3PreflightReport['pairAnalysis'],
    contentGaps: PidbV3PreflightReport['contentGaps'],
  ): PidbV3PreflightReport['issues'] {
    return [
      ...this.buildStructureIssues(documentedMissing),
      ...this.buildReferenceIntegrityIssues(joins, vocabularies),
      ...this.buildPairAndGapIssues(pairAnalysis, contentGaps),
    ];
  }

  private buildStructureIssues(
    documentedMissing: number,
  ): PidbV3PreflightReport['issues'] {
    const issues: PidbV3PreflightReport['issues'][number][] = [];
    if (this.rootUndeclaredAttributes.length > 0)
      issues.push({
        code: 'legacy-xsd-undeclared-root-attribute',
        severity: 'compatibility',
        count: this.rootUndeclaredAttributes.length,
        detail:
          'One or more root attributes are not declared by the 2015 V3P XSD reference; input is not modified',
      });
    if (documentedMissing > 0)
      issues.push({
        code: 'documented-top-level-section-missing',
        severity: 'integrity',
        count: documentedMissing,
        detail:
          'One or more documented top-level production sections are absent',
      });
    if (this.unexpectedTopLevelSections > 0)
      issues.push({
        code: 'unexpected-top-level-section',
        severity: 'integrity',
        count: this.unexpectedTopLevelSections,
        detail:
          'One or more top-level sections are outside the documented production shape',
      });
    if (this.duplicateTopLevelSections > 0)
      issues.push({
        code: 'duplicate-top-level-section',
        severity: 'integrity',
        count: this.duplicateTopLevelSections,
        detail: 'One or more documented top-level sections are repeated',
      });
    if (this.rowsWithDuplicateCapturedFields > 0)
      issues.push({
        code: 'duplicate-captured-row-field',
        severity: 'integrity',
        count: this.rowsWithDuplicateCapturedFields,
        detail:
          'One or more rows repeat a captured field; the first value is used only for aggregate diagnostics',
      });
    if (this.unexpectedRowsInAnalyzedSections > 0)
      issues.push({
        code: 'unexpected-row-shape',
        severity: 'integrity',
        count: this.unexpectedRowsInAnalyzedSections,
        detail:
          'One or more direct rows in analyzed sections do not match the documented row shape and are excluded from row diagnostics',
      });
    if (this.scalarFieldsWithNestedMarkup > 0)
      issues.push({
        code: 'nested-markup-in-scalar-field',
        severity: 'integrity',
        count: this.scalarFieldsWithNestedMarkup,
        detail:
          'One or more scalar identity or code fields contain nested markup; affected scalar values are treated as missing',
      });
    const duplicateIdentityRows =
      this.substances.duplicateIdRows +
      this.interactions.duplicateIdRows +
      this.level2.duplicateIdRows +
      this.level3.duplicateIdRows +
      this.references.duplicateIdRows +
      this.documentationTerms.duplicateIdRows +
      this.clinicalSignificanceTerms.duplicateIdRows +
      this.recommendationTerms.duplicateIdRows;
    if (duplicateIdentityRows > 0)
      issues.push({
        code: 'duplicate-source-identity',
        severity: 'integrity',
        count: duplicateIdentityRows,
        detail:
          'One or more row identities are repeated; duplicate rows remain counted and unresolved',
      });
    const missingIdentityRows =
      this.substances.missingIdRows +
      this.interactions.missingIdRows +
      this.level2.missingIdRows +
      this.level3.missingIdRows +
      this.references.missingIdRows +
      this.documentationTerms.missingIdRows +
      this.clinicalSignificanceTerms.missingIdRows +
      this.recommendationTerms.missingIdRows;
    if (missingIdentityRows > 0)
      issues.push({
        code: 'missing-source-identity',
        severity: 'integrity',
        count: missingIdentityRows,
        detail:
          'One or more row or vocabulary identities are blank or absent; affected identities remain unresolved',
      });
    return issues;
  }

  private buildReferenceIntegrityIssues(
    joins: PidbV3PreflightReport['joins'],
    vocabularies: PidbV3PreflightReport['vocabularies'],
  ): PidbV3PreflightReport['issues'] {
    const issues: PidbV3PreflightReport['issues'][number][] = [];
    const joinIssueCount =
      joins.level3RowsWithMissingSubstanceReference +
      joins.level3RowsWithUnknownSubstanceReference +
      joins.level3RowsWithMissingLevel2Reference +
      joins.level3RowsWithUnknownLevel2Reference +
      joins.level2RowsWithMissingInteractionReference +
      joins.level2RowsWithUnknownInteractionReference +
      joins.referenceLinksWithMissingInteractionReference +
      joins.referenceLinksWithUnknownInteractionReference +
      joins.referenceLinksWithMissingReference +
      joins.referenceLinksWithUnknownReference;
    if (joinIssueCount > 0)
      issues.push({
        code: 'unresolved-structural-join',
        severity: 'integrity',
        count: joinIssueCount,
        detail:
          'One or more substance, level-2, interaction or reference joins are missing or unknown',
      });
    const vocabularyIssueCount =
      vocabularies.level3RowsWithMissingDocumentationCode +
      vocabularies.level3RowsWithUnknownDocumentationCode +
      vocabularies.level3RowsWithMissingClinicalSignificanceCode +
      vocabularies.level3RowsWithUnknownClinicalSignificanceCode +
      vocabularies.level3RowsWithMissingRecommendationCode +
      vocabularies.level3RowsWithUnknownRecommendationCode;
    if (vocabularyIssueCount > 0)
      issues.push({
        code: 'unresolved-vocabulary-code',
        severity: 'integrity',
        count: vocabularyIssueCount,
        detail:
          'One or more documentation, significance or recommendation codes are missing or unknown',
      });
    return issues;
  }

  private buildPairAndGapIssues(
    pairAnalysis: PidbV3PreflightReport['pairAnalysis'],
    contentGaps: PidbV3PreflightReport['contentGaps'],
  ): PidbV3PreflightReport['issues'] {
    const issues: PidbV3PreflightReport['issues'][number][] = [];
    if (pairAnalysis.duplicatePairGroups > 0)
      issues.push({
        code: 'duplicate-unordered-substance-pair-groups',
        severity: 'integrity',
        count: pairAnalysis.duplicatePairGroups,
        detail:
          'Multiple rows share one unordered substance pair; all rows remain unresolved pending clinical context',
      });
    if (contentGaps.level3RowsWithMissingRecommendationText > 0)
      issues.push({
        code: 'missing-recommendation-text',
        severity: 'integrity',
        count: contentGaps.level3RowsWithMissingRecommendationText,
        detail:
          'One or more exact rows have missing or whitespace-only recommendation text',
      });
    const lifecycleUnavailable =
      this.level3Rows.length -
      contentGaps.level3RowsWithExplicitLifecycleOrStatusField;
    if (lifecycleUnavailable > 0)
      issues.push({
        code: 'explicit-lifecycle-unavailable',
        severity: 'limitation',
        count: lifecycleUnavailable,
        detail:
          'No explicit row lifecycle/status field was identified; lifecycle semantics remain unavailable',
      });
    return issues;
  }
}
