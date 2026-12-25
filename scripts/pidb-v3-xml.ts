const MAX_TAG_CHARACTERS = 64 * 1024;
const MAX_ATTRIBUTES_PER_ELEMENT = 32;
const MAX_ENTITY_REFERENCE_CHARACTERS = 32;
const XML_DECLARATION_PATTERN =
  /^xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(["'])1\.0\1(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(["'])[A-Za-z][A-Za-z0-9._-]*\2)?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(["'])(?:yes|no)\3)?[ \t\r\n]*$/u;

export class PidbV3PreflightError extends Error {
  readonly code: string;

  constructor(code: string, detail: string) {
    super(detail);
    this.name = 'PidbV3PreflightError';
    this.code = code;
  }
}

export function fail(code: string, detail: string): never {
  throw new PidbV3PreflightError(code, detail);
}

function isXmlWhitespace(value: string): boolean {
  return value === ' ' || value === '\t' || value === '\n' || value === '\r';
}

function isXmlWhitespaceOnly(value: string): boolean {
  for (const character of value) {
    if (!isXmlWhitespace(character)) return false;
  }
  return true;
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

export function decodeXmlEntities(value: string): string {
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

export type XmlEvent =
  | {
      readonly type: 'start';
      readonly name: string;
      readonly attributes: ReadonlyMap<string, string>;
    }
  | { readonly type: 'end'; readonly name: string }
  | {
      readonly type: 'text';
      readonly value: string;
      readonly decodeEntities: boolean;
    };

export interface XmlParserLimits {
  readonly maxElements: number;
  readonly maxDepth: number;
}

function isAsciiLetter(value: string): boolean {
  return (value >= 'A' && value <= 'Z') || (value >= 'a' && value <= 'z');
}

function isXmlNameStartCharacter(value: string): boolean {
  return isAsciiLetter(value) || value === '_';
}

function isXmlNameCharacter(value: string): boolean {
  return (
    isXmlNameStartCharacter(value) ||
    (value >= '0' && value <= '9') ||
    value === '.' ||
    value === '-'
  );
}

function readXmlName(
  source: string,
  start: number,
): { readonly name: string; readonly end: number } {
  let end = start;
  while (end < source.length && isXmlNameCharacter(source[end] ?? '')) end += 1;
  if (end === start || !isXmlNameStartCharacter(source[start] ?? ''))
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

function isPartialBangMarkup(rest: string): boolean {
  const markers = ['<!--', '<![CDATA['] as const;
  return (
    rest.length < '<![CDATA['.length &&
    markers.some((marker) => marker.startsWith(rest))
  );
}

export class SafeXmlEventParser {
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
          if (rest.length > MAX_TAG_CHARACTERS)
            fail('input-too-large', 'XML comment exceeds the parser bound');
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
          if (rest.length > MAX_TAG_CHARACTERS)
            fail(
              'input-too-large',
              'XML CDATA section exceeds the parser bound',
            );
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
          if (rest.length > MAX_TAG_CHARACTERS)
            fail(
              'input-too-large',
              'XML processing instruction exceeds the parser bound',
            );
          incomplete = true;
          break;
        }
        const instruction = rest.slice(2, end);
        if (
          this.xmlDeclarationAllowed &&
          /^xml[ \t\r\n]/u.test(instruction) &&
          !XML_DECLARATION_PATTERN.test(instruction)
        )
          fail('malformed-xml', 'XML declaration is malformed');
        if (!(this.xmlDeclarationAllowed && /^xml[ \t\r\n]/u.test(instruction)))
          fail(
            'unsupported-xml-construct',
            'XML processing instructions are unsupported',
          );
        this.xmlDeclarationAllowed = false;
        cursor += end + 2;
        continue;
      }

      if (rest.startsWith('<!')) {
        if (isPartialBangMarkup(rest)) {
          incomplete = true;
          break;
        }
        fail(
          'unsafe-xml-construct',
          'DTD and entity declarations are rejected',
        );
      }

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
    if ((!this.rootSeen || this.rootClosed) && !isXmlWhitespaceOnly(value))
      fail('malformed-xml', 'XML text appears outside the root element');
    this.xmlDeclarationAllowed = false;
    events.push({ type: 'text', value, decodeEntities: entities });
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
