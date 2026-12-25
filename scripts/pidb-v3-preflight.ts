import { createHash } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_MAX_FILE_BYTES = 128 * 1024 * 1024;
const DEFAULT_MAX_ELEMENTS = 2_000_000;
const DEFAULT_MAX_DEPTH = 64;
const DEFAULT_MAX_FIELD_CHARACTERS = 1024 * 1024;
const MAX_TAG_CHARACTERS = 64 * 1024;
const MAX_ATTRIBUTES_PER_ELEMENT = 32;
const MAX_ENTITY_REFERENCE_CHARACTERS = 32;

const REPORT_VERSION = 'pidb-v3-preflight-report-v1';

const TOP_LEVEL_SECTIONS = [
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

type TopLevelSection = (typeof TOP_LEVEL_SECTIONS)[number];

type RowType =
  | 'substance'
  | 'interaction'
  | 'level2'
  | 'level3'
  | 'reference'
  | 'referenceLink'
  | 'documentationTerm'
  | 'clinicalSignificanceTerm'
  | 'recommendationTerm';

const ROW_TYPES = new Map<string, RowType>([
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

const CAPTURE_FIELDS: Readonly<Record<RowType, ReadonlySet<string>>> = {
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

const LIFECYCLE_FIELD_PATTERN =
  /^(?:status|lifecycle|recordstatus|withdrawn|superseded)$/i;

export interface PidbV3PreflightOptions {
  readonly maxFileBytes?: number;
  readonly maxElements?: number;
  readonly maxDepth?: number;
  readonly maxFieldCharacters?: number;
  readonly expectedBytes?: number;
  readonly expectedSha256?: string;
}

interface IdentitySummary {
  rows: number;
  uniqueIds: number;
  duplicateIdRows: number;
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

export class PidbV3PreflightError extends Error {
  readonly code: string;

  constructor(code: string, detail: string) {
    super(detail);
    this.name = 'PidbV3PreflightError';
    this.code = code;
  }
}

function fail(code: string, detail: string): never {
  throw new PidbV3PreflightError(code, detail);
}

function isXmlWhitespace(value: string): boolean {
  return value === ' ' || value === '\t' || value === '\n' || value === '\r';
}

function validateXmlCharacters(value: string): void {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined || !validXmlCodePoint(codePoint))
      fail(
        'malformed-xml',
        'XML contains a character outside the XML 1.0 range',
      );
  }
}

function validXmlCodePoint(codePoint: number): boolean {
  return (
    codePoint === 0x9 ||
    codePoint === 0xa ||
    codePoint === 0xd ||
    (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
    (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
    (codePoint >= 0x10000 && codePoint <= 0x10ffff)
  );
}

function validateEntityBody(body: string): void {
  if (
    body === 'amp' ||
    body === 'lt' ||
    body === 'gt' ||
    body === 'quot' ||
    body === 'apos'
  )
    return;
  if (/^#x[0-9a-fA-F]+$/u.test(body) || /^#[0-9]+$/u.test(body)) {
    const codePoint = body.startsWith('#x')
      ? Number.parseInt(body.slice(2), 16)
      : Number.parseInt(body.slice(1), 10);
    if (validXmlCodePoint(codePoint)) return;
  }
  fail(
    'malformed-entity',
    'XML contains an unknown or unsafe entity reference',
  );
}

function validateEntities(value: string): void {
  let cursor = 0;
  for (;;) {
    const ampersand = value.indexOf('&', cursor);
    if (ampersand === -1) return;
    const semicolon = value.indexOf(';', ampersand + 1);
    const nextAmpersand = value.indexOf('&', ampersand + 1);
    if (
      semicolon === -1 ||
      (nextAmpersand !== -1 && nextAmpersand < semicolon) ||
      semicolon === ampersand + 1 ||
      semicolon - ampersand - 1 > MAX_ENTITY_REFERENCE_CHARACTERS
    )
      fail('malformed-entity', 'XML contains a malformed entity reference');
    validateEntityBody(value.slice(ampersand + 1, semicolon));
    cursor = semicolon + 1;
  }
}

function decodeXmlEntities(value: string): string {
  validateEntities(value);
  const decoded = value.replace(/&([^;]{1,32});/gu, (_match, body: string) => {
    if (body === 'amp') return '&';
    if (body === 'lt') return '<';
    if (body === 'gt') return '>';
    if (body === 'quot') return '"';
    if (body === 'apos') return "'";
    const codePoint = body.startsWith('#x')
      ? Number.parseInt(body.slice(2), 16)
      : Number.parseInt(body.slice(1), 10);
    return String.fromCodePoint(codePoint);
  });
  validateXmlCharacters(decoded);
  return decoded;
}

class StreamingEntityValidator {
  private pending = '';

  write(value: string): void {
    const combined = this.pending + value;
    this.pending = '';
    let cursor = 0;
    for (;;) {
      const ampersand = combined.indexOf('&', cursor);
      if (ampersand === -1) return;
      const semicolon = combined.indexOf(';', ampersand + 1);
      if (semicolon === -1) {
        if (
          combined.length - ampersand <=
          MAX_ENTITY_REFERENCE_CHARACTERS + 1
        ) {
          this.pending = combined.slice(ampersand);
          return;
        }
        fail('malformed-entity', 'XML contains a malformed entity reference');
      }
      validateEntityBody(combined.slice(ampersand + 1, semicolon));
      cursor = semicolon + 1;
    }
  }

  boundary(): void {
    if (this.pending.length > 0)
      fail('malformed-entity', 'XML entity reference crosses markup');
  }

  finish(): void {
    if (this.pending.length > 0)
      fail('malformed-entity', 'XML ends inside an entity reference');
  }
}

type XmlEvent =
  | {
      readonly type: 'start';
      readonly name: string;
      readonly attributes: ReadonlyMap<string, string>;
    }
  | { readonly type: 'end'; readonly name: string }
  | { readonly type: 'text'; readonly value: string };

interface XmlParserLimits {
  readonly maxElements: number;
  readonly maxDepth: number;
}

function readXmlName(
  source: string,
  start: number,
): { readonly name: string; readonly end: number } {
  let end = start;
  while (end < source.length && /[A-Za-z0-9_.-]/u.test(source[end] ?? ''))
    end += 1;
  if (end === start || !/[A-Za-z_]/u.test(source[start] ?? ''))
    fail('malformed-xml', 'XML element or attribute name is invalid');
  return { name: source.slice(start, end), end };
}

function skipXmlWhitespace(source: string, start: number): number {
  let cursor = start;
  while (cursor < source.length && isXmlWhitespace(source[cursor] ?? ''))
    cursor += 1;
  return cursor;
}

function parseStartTag(source: string): {
  readonly name: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly selfClosing: boolean;
} {
  const parsedName = readXmlName(source, 0);
  let cursor = parsedName.end;
  const attributes = new Map<string, string>();
  let selfClosing = false;
  for (;;) {
    const beforeWhitespace = cursor;
    cursor = skipXmlWhitespace(source, cursor);
    const hadWhitespace = cursor !== beforeWhitespace;
    if (cursor >= source.length) break;
    if (source[cursor] === '/') {
      if (cursor !== source.length - 1)
        fail('malformed-xml', 'XML self-closing tag is malformed');
      selfClosing = true;
      cursor += 1;
      break;
    }
    if (!hadWhitespace)
      fail('malformed-xml', 'XML attributes must be separated by whitespace');
    const attributeName = readXmlName(source, cursor);
    cursor = skipXmlWhitespace(source, attributeName.end);
    if (source[cursor] !== '=')
      fail('malformed-xml', 'XML attribute is missing =');
    cursor = skipXmlWhitespace(source, cursor + 1);
    const quote = source[cursor];
    if (quote !== '"' && quote !== "'")
      fail('malformed-xml', 'XML attribute value is not quoted');
    const endQuote = source.indexOf(quote, cursor + 1);
    if (endQuote === -1)
      fail('malformed-xml', 'XML attribute value is unterminated');
    const rawValue = source.slice(cursor + 1, endQuote);
    if (rawValue.includes('<'))
      fail('malformed-xml', 'XML attribute value contains <');
    validateXmlCharacters(rawValue);
    if (attributes.has(attributeName.name))
      fail('malformed-xml', 'XML attribute is duplicated');
    if (attributes.size >= MAX_ATTRIBUTES_PER_ELEMENT)
      fail('input-too-large', 'XML element exceeds the attribute bound');
    attributes.set(attributeName.name, decodeXmlEntities(rawValue));
    cursor = endQuote + 1;
  }
  if (cursor !== source.length)
    fail('malformed-xml', 'XML start tag is malformed');
  return {
    name: parsedName.name,
    attributes,
    selfClosing,
  };
}

function parseEndTag(source: string): string {
  const parsedName = readXmlName(source, 0);
  const end = skipXmlWhitespace(source, parsedName.end);
  if (end !== source.length) fail('malformed-xml', 'XML end tag is malformed');
  return parsedName.name;
}

class SafeXmlEventParser {
  private buffer = '';
  private readonly stack: string[] = [];
  private readonly entityValidator = new StreamingEntityValidator();
  private textTail = '';
  private rootSeen = false;
  private rootClosed = false;
  private elementCount = 0;
  private firstFeed = true;
  private xmlDeclarationAllowed = true;

  private readonly limits: XmlParserLimits;

  constructor(limits: XmlParserLimits) {
    this.limits = limits;
  }

  feed(value: string): readonly XmlEvent[] {
    if (this.firstFeed) {
      this.firstFeed = false;
      if (value.startsWith('\ufeff')) value = value.slice(1);
    }
    return this.consume(value, false);
  }

  finish(): readonly XmlEvent[] {
    const events = this.consume('', true);
    this.entityValidator.finish();
    if (this.stack.length !== 0 || !this.rootSeen)
      fail('malformed-xml', 'XML document is incomplete');
    return events;
  }

  private consume(value: string, final: boolean): readonly XmlEvent[] {
    this.buffer += value;
    const events: XmlEvent[] = [];
    let cursor = 0;
    let incomplete = false;
    while (cursor < this.buffer.length) {
      const rest = this.buffer.slice(cursor);
      if (!rest.startsWith('<')) {
        const nextMarkup = rest.indexOf('<');
        const end = nextMarkup === -1 ? rest.length : nextMarkup;
        if (end > 0) this.pushText(events, rest.slice(0, end), true);
        cursor += end;
        continue;
      }

      this.entityValidator.boundary();
      this.textTail = '';

      if (rest.startsWith('<!--')) {
        const end = rest.indexOf('-->', 4);
        if (end === -1) {
          incomplete = true;
          break;
        }
        if (end + 3 > MAX_TAG_CHARACTERS)
          fail('input-too-large', 'XML comment exceeds the parser bound');
        const comment = rest.slice(4, end);
        validateXmlCharacters(comment);
        if (comment.includes('--'))
          fail('malformed-xml', 'XML comment contains --');
        cursor += end + 3;
        this.xmlDeclarationAllowed = false;
        continue;
      }

      if (rest.startsWith('<![CDATA[')) {
        const end = rest.indexOf(']]>', 9);
        if (end === -1) {
          incomplete = true;
          break;
        }
        if (end + 3 > MAX_TAG_CHARACTERS)
          fail('input-too-large', 'XML CDATA section exceeds the parser bound');
        const text = rest.slice(9, end);
        validateXmlCharacters(text);
        this.pushText(events, text, false);
        cursor += end + 3;
        this.xmlDeclarationAllowed = false;
        continue;
      }

      if (rest.startsWith('<?')) {
        const end = rest.indexOf('?>', 2);
        if (end === -1) {
          incomplete = true;
          break;
        }
        const instruction = rest.slice(2, end);
        if (
          this.xmlDeclarationAllowed &&
          /^xml\s/u.test(instruction) &&
          !/^xml\s+version\s*=\s*["']1\.0["'](?:\s+encoding\s*=\s*["'][A-Za-z][A-Za-z0-9._-]*["'])?(?:\s+standalone\s*=\s*["'](?:yes|no)["'])?\s*$/u.test(
            instruction,
          )
        )
          fail('malformed-xml', 'XML declaration is malformed');
        if (!(this.xmlDeclarationAllowed && /^xml\s/u.test(instruction)))
          fail(
            'unsupported-xml-construct',
            'XML processing instructions are unsupported',
          );
        this.xmlDeclarationAllowed = false;
        cursor += end + 2;
        continue;
      }

      if (rest.startsWith('<!'))
        fail(
          'unsafe-xml-construct',
          'DTD and entity declarations are rejected',
        );

      const tagEnd = this.findTagEnd(rest);
      if (tagEnd === -1) {
        incomplete = true;
        break;
      }
      if (tagEnd + 1 > MAX_TAG_CHARACTERS)
        fail('input-too-large', 'XML tag exceeds the parser bound');
      const inside = rest.slice(1, tagEnd);
      if (inside.startsWith('/')) {
        const name = parseEndTag(inside.slice(1));
        this.closeElement(events, name);
      } else {
        const parsed = parseStartTag(inside);
        this.openElement(events, parsed.name, parsed.attributes);
        if (parsed.selfClosing) this.closeElement(events, parsed.name);
      }
      this.xmlDeclarationAllowed = false;
      cursor += tagEnd + 1;
    }

    this.buffer = this.buffer.slice(cursor);
    if (final && (incomplete || this.buffer.length > 0))
      fail('malformed-xml', 'XML document ends inside markup');
    return events;
  }

  private findTagEnd(rest: string): number {
    let quote: string | undefined;
    for (let index = 1; index < rest.length; index += 1) {
      const character = rest[index];
      if (quote) {
        if (character === quote) quote = undefined;
      } else if (character === '"' || character === "'") quote = character;
      else if (character === '>') return index;
      if (index > MAX_TAG_CHARACTERS)
        fail('input-too-large', 'XML tag exceeds the parser bound');
    }
    return -1;
  }

  private pushText(events: XmlEvent[], value: string, entities: boolean): void {
    if (value.length === 0) return;
    validateXmlCharacters(value);
    if (entities) {
      const combined = this.textTail + value;
      if (combined.includes(']]>'))
        fail('malformed-xml', 'XML text contains forbidden ]]>');
      this.textTail = combined.slice(-2);
      this.entityValidator.write(value);
    }
    if ((!this.rootSeen || this.rootClosed) && value.trim().length > 0)
      fail('malformed-xml', 'XML text appears outside the root element');
    this.xmlDeclarationAllowed = false;
    events.push({ type: 'text', value });
  }

  private openElement(
    events: XmlEvent[],
    name: string,
    attributes: ReadonlyMap<string, string>,
  ): void {
    if (this.rootClosed)
      fail('malformed-xml', 'XML contains multiple root elements');
    this.rootSeen = true;
    this.elementCount += 1;
    if (this.elementCount > this.limits.maxElements)
      fail('input-too-large', 'XML exceeds the element-count bound');
    this.stack.push(name);
    if (this.stack.length > this.limits.maxDepth)
      fail('input-too-large', 'XML exceeds the depth bound');
    events.push({ type: 'start', name, attributes });
  }

  private closeElement(events: XmlEvent[], name: string): void {
    if (this.stack[this.stack.length - 1] !== name)
      fail('malformed-xml', 'XML end tag does not match its start tag');
    this.stack.pop();
    if (this.stack.length === 0) this.rootClosed = true;
    events.push({ type: 'end', name });
  }
}

interface IdentityTracker {
  rows: number;
  readonly ids: Set<string>;
  duplicateIdRows: number;
}

function identityTracker(): IdentityTracker {
  return { rows: 0, ids: new Set<string>(), duplicateIdRows: 0 };
}

function trackIdentity(tracker: IdentityTracker, id: string): void {
  tracker.rows += 1;
  if (!present(id)) return;
  if (tracker.ids.has(id)) tracker.duplicateIdRows += 1;
  else tracker.ids.add(id);
}

function identitySummary(tracker: IdentityTracker): IdentitySummary {
  return {
    rows: tracker.rows,
    uniqueIds: tracker.ids.size,
    duplicateIdRows: tracker.duplicateIdRows,
  };
}

interface RowCapture {
  readonly type: RowType;
  readonly depth: number;
  readonly fields: Map<string, readonly string[]>;
  readonly fieldNames: Set<string>;
}

interface ActiveFieldCapture {
  readonly depth: number;
  readonly name: string;
  parts: string[];
  characters: number;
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
  readonly textHash: string;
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

class PidbV3Analyzer {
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
      this.handleText(event.value);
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
      }
    } else if (
      this.activeRow &&
      depth === this.activeRow.depth + 1 &&
      CAPTURE_FIELDS[this.activeRow.type].has(name)
    ) {
      this.activeRow.fieldNames.add(name);
      this.activeField = {
        depth,
        name,
        parts: [],
        characters: 0,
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

  private handleText(value: string): void {
    if (!this.activeField) return;
    this.activeField.characters += value.length;
    if (this.activeField.characters > this.maxFieldCharacters)
      fail('input-too-large', 'XML field exceeds the parser bound');
    this.activeField.parts.push(value);
  }

  private handleEnd(name: string): void {
    const depth = this.stack.length;
    if (
      this.activeField &&
      depth === this.activeField.depth &&
      name === this.activeField.name &&
      this.activeRow
    ) {
      const decoded = decodeXmlEntities(this.activeField.parts.join(''));
      const existing = this.activeRow.fields.get(name) ?? [];
      this.activeRow.fields.set(name, [...existing, decoded]);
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
          textHash: hashText(firstField(row, 'Tekst')),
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
      if (new Set(rows.map((row) => row.textHash)).size > 1) differingText += 1;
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
    const issues: PidbV3PreflightReport['issues'][number][] = [];
    if (this.rootUndeclaredAttributes.length > 0)
      issues.push({
        code: 'legacy-xsd-undeclared-root-attribute',
        severity: 'compatibility',
        count: this.rootUndeclaredAttributes.length,
        detail: `Root attribute(s) ${this.rootUndeclaredAttributes.join(', ')} are not declared by the 2015 V3P XSD reference; input is not modified`,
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

function detectXmlEncoding(bytes: Buffer): string {
  if (
    (bytes[0] === 0xff && bytes[1] === 0xfe) ||
    (bytes[0] === 0xfe && bytes[1] === 0xff)
  )
    fail(
      'unsupported-encoding',
      'UTF-16 XML input is outside this preflight contract',
    );
  const prefix = bytes
    .subarray(0, Math.min(bytes.length, 4096))
    .toString('latin1');
  const match = /^\uFEFF?<\?xml\s+[^?]*?encoding\s*=\s*["']([^"']+)["']/iu.exec(
    prefix,
  );
  const label = (match?.[1] ?? 'utf-8').toLowerCase();
  if (label === 'utf-8' || label === 'utf8') return 'utf-8';
  if (label === 'iso-8859-1' || label === 'latin1') return 'iso-8859-1';
  fail(
    'unsupported-encoding',
    'XML encoding is outside this preflight contract',
  );
}

function decoderFor(encoding: string): {
  readonly write: (chunk: Buffer) => string;
  readonly end: () => string;
} {
  if (encoding === 'iso-8859-1')
    return {
      write: (chunk) => chunk.toString('latin1'),
      end: () => '',
    };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return {
    write: (chunk) => {
      try {
        return decoder.decode(chunk, { stream: true });
      } catch {
        fail(
          'malformed-encoding',
          'XML input is not valid for its declared encoding',
        );
      }
    },
    end: () => {
      try {
        return decoder.decode();
      } catch {
        fail('malformed-encoding', 'XML input ends inside a UTF-8 sequence');
      }
    },
  };
}

function validateExpectedSha256(value: string | undefined): void {
  if (value !== undefined && !/^[0-9a-f]{64}$/u.test(value))
    fail('invalid-local-arguments', 'Expected SHA-256 must be lowercase hex');
}

export async function validatePidbV3PreflightFile(
  filePath: string,
  options: PidbV3PreflightOptions = {},
): Promise<PidbV3PreflightReport> {
  if (!isAbsolute(filePath))
    fail(
      'invalid-local-file',
      'An explicit absolute local file path is required',
    );
  validateExpectedSha256(options.expectedSha256);
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const info = await lstat(filePath).catch(() => {
    fail('invalid-local-file', 'The explicit local input file is unavailable');
  });
  if (!info.isFile() || info.size === 0)
    fail(
      'invalid-local-file',
      'The explicit local input must be a nonempty regular file',
    );
  if (info.size > maxFileBytes)
    fail(
      'input-too-large',
      'The explicit local input exceeds the configured byte bound',
    );
  if (
    options.expectedBytes !== undefined &&
    info.size !== options.expectedBytes
  )
    fail(
      'input-metadata-mismatch',
      'Input byte count does not match expected metadata',
    );

  const parser = new SafeXmlEventParser({
    maxElements: options.maxElements ?? DEFAULT_MAX_ELEMENTS,
    maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
  });
  const analyzer = new PidbV3Analyzer(
    options.maxFieldCharacters ?? DEFAULT_MAX_FIELD_CHARACTERS,
  );
  const hash = createHash('sha256');
  const handle = await open(filePath, 'r');
  try {
    let decoder: ReturnType<typeof decoderFor> | undefined;
    let encoding = '';
    const undecoded: Buffer[] = [];
    let undecodedBytes = 0;
    const decodeAndHandle = (chunk: Buffer) => {
      if (!decoder) return;
      for (const event of parser.feed(decoder.write(chunk)))
        analyzer.handle(event);
    };
    let bytesRead = 0;
    for await (const chunk of handle.createReadStream()) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytesRead += bytes.length;
      if (bytesRead > maxFileBytes)
        fail(
          'input-too-large',
          'The explicit local input exceeds the configured byte bound',
        );
      hash.update(bytes);
      if (!decoder) {
        undecoded.push(bytes);
        undecodedBytes += bytes.length;
        if (undecodedBytes < 1024) continue;
        const initialBytes = Buffer.concat(undecoded);
        encoding = detectXmlEncoding(initialBytes);
        decoder = decoderFor(encoding);
        for (const initial of undecoded) decodeAndHandle(initial);
        undecoded.length = 0;
      } else decodeAndHandle(bytes);
    }
    if (!decoder) {
      const initialBytes = Buffer.concat(undecoded);
      encoding = detectXmlEncoding(initialBytes);
      decoder = decoderFor(encoding);
      for (const initial of undecoded) decodeAndHandle(initial);
    }
    for (const event of parser.feed(decoder.end())) analyzer.handle(event);
    for (const event of parser.finish()) analyzer.handle(event);
    const sha256 = hash.digest('hex');
    if (
      options.expectedSha256 !== undefined &&
      sha256 !== options.expectedSha256
    )
      fail(
        'input-metadata-mismatch',
        'Input SHA-256 does not match expected metadata',
      );
    return analyzer.finish({ sha256, bytes: bytesRead, encoding });
  } finally {
    await handle.close();
  }
}

function parseCliArguments(argv: readonly string[]): {
  readonly filePath: string;
  readonly options: PidbV3PreflightOptions;
} {
  let filePath = '';
  const options: {
    expectedBytes?: number;
    expectedSha256?: string;
  } = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--expected-bytes') {
      const value = argv[index + 1];
      if (!value || !/^[0-9]+$/u.test(value))
        fail(
          'invalid-local-arguments',
          '--expected-bytes requires a nonnegative integer',
        );
      options.expectedBytes = Number(value);
      index += 1;
    } else if (argument === '--expected-sha256') {
      const value = argv[index + 1];
      if (!value)
        fail('invalid-local-arguments', '--expected-sha256 requires a value');
      options.expectedSha256 = value;
      index += 1;
    } else if (argument !== undefined && !argument.startsWith('-') && !filePath)
      filePath = argument;
    else
      fail(
        'invalid-local-arguments',
        'Usage: node scripts/pidb-v3-preflight.ts /absolute/local.xml [--expected-bytes N] [--expected-sha256 HEX]',
      );
  }
  if (!filePath)
    fail(
      'invalid-local-arguments',
      'An explicit absolute local XML file path is required',
    );
  return { filePath, options };
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const { filePath, options } = parseCliArguments(process.argv.slice(2));
    const report = await validatePidbV3PreflightFile(filePath, options);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    if (error instanceof PidbV3PreflightError) {
      console.error(
        JSON.stringify({
          status: 'failed',
          code: error.code,
          detail: error.message,
        }),
      );
    } else {
      console.error(
        JSON.stringify({ status: 'failed', code: 'local-io-error' }),
      );
    }
    process.exitCode = 1;
  }
}
