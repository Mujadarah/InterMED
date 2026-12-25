import {
  canonicalPair,
  deriveStableId,
  evaluateSourcePermission,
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
  type ProviderRightsStatus,
  type SourcePermissionDecision,
  type SourcePermissionRecord,
  type SourceUse,
} from '@intermed/domain';

/**
 * Synthetic-only adapter contract informed by the public 2015 PIDB V3P XSD.
 *
 * This module does not assert compatibility with the current Danish production
 * feed and cannot ingest it safely: the synthetic root name, contract version
 * and fixture metadata are mandatory. It performs no network or file I/O.
 */
export const PIDB_SYNTHETIC_ROOT_NAME = 'INTERMED-SYNTHETIC-PIDB';
export const PIDB_SYNTHETIC_ADAPTER_VERSION =
  'synthetic-pidb-v3p-reference-fixture-v1';
export const PIDB_SYNTHETIC_PROVIDER_ID = 'synthetic-pidb-xml-adapter';
export const PIDB_SYNTHETIC_SOURCE_KEY =
  'danish-medicines-agency.interaktionsdatabasen';

const DEFAULT_MAX_BYTES = 64 * 1024;
const DEFAULT_MAX_ELEMENTS = 4_000;
const DEFAULT_MAX_DEPTH = 32;
const ID_SEPARATOR = '\u001f';

export type PidbSyntheticXmlErrorCode =
  | 'oversized-input'
  | 'malformed-xml'
  | 'unsafe-xml'
  | 'unsupported-xml'
  | 'wrong-root'
  | 'missing-metadata'
  | 'incompatible-metadata'
  | 'invalid-metadata'
  | 'duplicate-xml-element'
  | 'duplicate-source-id';

export type PidbSyntheticAdapterErrorCode =
  | 'invalid-metadata'
  | 'invalid-crosswalk'
  | 'duplicate-crosswalk-entry'
  | 'ambiguous-crosswalk-target'
  | 'conflicting-source-record';

export type PidbSyntheticAdaptErrorCode =
  PidbSyntheticXmlErrorCode | PidbSyntheticAdapterErrorCode;

export interface PidbSyntheticXmlLimits {
  readonly maxBytes?: number;
  readonly maxElements?: number;
  readonly maxDepth?: number;
}

export interface PidbSyntheticMetadata {
  readonly rootName: string;
  readonly contractVersion: string;
  readonly contentVersion: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface PidbSyntheticSubstance {
  readonly id: string | undefined;
  readonly typeId: string | undefined;
  readonly name: string | undefined;
  readonly sorting: string | undefined;
  readonly textXml: string | undefined;
  readonly dose: string | undefined;
  readonly metabolism: string | undefined;
}

export interface PidbSyntheticGroup {
  readonly id: string | undefined;
  readonly name: string | undefined;
}

export interface PidbSyntheticGroupMembership {
  readonly id: string | undefined;
  readonly substanceId: string | undefined;
  readonly groupId: string | undefined;
}

export interface PidbSyntheticInteractionMetadata {
  readonly interactionId: string | undefined;
  readonly editingDate: string | undefined;
  readonly literatureDate: string | undefined;
  readonly number: string | undefined;
}

export interface PidbSyntheticGroupInteractionLink {
  readonly id: string | undefined;
  readonly interactionId: string | undefined;
  readonly groupId: string | undefined;
  readonly group1Sort: string | undefined;
  readonly group2Sort: string | undefined;
  readonly sortingGroup1: string | undefined;
  readonly sortingGroup2: string | undefined;
}

export interface PidbSyntheticLevel2Record {
  readonly level2Id: string | undefined;
  readonly versionDate: string | undefined;
  readonly interactionId: string | undefined;
  readonly literatureReview: string | undefined;
  readonly classEffect: string | undefined;
}

export interface PidbSyntheticExactRecord {
  readonly level2Id: string | undefined;
  readonly level3Id: string | undefined;
  readonly documentationCode: string | undefined;
  readonly significanceCode: string | undefined;
  readonly recommendationCode: string | undefined;
  readonly text: string | undefined;
  readonly recommendationText: string | undefined;
  readonly sourceIngredientId1: string | undefined;
  readonly sourceIngredientId2: string | undefined;
  readonly syntheticRecordStatus: string | undefined;
}

export interface PidbSyntheticReference {
  readonly referenceId: string | undefined;
  readonly referenceTypeCode: string | undefined;
  readonly managerNumber: string | undefined;
  readonly authorAbbreviation: string | undefined;
  readonly abstractSummary: string | undefined;
}

export interface PidbSyntheticReferenceLink {
  readonly id: string | undefined;
  readonly interactionId: string | undefined;
  readonly referenceId: string | undefined;
}

export interface PidbSyntheticDictionaryEntry {
  readonly code: string | undefined;
  readonly abbreviation: string | undefined;
  readonly name: string | undefined;
  readonly text: string | undefined;
  readonly sortingNumber: string | undefined;
}

export interface PidbSyntheticXmlDocument {
  readonly metadata: PidbSyntheticMetadata;
  readonly substances: readonly PidbSyntheticSubstance[];
  readonly groups: readonly PidbSyntheticGroup[];
  readonly groupMemberships: readonly PidbSyntheticGroupMembership[];
  readonly interactions: readonly PidbSyntheticInteractionMetadata[];
  readonly groupInteractionLinks: readonly PidbSyntheticGroupInteractionLink[];
  readonly level2Records: readonly PidbSyntheticLevel2Record[];
  readonly exactRecords: readonly PidbSyntheticExactRecord[];
  readonly references: readonly PidbSyntheticReference[];
  readonly referenceLinks: readonly PidbSyntheticReferenceLink[];
  readonly significanceEntries: readonly PidbSyntheticDictionaryEntry[];
  readonly documentationEntries: readonly PidbSyntheticDictionaryEntry[];
  readonly recommendationEntries: readonly PidbSyntheticDictionaryEntry[];
}

export type PidbSyntheticXmlParseResult =
  | { readonly ok: true; readonly xmlDocument: PidbSyntheticXmlDocument }
  | {
      readonly ok: false;
      readonly code: PidbSyntheticXmlErrorCode;
      readonly detail: string;
    };

export interface PidbSyntheticCrosswalkEntry {
  readonly sourceIngredientId: string;
  readonly canonicalIngredientId: ActiveIngredientId;
}

export interface PidbSyntheticCrosswalk {
  readonly mappingVersion: string;
  readonly entries: readonly PidbSyntheticCrosswalkEntry[];
}

export interface PidbSyntheticAdapterOptions {
  readonly now: string;
  readonly crosswalk: PidbSyntheticCrosswalk;
  readonly permissionRecord?: SourcePermissionRecord | null;
  readonly permissionUse?: SourceUse;
}

export type PidbSyntheticAdapterIssueCode =
  | 'missing-required-field'
  | 'unknown-source-ingredient'
  | 'unmapped-source-ingredient'
  | 'same-canonical-ingredient'
  | 'unknown-significance-code'
  | 'unknown-documentation-code'
  | 'unknown-recommendation-code'
  | 'unknown-record-status'
  | 'unknown-reference'
  | 'unknown-interaction-parent'
  | 'stale-fixture';

export interface PidbSyntheticAdapterIssue {
  readonly code: PidbSyntheticAdapterIssueCode;
  readonly detail: string;
  readonly recordId?: string;
  readonly value?: string;
}

export type PidbSyntheticUnresolvedReason =
  | 'missing-required-field'
  | 'unknown-source-ingredient'
  | 'unmapped-source-ingredient'
  | 'same-canonical-ingredient'
  | 'unknown-record-status'
  | 'unknown-interaction-parent';

export interface PidbSyntheticUnresolvedRecord {
  readonly level3Id: string | undefined;
  readonly sourceIngredientId1: string | undefined;
  readonly sourceIngredientId2: string | undefined;
  readonly reason: PidbSyntheticUnresolvedReason;
}

export interface PidbSyntheticAdaptedExactSourceRecord {
  readonly level3Id: string;
  readonly interactionId: string;
  readonly sourceIngredientIds: readonly [string, string];
  readonly canonicalPair: CanonicalIngredientPair;
  /** XML order is preserved for audit only; no clinical direction is inferred. */
  readonly orientation: 'xml-order-only-no-clinical-direction-inferred';
}

export interface PidbSyntheticClassEffect {
  readonly interactionId: string;
  readonly level2Id: string;
  readonly literatureReview: string | undefined;
  readonly classEffect: string | undefined;
  readonly groupIds: readonly string[];
}

export interface PidbSyntheticAdaptedDataset {
  readonly metadata: PidbSyntheticMetadata;
  readonly sourceId: DataSourceId;
  readonly datasetVersionId: DatasetVersionId;
  readonly descriptor: ProviderDescriptor;
  readonly rightsDecision: SourcePermissionDecision;
  readonly crosswalkVersion: string;
  readonly generatedAt: string;
  readonly stale: boolean;
  readonly validityState: 'current' | 'not-yet-valid' | 'expired';
  readonly interactions: readonly DrugInteraction[];
  readonly evidence: readonly InteractionEvidence[];
  readonly exactSourceRecords: readonly PidbSyntheticAdaptedExactSourceRecord[];
  readonly classEffects: readonly PidbSyntheticClassEffect[];
  readonly crosswalkEntries: readonly PidbSyntheticCrosswalkEntry[];
  readonly groupMemberships: readonly PidbSyntheticGroupMembership[];
  readonly unresolvedRecords: readonly PidbSyntheticUnresolvedRecord[];
  readonly issues: readonly PidbSyntheticAdapterIssue[];
}

export type PidbSyntheticAdaptResult =
  | { readonly ok: true; readonly value: PidbSyntheticAdaptedDataset }
  | {
      readonly ok: false;
      readonly code: PidbSyntheticAdapterErrorCode;
      readonly detail: string;
      readonly issues: readonly PidbSyntheticAdapterIssue[];
    };

export type PidbSyntheticXmlAdaptResult =
  | { readonly ok: true; readonly value: PidbSyntheticAdaptedDataset }
  | {
      readonly ok: false;
      readonly code: PidbSyntheticAdaptErrorCode;
      readonly detail: string;
      readonly issues?: readonly PidbSyntheticAdapterIssue[];
    };

interface XmlElement {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlElement[];
  readonly text: string;
}

interface MutableXmlElement {
  readonly name: string;
  readonly attributes: Record<string, string>;
  readonly children: MutableXmlElement[];
  readonly textParts: string[];
}

function parseFailure(
  code: PidbSyntheticXmlErrorCode,
  detail: string,
): PidbSyntheticXmlParseResult {
  return { ok: false, code, detail };
}

function isXmlNameStart(code: number | undefined): boolean {
  return (
    code !== undefined &&
    ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95)
  );
}

function isXmlNameChar(code: number | undefined): boolean {
  return (
    isXmlNameStart(code) ||
    (code !== undefined &&
      ((code >= 48 && code <= 57) || code === 45 || code === 46))
  );
}

function validXmlCodePoint(code: number): boolean {
  return (
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0d ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

function decodeXmlEntities(text: string): string | null {
  let output = '';
  let cursor = 0;
  while (cursor < text.length) {
    const amp = text.indexOf('&', cursor);
    if (amp === -1) {
      output += text.slice(cursor);
      break;
    }
    output += text.slice(cursor, amp);
    const semi = text.indexOf(';', amp + 1);
    if (semi === -1 || semi - amp > 32) return null;
    const entity = text.slice(amp + 1, semi);
    let replacement: string | undefined;
    if (entity === 'amp') replacement = '&';
    else if (entity === 'lt') replacement = '<';
    else if (entity === 'gt') replacement = '>';
    else if (entity === 'quot') replacement = '"';
    else if (entity === 'apos') replacement = "'";
    else if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const digits = entity.slice(2);
      const code = /^[0-9a-fA-F]+$/.test(digits)
        ? Number.parseInt(digits, 16)
        : Number.NaN;
      if (Number.isSafeInteger(code) && validXmlCodePoint(code))
        replacement = String.fromCodePoint(code);
    } else if (entity.startsWith('#')) {
      const digits = entity.slice(1);
      const code = /^[0-9]+$/.test(digits)
        ? Number.parseInt(digits, 10)
        : Number.NaN;
      if (Number.isSafeInteger(code) && validXmlCodePoint(code))
        replacement = String.fromCodePoint(code);
    }
    if (replacement === undefined) return null;
    output += replacement;
    cursor = semi + 1;
  }
  for (const char of output) {
    const code = char.codePointAt(0);
    if (code === undefined || !validXmlCodePoint(code)) return null;
  }
  return output;
}

function isXmlMarkupWhitespace(char: string): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r';
}

function skipWhitespace(xml: string, cursor: number): number {
  let next = cursor;
  while (next < xml.length && isXmlMarkupWhitespace(xml.charAt(next)))
    next += 1;
  return next;
}

function parseXmlName(
  xml: string,
  cursor: number,
): { readonly name: string; readonly next: number } | null {
  if (!isXmlNameStart(xml.charCodeAt(cursor))) return null;
  let next = cursor + 1;
  while (isXmlNameChar(xml.charCodeAt(next))) next += 1;
  return { name: xml.slice(cursor, next), next };
}

function freezeElement(element: MutableXmlElement): XmlElement {
  return {
    name: element.name,
    attributes: { ...element.attributes },
    children: element.children.map(freezeElement),
    text: element.textParts.join(''),
  };
}

function parseXmlDocument(
  input: string | Uint8Array,
  limits: PidbSyntheticXmlLimits,
):
  | { readonly ok: true; readonly root: XmlElement }
  | {
      readonly ok: false;
      readonly code: PidbSyntheticXmlErrorCode;
      readonly detail: string;
    } {
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxElements = limits.maxElements ?? DEFAULT_MAX_ELEMENTS;
  const maxDepth = limits.maxDepth ?? DEFAULT_MAX_DEPTH;
  if (
    !Number.isSafeInteger(maxBytes) ||
    !Number.isSafeInteger(maxElements) ||
    !Number.isSafeInteger(maxDepth) ||
    maxBytes < 1 ||
    maxElements < 1 ||
    maxDepth < 1
  )
    return {
      ok: false,
      code: 'invalid-metadata',
      detail: 'Parser limits must be positive safe integers',
    };

  let xml: string;
  let byteLength: number;
  if (typeof input === 'string') {
    if (input.length > maxBytes)
      return {
        ok: false,
        code: 'oversized-input',
        detail: `Input has at least ${input.length} UTF-16 code units; byte limit is ${maxBytes}`,
      };
    byteLength = new TextEncoder().encode(input).length;
    xml = input;
  } else {
    byteLength = input.byteLength;
    if (byteLength > maxBytes)
      return {
        ok: false,
        code: 'oversized-input',
        detail: `Input has ${byteLength} bytes; limit is ${maxBytes}`,
      };
    try {
      xml = new TextDecoder('utf-8', { fatal: true }).decode(input);
    } catch {
      return {
        ok: false,
        code: 'malformed-xml',
        detail: 'Input is not valid UTF-8',
      };
    }
  }
  if (byteLength > maxBytes)
    return {
      ok: false,
      code: 'oversized-input',
      detail: `Input has ${byteLength} bytes; limit is ${maxBytes}`,
    };
  if (xml.charCodeAt(0) === 0xfeff) xml = xml.slice(1);

  let cursor = 0;
  let elementCount = 0;
  let root: MutableXmlElement | undefined;
  const stack: MutableXmlElement[] = [];
  const appendText = (raw: string): boolean => {
    if (raw.length === 0) return true;
    const decoded = decodeXmlEntities(raw);
    if (decoded === null) return false;
    const current = stack[stack.length - 1];
    if (current) current.textParts.push(decoded);
    else if (decoded.trim() !== '') return false;
    return true;
  };

  while (cursor < xml.length) {
    const open = xml.indexOf('<', cursor);
    if (open === -1) {
      if (!appendText(xml.slice(cursor)))
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'Malformed entity or text outside the root element',
        };
      cursor = xml.length;
      break;
    }
    if (!appendText(xml.slice(cursor, open)))
      return {
        ok: false,
        code: 'malformed-xml',
        detail: 'Malformed XML entity or text outside the root element',
      };
    cursor = open;
    if (xml.startsWith('<?', cursor)) {
      const close = xml.indexOf('?>', cursor + 2);
      if (close === -1)
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'Unterminated XML processing instruction',
        };
      const instruction = xml.slice(cursor + 2, close).trimStart();
      if (!instruction.startsWith('xml ') || cursor !== 0)
        return {
          ok: false,
          code: 'unsupported-xml',
          detail: 'Only the initial XML declaration is supported',
        };
      cursor = close + 2;
      continue;
    }
    if (xml.startsWith('<!--', cursor)) {
      const close = xml.indexOf('-->', cursor + 4);
      if (close === -1)
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'Unterminated XML comment',
        };
      cursor = close + 3;
      continue;
    }
    if (xml.startsWith('<!', cursor))
      return {
        ok: false,
        code: 'unsafe-xml',
        detail: 'DTD, entity and other XML declarations are not accepted',
      };
    if (xml.startsWith('</', cursor)) {
      const parsedName = parseXmlName(xml, cursor + 2);
      if (!parsedName)
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'Malformed XML end tag',
        };
      const afterName = skipWhitespace(xml, parsedName.next);
      if (xml.charAt(afterName) !== '>')
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'Malformed XML end tag',
        };
      const current = stack.pop();
      if (!current || current.name !== parsedName.name)
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'Mismatched XML end tag',
        };
      if (stack.length === 0) root = current;
      cursor = afterName + 1;
      continue;
    }

    const parsedName = parseXmlName(xml, cursor + 1);
    if (!parsedName)
      return {
        ok: false,
        code: 'malformed-xml',
        detail: 'Malformed XML start tag',
      };
    elementCount += 1;
    if (elementCount > maxElements)
      return {
        ok: false,
        code: 'oversized-input',
        detail: `Input has more than ${maxElements} XML elements`,
      };
    if (stack.length + 1 > maxDepth)
      return {
        ok: false,
        code: 'oversized-input',
        detail: `Input exceeds XML depth ${maxDepth}`,
      };
    const element: MutableXmlElement = {
      name: parsedName.name,
      attributes: {},
      children: [],
      textParts: [],
    };
    let tagCursor = parsedName.next;
    let selfClosing = false;
    for (;;) {
      const beforeWhitespace = tagCursor;
      tagCursor = skipWhitespace(xml, tagCursor);
      if (xml.startsWith('/>', tagCursor)) {
        selfClosing = true;
        tagCursor += 2;
        break;
      }
      if (xml.charAt(tagCursor) === '>') {
        tagCursor += 1;
        break;
      }
      if (tagCursor === beforeWhitespace)
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'XML attributes must be separated by whitespace',
        };
      const attributeName = parseXmlName(xml, tagCursor);
      if (!attributeName)
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'Malformed XML attribute',
        };
      tagCursor = skipWhitespace(xml, attributeName.next);
      if (xml.charAt(tagCursor) !== '=')
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'XML attribute is missing =',
        };
      tagCursor = skipWhitespace(xml, tagCursor + 1);
      const quote = xml.charAt(tagCursor);
      if (quote !== '"' && quote !== "'")
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'XML attribute value is not quoted',
        };
      const endQuote = xml.indexOf(quote, tagCursor + 1);
      if (endQuote === -1)
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'Unterminated XML attribute value',
        };
      const rawValue = xml.slice(tagCursor + 1, endQuote);
      if (rawValue.includes('<'))
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'XML attribute value contains <',
        };
      const value = decodeXmlEntities(rawValue);
      if (value === null)
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'XML attribute contains an unknown or malformed entity',
        };
      if (Object.hasOwn(element.attributes, attributeName.name))
        return {
          ok: false,
          code: 'malformed-xml',
          detail: 'Duplicate XML attribute',
        };
      element.attributes[attributeName.name] = value;
      tagCursor = endQuote + 1;
    }
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(element);
    else if (root)
      return {
        ok: false,
        code: 'malformed-xml',
        detail: 'XML contains multiple root elements',
      };
    if (!selfClosing) stack.push(element);
    else if (!parent) root = element;
    cursor = tagCursor;
  }
  if (stack.length !== 0 || !root)
    return {
      ok: false,
      code: 'malformed-xml',
      detail: 'XML document is incomplete',
    };
  return { ok: true, root: freezeElement(root) };
}

function childrenNamed(
  element: XmlElement,
  name: string,
): readonly XmlElement[] {
  return element.children.filter((child) => child.name === name);
}

function firstChild(element: XmlElement, name: string): XmlElement | undefined {
  return element.children.find((child) => child.name === name);
}

function leafText(element: XmlElement, name: string): string | undefined {
  const child = firstChild(element, name);
  if (!child || child.children.length > 0) return undefined;
  return child.text;
}

function sectionElements(
  root: XmlElement,
  sectionName: string,
  rowName: string,
): readonly XmlElement[] {
  const section = firstChild(root, sectionName);
  return section ? childrenNamed(section, rowName) : [];
}

function duplicateId(
  values: readonly (string | undefined)[],
): string | undefined {
  const seen = new Set<string>();
  for (const value of values) {
    if (value === undefined || value === '') continue;
    if (seen.has(value)) return value;
    seen.add(value);
  }
  return undefined;
}

function duplicateFailure(
  values: readonly (string | undefined)[],
  label: string,
): PidbSyntheticXmlParseResult | undefined {
  const duplicate = duplicateId(values);
  if (duplicate !== undefined)
    return parseFailure(
      'duplicate-source-id',
      `Duplicate ${label} identifier: ${duplicate}`,
    );
  return undefined;
}

const SYNTHETIC_SECTION_ROWS = [
  ['NIVEAU2ER', 'NIVEAU2'],
  ['STOFFER', 'STOF'],
  ['STOFGRUPPER', 'STOFGRUPPE'],
  ['STOFGRUPPERINGER', 'STOFGRUPPERING'],
  ['INTERAKTIONER', 'INTERAKTION'],
  ['INTERAKTION_STOFGRUPPER', 'INTERAKTION_STOFGRUPPE'],
  ['NIVEAU3ER', 'NIVEAU3'],
  ['REFERENCER', 'REFERENCE'],
  ['REFERENCETILKNYTNINGER', 'REFERENCETILKNYTNING'],
  ['KLINISKEBETYDNINGER', 'KLINISKBETYDNING'],
  ['DOKUMENTATIONSGRADER', 'DOKUMENTATIONSGRAD'],
  ['REKOMMANDATIONER', 'REKOMMANDATION'],
] as const;

function duplicateChildName(element: XmlElement): string | undefined {
  const seen = new Set<string>();
  for (const child of element.children) {
    if (seen.has(child.name)) return child.name;
    seen.add(child.name);
  }
  return undefined;
}

function validateSyntheticShape(
  root: XmlElement,
): PidbSyntheticXmlParseResult | undefined {
  for (const [sectionName, rowName] of SYNTHETIC_SECTION_ROWS) {
    const sections = childrenNamed(root, sectionName);
    if (sections.length > 1)
      return parseFailure(
        'duplicate-xml-element',
        `Duplicate XML section: ${sectionName}`,
      );
    const section = sections[0];
    if (!section) continue;
    for (const row of childrenNamed(section, rowName)) {
      const duplicate = duplicateChildName(row);
      if (duplicate !== undefined)
        return parseFailure(
          'duplicate-xml-element',
          `Duplicate XML field ${duplicate} in ${rowName}`,
        );
    }
  }
  return undefined;
}

function utcMillis(value: string): number | null {
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value
    ? millis
    : null;
}

function readMetadata(
  root: XmlElement,
): PidbSyntheticXmlParseResult | PidbSyntheticMetadata {
  if (root.name !== 'UDTRAEK')
    return parseFailure('wrong-root', 'Root element must be UDTRAEK');
  const rootName = root.attributes.navn;
  const contractVersion = root.attributes.version;
  const contentVersion = root.attributes.fixtureContentVersion;
  const createdAt = root.attributes.fixtureCreatedAt;
  const expiresAt = root.attributes.fixtureExpiresAt;
  if (
    rootName === undefined ||
    contractVersion === undefined ||
    contentVersion === undefined ||
    createdAt === undefined ||
    expiresAt === undefined ||
    [rootName, contractVersion, contentVersion, createdAt, expiresAt].some(
      (value) => value.trim() === '',
    )
  )
    return parseFailure(
      'missing-metadata',
      'Synthetic root, contract, content and validity metadata are required',
    );
  if (
    rootName !== PIDB_SYNTHETIC_ROOT_NAME ||
    contractVersion !== PIDB_SYNTHETIC_ADAPTER_VERSION
  )
    return parseFailure(
      'incompatible-metadata',
      'Input is not the labeled synthetic PIDB adapter contract',
    );
  const createdMillis = utcMillis(createdAt);
  const expiresMillis = utcMillis(expiresAt);
  if (
    createdMillis === null ||
    expiresMillis === null ||
    createdMillis >= expiresMillis
  )
    return parseFailure(
      'invalid-metadata',
      'Fixture validity metadata must be canonical UTC instants in order',
    );
  return {
    rootName,
    contractVersion,
    contentVersion,
    createdAt,
    expiresAt,
  };
}

/** Parse the labeled synthetic XML contract from a string or UTF-8 bytes. */
export function parsePidbSyntheticXml(
  input: string | Uint8Array,
  limits: PidbSyntheticXmlLimits = {},
): PidbSyntheticXmlParseResult {
  const parsed = parseXmlDocument(input, limits);
  if (!parsed.ok) return parsed;
  const metadataRead = readMetadata(parsed.root);
  if ('ok' in metadataRead) return metadataRead;
  const metadata: PidbSyntheticMetadata = metadataRead;
  const shapeFailure = validateSyntheticShape(parsed.root);
  if (shapeFailure) return shapeFailure;

  const substances = sectionElements(parsed.root, 'STOFFER', 'STOF').map(
    (row) => ({
      id: leafText(row, 'ID_Stof'),
      typeId: leafText(row, 'ID_Stoftype'),
      name: leafText(row, 'Navn'),
      sorting: leafText(row, 'Sortering'),
      textXml: leafText(row, 'Tekst_XML'),
      dose: leafText(row, 'Dosis'),
      metabolism: leafText(row, 'Metabolisering'),
    }),
  );
  const duplicateSubstance = duplicateFailure(
    substances.map((row) => row.id),
    'substance',
  );
  if (duplicateSubstance) return duplicateSubstance;

  const groups = sectionElements(parsed.root, 'STOFGRUPPER', 'STOFGRUPPE').map(
    (row) => ({
      id: leafText(row, 'ID_Stofgruppe'),
      name: leafText(row, 'Navn'),
    }),
  );
  const duplicateGroup = duplicateFailure(
    groups.map((row) => row.id),
    'substance-group',
  );
  if (duplicateGroup) return duplicateGroup;

  const groupMemberships = sectionElements(
    parsed.root,
    'STOFGRUPPERINGER',
    'STOFGRUPPERING',
  ).map((row) => ({
    id: leafText(row, 'ID_Stofgruppering'),
    substanceId: leafText(row, 'ID_Stof'),
    groupId: leafText(row, 'ID_Stofgruppe'),
  }));
  const duplicateMembership = duplicateFailure(
    groupMemberships.map((row) => row.id),
    'group-membership',
  );
  if (duplicateMembership) return duplicateMembership;

  const interactions = sectionElements(
    parsed.root,
    'INTERAKTIONER',
    'INTERAKTION',
  ).map((row) => ({
    interactionId: leafText(row, 'ID_Interaktion'),
    editingDate: leafText(row, 'Redigeringsdato'),
    literatureDate: leafText(row, 'Litteraturdato'),
    number: leafText(row, 'Nr'),
  }));
  const duplicateInteraction = duplicateFailure(
    interactions.map((row) => row.interactionId),
    'interaction',
  );
  if (duplicateInteraction) return duplicateInteraction;

  const groupInteractionLinks = sectionElements(
    parsed.root,
    'INTERAKTION_STOFGRUPPER',
    'INTERAKTION_STOFGRUPPE',
  ).map((row) => ({
    id: leafText(row, 'ID_Interaktion_Stofgruppe'),
    interactionId: leafText(row, 'ID_Interaktion'),
    groupId: leafText(row, 'ID_Stofgruppe'),
    group1Sort: leafText(row, 'ID_Stofgruppe1_Sort'),
    group2Sort: leafText(row, 'ID_Stofgruppe2_Sort'),
    sortingGroup1: leafText(row, 'Sortering_Stofgruppe1'),
    sortingGroup2: leafText(row, 'Sortering_Stofgruppe2'),
  }));
  const duplicateGroupLink = duplicateFailure(
    groupInteractionLinks.map((row) => row.id),
    'interaction-group-link',
  );
  if (duplicateGroupLink) return duplicateGroupLink;

  const level2Records = sectionElements(
    parsed.root,
    'NIVEAU2ER',
    'NIVEAU2',
  ).map((row) => ({
    level2Id: leafText(row, 'ID_Niveau2'),
    versionDate: leafText(row, 'Versionsdato'),
    interactionId: leafText(row, 'ID_Interaktion'),
    literatureReview: leafText(row, 'Litteraturgennemgang'),
    classEffect: leafText(row, 'Klasseeffekt'),
  }));
  const duplicateLevel2 = duplicateFailure(
    level2Records.map((row) => row.level2Id),
    'level-2 record',
  );
  if (duplicateLevel2) return duplicateLevel2;

  const exactRecords = sectionElements(parsed.root, 'NIVEAU3ER', 'NIVEAU3').map(
    (row) => ({
      level2Id: leafText(row, 'ID_Niveau2'),
      level3Id: leafText(row, 'ID_Niveau3'),
      documentationCode: leafText(row, 'ID_Dokumentationsgrad'),
      significanceCode: leafText(row, 'ID_KliniskBetydning'),
      recommendationCode: leafText(row, 'ID_Rekommandation'),
      text: leafText(row, 'Tekst'),
      recommendationText: leafText(row, 'Rekommandationstekst'),
      sourceIngredientId1: leafText(row, 'ID_Stof1'),
      sourceIngredientId2: leafText(row, 'ID_Stof2'),
      syntheticRecordStatus: leafText(row, 'INTERMED_SYNTHETIC_RECORD_STATUS'),
    }),
  );
  const duplicateLevel3 = duplicateFailure(
    exactRecords.map((row) => row.level3Id),
    'level-3 record',
  );
  if (duplicateLevel3) return duplicateLevel3;

  const references = sectionElements(
    parsed.root,
    'REFERENCER',
    'REFERENCE',
  ).map((row) => ({
    referenceId: leafText(row, 'ID_Reference'),
    referenceTypeCode: leafText(row, 'ID_Referencetype'),
    managerNumber: leafText(row, 'Ref_Manager_Nr'),
    authorAbbreviation: leafText(row, 'Forfatter_forkortelse'),
    abstractSummary: leafText(row, 'Abstract_Summary'),
  }));
  const duplicateReference = duplicateFailure(
    references.map((row) => row.referenceId),
    'reference',
  );
  if (duplicateReference) return duplicateReference;

  const referenceLinks = sectionElements(
    parsed.root,
    'REFERENCETILKNYTNINGER',
    'REFERENCETILKNYTNING',
  ).map((row) => ({
    id: leafText(row, 'ID_Referencetilknytning'),
    interactionId: leafText(row, 'ID_Interaktion'),
    referenceId: leafText(row, 'ID_Reference'),
  }));
  const duplicateReferenceLink = duplicateFailure(
    referenceLinks.map((row) => row.id),
    'reference-link',
  );
  if (duplicateReferenceLink) return duplicateReferenceLink;

  const readDictionary = (
    sectionName: string,
    rowName: string,
    idField: string,
  ): readonly PidbSyntheticDictionaryEntry[] =>
    sectionElements(parsed.root, sectionName, rowName).map((row) => ({
      code: leafText(row, idField),
      abbreviation: leafText(row, 'Forkortelse'),
      name: leafText(row, 'Navn'),
      text: leafText(row, 'Tekst'),
      sortingNumber: leafText(row, 'Sorteringsnr'),
    }));
  const significanceEntries = readDictionary(
    'KLINISKEBETYDNINGER',
    'KLINISKBETYDNING',
    'ID_KliniskBetydning',
  );
  const documentationEntries = readDictionary(
    'DOKUMENTATIONSGRADER',
    'DOKUMENTATIONSGRAD',
    'ID_Dokumentationsgrad',
  );
  const recommendationEntries = readDictionary(
    'REKOMMANDATIONER',
    'REKOMMANDATION',
    'ID_Rekommandation',
  );
  for (const [entries, label] of [
    [significanceEntries, 'clinical-significance'],
    [documentationEntries, 'documentation-grade'],
    [recommendationEntries, 'recommendation'],
  ] as const) {
    const duplicate = duplicateFailure(
      entries.map((row) => row.code),
      label,
    );
    if (duplicate) return duplicate;
  }

  return {
    ok: true,
    xmlDocument: {
      metadata,
      substances,
      groups,
      groupMemberships,
      interactions,
      groupInteractionLinks,
      level2Records,
      exactRecords,
      references,
      referenceLinks,
      significanceEntries,
      documentationEntries,
      recommendationEntries,
    },
  };
}

function adaptFailure(
  code: PidbSyntheticAdapterErrorCode,
  detail: string,
  issues: readonly PidbSyntheticAdapterIssue[] = [],
): PidbSyntheticAdaptResult {
  return { ok: false, code, detail, issues };
}

function nonempty(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== '';
}

function keyForSourcePair(first: string, second: string): string {
  return first <= second
    ? first + ID_SEPARATOR + second
    : second + ID_SEPARATOR + first;
}

function keyForCanonicalPair(pair: CanonicalIngredientPair): string {
  return JSON.stringify(pair);
}

function mustDomainId<K extends 'DataSource' | 'DatasetVersion'>(
  kind: K,
  sourceId: string,
  sourceRecordKey: string,
) {
  const result = deriveStableId(kind, sourceId, sourceRecordKey);
  if (!result.ok) throw new Error('synthetic adapter id setup failed');
  return result.id;
}

function mapByCode(
  entries: readonly PidbSyntheticDictionaryEntry[],
): ReadonlyMap<string, PidbSyntheticDictionaryEntry> {
  const mapped = new Map<string, PidbSyntheticDictionaryEntry>();
  for (const entry of entries)
    if (nonempty(entry.code)) mapped.set(entry.code, entry);
  return mapped;
}

function providerRightsStatus(
  record: SourcePermissionRecord | null,
  decision: SourcePermissionDecision,
): ProviderRightsStatus {
  if (decision === 'permitted') return 'permitted';
  if (!record) return 'unknown';
  if (
    record.state === 'revoked' ||
    record.rightsStatus === 'denied' ||
    record.rightsStatus === 'expired' ||
    decision === 'outside-validity'
  )
    return 'not-permitted';
  return 'unknown';
}

/** Adapt a parsed synthetic fixture into the vendor-neutral domain contract. */
export function adaptPidbSyntheticDocument(
  xmlDocument: PidbSyntheticXmlDocument,
  options: PidbSyntheticAdapterOptions,
): PidbSyntheticAdaptResult {
  const issues: PidbSyntheticAdapterIssue[] = [];
  const unresolvedRecords: PidbSyntheticUnresolvedRecord[] = [];
  const nowMillis = utcMillis(options.now);
  if (nowMillis === null)
    return adaptFailure(
      'invalid-metadata',
      'Adapter evaluation time must be a canonical UTC instant',
    );
  if (!nonempty(options.crosswalk.mappingVersion))
    return adaptFailure(
      'invalid-crosswalk',
      'Crosswalk mappingVersion is required',
    );

  const sourceToCanonical = new Map<string, ActiveIngredientId>();
  const canonicalToSource = new Map<ActiveIngredientId, string>();
  for (const entry of options.crosswalk.entries) {
    if (
      !nonempty(entry.sourceIngredientId) ||
      !nonempty(entry.canonicalIngredientId)
    )
      return adaptFailure(
        'invalid-crosswalk',
        'Crosswalk entries require exact source and canonical identifiers',
      );
    if (sourceToCanonical.has(entry.sourceIngredientId))
      return adaptFailure(
        'duplicate-crosswalk-entry',
        `Duplicate source ingredient in crosswalk: ${entry.sourceIngredientId}`,
      );
    if (canonicalToSource.has(entry.canonicalIngredientId))
      return adaptFailure(
        'ambiguous-crosswalk-target',
        'Multiple source ingredients target the same canonical ingredient',
      );
    sourceToCanonical.set(
      entry.sourceIngredientId,
      entry.canonicalIngredientId,
    );
    canonicalToSource.set(
      entry.canonicalIngredientId,
      entry.sourceIngredientId,
    );
  }

  const metadata = xmlDocument.metadata;
  const sourceId = mustDomainId(
    'DataSource',
    'intermed',
    PIDB_SYNTHETIC_SOURCE_KEY,
  );
  const datasetVersionIdResult = deriveStableId(
    'DatasetVersion',
    PIDB_SYNTHETIC_SOURCE_KEY,
    metadata.contentVersion,
  );
  if (!datasetVersionIdResult.ok)
    return adaptFailure(
      'invalid-metadata',
      'Fixture content version cannot form a canonical dataset-version identity',
    );
  const datasetVersionId = datasetVersionIdResult.id;
  const permissionUse = options.permissionUse ?? 'offline-cache';
  const permissionRecord = options.permissionRecord ?? null;
  const rightsDecision = evaluateSourcePermission(
    permissionRecord,
    {
      sourceKey: PIDB_SYNTHETIC_SOURCE_KEY,
      sourceVersion: metadata.contentVersion,
      use: permissionUse,
    },
    options.now,
  );
  const createdMillis = utcMillis(metadata.createdAt);
  const expiresMillis = utcMillis(metadata.expiresAt);
  if (
    createdMillis === null ||
    expiresMillis === null ||
    createdMillis >= expiresMillis
  )
    return adaptFailure(
      'invalid-metadata',
      'Fixture validity metadata must be canonical UTC instants in order',
    );
  const validityState =
    createdMillis !== null && nowMillis < createdMillis
      ? 'not-yet-valid'
      : expiresMillis !== null && nowMillis >= expiresMillis
        ? 'expired'
        : 'current';
  const stale = validityState !== 'current';
  if (stale)
    issues.push({
      code: 'stale-fixture',
      detail: 'Synthetic fixture validity does not include the evaluation time',
    });

  const descriptor: ProviderDescriptor = {
    providerId: PIDB_SYNTHETIC_PROVIDER_ID,
    sourceId,
    sourceVersion: metadata.contentVersion,
    availability: 'offline-licensed',
    capabilities: { evaluableContextLimitations: [] },
    rightsStatus: providerRightsStatus(permissionRecord, rightsDecision),
  };

  const declaredSubstances = new Set(
    xmlDocument.substances.map((row) => row.id).filter(nonempty),
  );
  const level2ById = new Map(
    xmlDocument.level2Records
      .filter((row) => nonempty(row.level2Id))
      .map((row) => [row.level2Id, row] as const),
  );
  const declaredInteractionIds = new Set(
    xmlDocument.interactions.map((row) => row.interactionId).filter(nonempty),
  );
  const significanceByCode = mapByCode(xmlDocument.significanceEntries);
  const documentationByCode = mapByCode(xmlDocument.documentationEntries);
  const recommendationCodes = new Set(
    xmlDocument.recommendationEntries.map((row) => row.code).filter(nonempty),
  );
  const referencesById = new Map(
    xmlDocument.references
      .filter((row) => nonempty(row.referenceId))
      .map((row) => [row.referenceId, row] as const),
  );
  const referenceIdsByInteraction = new Map<string, string[]>();
  for (const link of xmlDocument.referenceLinks) {
    if (!nonempty(link.interactionId) || !nonempty(link.referenceId)) continue;
    const existing = referenceIdsByInteraction.get(link.interactionId) ?? [];
    existing.push(link.referenceId);
    referenceIdsByInteraction.set(link.interactionId, existing);
  }

  const interactions: DrugInteraction[] = [];
  const evidence: InteractionEvidence[] = [];
  const exactSourceRecords: PidbSyntheticAdaptedExactSourceRecord[] = [];
  const seenSourcePairs = new Set<string>();

  for (const row of xmlDocument.exactRecords) {
    const unresolvedBase = {
      level3Id: row.level3Id,
      sourceIngredientId1: row.sourceIngredientId1,
      sourceIngredientId2: row.sourceIngredientId2,
    } as const;
    const level2Id = row.level2Id;
    const level3Id = row.level3Id;
    const exactText = row.text;
    const recommendationText = row.recommendationText;
    const source1 = row.sourceIngredientId1;
    const source2 = row.sourceIngredientId2;
    const status = row.syntheticRecordStatus;
    if (nonempty(source1) && nonempty(source2)) {
      const sourcePairKey = keyForSourcePair(source1, source2);
      if (seenSourcePairs.has(sourcePairKey))
        return adaptFailure(
          'conflicting-source-record',
          'Multiple exact rows describe one unordered source pair; no merge is inferred',
          issues,
        );
      seenSourcePairs.add(sourcePairKey);
    }
    if (
      !nonempty(level2Id) ||
      !nonempty(level3Id) ||
      !nonempty(exactText) ||
      !nonempty(recommendationText) ||
      !nonempty(source1) ||
      !nonempty(source2) ||
      !nonempty(status)
    ) {
      unresolvedRecords.push({
        ...unresolvedBase,
        reason: 'missing-required-field',
      });
      issues.push({
        code: 'missing-required-field',
        detail: 'Exact record is missing a required synthetic-contract field',
        ...(row.level3Id !== undefined ? { recordId: row.level3Id } : {}),
      });
      continue;
    }

    const level2 = level2ById.get(level2Id);
    if (
      !level2 ||
      !nonempty(level2.interactionId) ||
      !nonempty(level2.versionDate)
    ) {
      unresolvedRecords.push({
        ...unresolvedBase,
        reason: 'missing-required-field',
      });
      issues.push({
        code: 'missing-required-field',
        detail: 'Exact record lacks complete level-2 provenance',
        recordId: level3Id,
      });
      continue;
    }
    if (!declaredInteractionIds.has(level2.interactionId)) {
      unresolvedRecords.push({
        ...unresolvedBase,
        reason: 'unknown-interaction-parent',
      });
      issues.push({
        code: 'unknown-interaction-parent',
        detail:
          'Exact record level-2 provenance references an undeclared interaction',
        recordId: level3Id,
        value: level2.interactionId,
      });
      continue;
    }
    if (!declaredSubstances.has(source1) || !declaredSubstances.has(source2)) {
      unresolvedRecords.push({
        ...unresolvedBase,
        reason: 'unknown-source-ingredient',
      });
      issues.push({
        code: 'unknown-source-ingredient',
        detail: 'Exact record references an undeclared source ingredient',
        recordId: level3Id,
      });
      continue;
    }
    const canonical1 = sourceToCanonical.get(source1);
    const canonical2 = sourceToCanonical.get(source2);
    if (!canonical1 || !canonical2) {
      unresolvedRecords.push({
        ...unresolvedBase,
        reason: 'unmapped-source-ingredient',
      });
      issues.push({
        code: 'unmapped-source-ingredient',
        detail:
          'Exact record source ingredient has no explicit crosswalk entry',
        recordId: level3Id,
      });
      continue;
    }
    if (canonical1 === canonical2) {
      unresolvedRecords.push({
        ...unresolvedBase,
        reason: 'same-canonical-ingredient',
      });
      issues.push({
        code: 'same-canonical-ingredient',
        detail: 'Exact record collapsed to one canonical ingredient',
        recordId: level3Id,
      });
      continue;
    }
    if (
      status !== 'current' &&
      status !== 'superseded' &&
      status !== 'withdrawn'
    ) {
      unresolvedRecords.push({
        ...unresolvedBase,
        reason: 'unknown-record-status',
      });
      issues.push({
        code: 'unknown-record-status',
        detail: 'Synthetic record status is not a domain lifecycle value',
        recordId: level3Id,
        value: status,
      });
      continue;
    }

    let severity: string | undefined;
    if (nonempty(row.significanceCode)) {
      const term = significanceByCode.get(row.significanceCode)?.name;
      if (nonempty(term)) severity = term;
      else
        issues.push({
          code: 'unknown-significance-code',
          detail:
            'Clinical-significance code is not in the supplied dictionary',
          recordId: level3Id,
          value: row.significanceCode,
        });
    }
    let evidenceLevel: string | undefined;
    if (nonempty(row.documentationCode)) {
      const term = documentationByCode.get(row.documentationCode)?.name;
      if (nonempty(term)) evidenceLevel = term;
      else
        issues.push({
          code: 'unknown-documentation-code',
          detail: 'Documentation-grade code is not in the supplied dictionary',
          recordId: level3Id,
          value: row.documentationCode,
        });
    }
    if (
      nonempty(row.recommendationCode) &&
      !recommendationCodes.has(row.recommendationCode)
    )
      issues.push({
        code: 'unknown-recommendation-code',
        detail: 'Recommendation code is not in the supplied dictionary',
        recordId: level3Id,
        value: row.recommendationCode,
      });

    const pair = canonicalPair(canonical1, canonical2);
    const recordId = `pidb-synthetic:${level3Id}`;
    const evidenceIds: string[] = [];
    const linkedReferenceIds =
      referenceIdsByInteraction.get(level2.interactionId) ?? [];
    for (const referenceId of linkedReferenceIds) {
      if (!referencesById.has(referenceId)) {
        issues.push({
          code: 'unknown-reference',
          detail: 'Interaction links to an undeclared reference',
          recordId: level3Id,
          value: referenceId,
        });
        continue;
      }
      const evidenceId = `${recordId}:evidence:${referenceId}`;
      evidenceIds.push(evidenceId);
      evidence.push({
        id: evidenceId,
        interactionId: recordId,
        sourceId,
        sourceReferenceId: referenceId,
        sourceVersion: metadata.contentVersion,
        retrievedAt: options.now,
        reviewStatus: 'unreviewed-synthetic-fixture',
      });
    }
    interactions.push({
      id: recordId,
      ingredientAId: pair[0],
      ingredientBId: pair[1],
      ...(severity !== undefined ? { severity } : {}),
      clinicalEffect: exactText,
      ...(evidenceLevel !== undefined ? { evidenceLevel } : {}),
      management: recommendationText,
      contextLimitations: [],
      evidenceIds,
      sourceId,
      sourceInteractionId: level3Id,
      sourceVersion: metadata.contentVersion,
      datasetVersionId,
      lastUpdated: level2.versionDate,
      recordStatus: status,
      updateHistory: [],
    });
    exactSourceRecords.push({
      level3Id,
      interactionId: level2.interactionId,
      sourceIngredientIds: [source1, source2],
      canonicalPair: pair,
      orientation: 'xml-order-only-no-clinical-direction-inferred',
    });
  }

  const classEffects: PidbSyntheticClassEffect[] = [];
  for (const level2 of xmlDocument.level2Records) {
    if (
      !nonempty(level2.level2Id) ||
      !nonempty(level2.interactionId) ||
      (!nonempty(level2.classEffect) && !nonempty(level2.literatureReview))
    )
      continue;
    const groupIds = xmlDocument.groupInteractionLinks
      .filter((link) => link.interactionId === level2.interactionId)
      .map((link) => link.groupId)
      .filter(nonempty);
    if (groupIds.length > 0)
      classEffects.push({
        interactionId: level2.interactionId,
        level2Id: level2.level2Id,
        literatureReview: level2.literatureReview,
        classEffect: level2.classEffect,
        groupIds,
      });
  }

  return {
    ok: true,
    value: {
      metadata,
      sourceId,
      datasetVersionId,
      descriptor,
      rightsDecision,
      crosswalkVersion: options.crosswalk.mappingVersion,
      generatedAt: options.now,
      stale,
      validityState,
      interactions,
      evidence,
      exactSourceRecords,
      classEffects,
      crosswalkEntries: options.crosswalk.entries.map((entry) => ({
        ...entry,
      })),
      groupMemberships: xmlDocument.groupMemberships,
      unresolvedRecords,
      issues,
    },
  };
}

/** Parse and adapt one bounded, labeled synthetic XML fixture. */
export function adaptPidbSyntheticXml(
  input: string | Uint8Array,
  options: PidbSyntheticAdapterOptions & PidbSyntheticXmlLimits,
): PidbSyntheticXmlAdaptResult {
  const parsed = parsePidbSyntheticXml(input, options);
  if (!parsed.ok) return { ...parsed, issues: [] };
  return adaptPidbSyntheticDocument(parsed.xmlDocument, options);
}

function unavailableProviderResult(
  dataset: PidbSyntheticAdaptedDataset,
  request: ProviderRequest,
  reason: string,
): ProviderResult {
  return {
    providerId: dataset.descriptor.providerId,
    sourceId: dataset.sourceId,
    sourceVersion: dataset.metadata.contentVersion,
    status: 'unavailable',
    pairCoverage: request.pairs.map((requested) => ({
      pair: canonicalPair(requested[0], requested[1]),
      status: 'not-covered',
      retrievedAt: dataset.generatedAt,
      reason,
    })),
    records: [],
    evidence: [],
    retrievedAt: dataset.generatedAt,
    reason,
  };
}

/**
 * Create a pure in-memory provider for importer validation. It carries the
 * candidate's rights gate; unresolved rights make evaluation unavailable.
 */
export function createPidbSyntheticInteractionProvider(
  dataset: PidbSyntheticAdaptedDataset,
): DrugInteractionProvider {
  const sourceByCanonical = new Map<ActiveIngredientId, string>();
  for (const entry of dataset.crosswalkEntries)
    sourceByCanonical.set(
      entry.canonicalIngredientId,
      entry.sourceIngredientId,
    );

  const exactByPair = new Map<string, DrugInteraction[]>();
  for (const sourceRecord of dataset.exactSourceRecords) {
    const key = keyForCanonicalPair(sourceRecord.canonicalPair);
    const record = dataset.interactions.find(
      (candidate) => candidate.sourceInteractionId === sourceRecord.level3Id,
    );
    if (!record) continue;
    const rows = exactByPair.get(key) ?? [];
    rows.push(record);
    exactByPair.set(key, rows);
  }

  const groupsBySubstance = new Map<string, ReadonlySet<string>>();
  for (const membership of dataset.groupMemberships) {
    if (!nonempty(membership.substanceId) || !nonempty(membership.groupId))
      continue;
    const existing =
      groupsBySubstance.get(membership.substanceId) ?? new Set<string>();
    const groups = new Set(existing);
    groups.add(membership.groupId);
    groupsBySubstance.set(membership.substanceId, groups);
  }

  const classOnlyApplies = (
    firstSource: string,
    secondSource: string,
  ): boolean => {
    const firstGroups = groupsBySubstance.get(firstSource) ?? new Set<string>();
    const secondGroups =
      groupsBySubstance.get(secondSource) ?? new Set<string>();
    if (firstGroups.size === 0 || secondGroups.size === 0) return false;
    for (const effect of dataset.classEffects) {
      const linked = new Set(effect.groupIds);
      const firstMatch = [...firstGroups].some((group) => linked.has(group));
      const secondMatch = [...secondGroups].some((group) => linked.has(group));
      if (firstMatch && secondMatch) return true;
    }
    return false;
  };

  return {
    describe: () => dataset.descriptor,
    evaluate: (request) => {
      if (dataset.descriptor.rightsStatus !== 'permitted')
        return Promise.resolve(
          unavailableProviderResult(dataset, request, 'rights-not-permitted'),
        );
      if (dataset.stale)
        return Promise.resolve(
          unavailableProviderResult(
            dataset,
            request,
            'stale-synthetic-fixture',
          ),
        );

      const unsupportedContext =
        request.context.requiredContextLimitations.some(
          (limitation) =>
            !dataset.descriptor.capabilities.evaluableContextLimitations.includes(
              limitation,
            ),
        );
      const pairCoverage: ProviderPairCoverage[] = [];
      const returnedRecords = new Map<string, DrugInteraction>();

      for (const requested of request.pairs) {
        const pair = canonicalPair(requested[0], requested[1]);
        const key = keyForCanonicalPair(pair);
        if (unsupportedContext) {
          pairCoverage.push({
            pair,
            status: 'unsupported-context',
            retrievedAt: dataset.generatedAt,
            reason: 'context-not-evaluable-by-synthetic-adapter',
          });
          continue;
        }

        const exact = exactByPair.get(key) ?? [];
        if (exact.length > 0) {
          pairCoverage.push({
            pair,
            status: 'reported',
            retrievedAt: dataset.generatedAt,
          });
          for (const record of exact) returnedRecords.set(record.id, record);
          continue;
        }

        const firstSource = sourceByCanonical.get(pair[0]);
        const secondSource = sourceByCanonical.get(pair[1]);
        if (!firstSource || !secondSource) {
          pairCoverage.push({
            pair,
            status: 'not-covered',
            retrievedAt: dataset.generatedAt,
            reason: 'unmapped-ingredient',
          });
          continue;
        }
        pairCoverage.push({
          pair,
          status: 'not-covered',
          retrievedAt: dataset.generatedAt,
          reason: classOnlyApplies(firstSource, secondSource)
            ? 'class-effect-only-not-exact-evaluation'
            : 'no-exact-source-record-absence-is-not-evaluation',
        });
      }

      const evidenceIds = new Set<string>();
      for (const record of returnedRecords.values())
        for (const evidenceId of record.evidenceIds)
          evidenceIds.add(evidenceId);
      return Promise.resolve({
        providerId: dataset.descriptor.providerId,
        sourceId: dataset.sourceId,
        sourceVersion: dataset.metadata.contentVersion,
        status: 'available',
        pairCoverage,
        records: [...returnedRecords.values()].sort((left, right) =>
          left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
        ),
        evidence: dataset.evidence.filter((item) => evidenceIds.has(item.id)),
        retrievedAt: dataset.generatedAt,
      });
    },
  };
}
