/**
 * Bounded, zero-dependency OOXML `.xlsx` (ZIP + XML) reader for server-side
 * and dry-run ANMDMR workbook ingestion.
 *
 * Uses only ES2022 primitives and the standard `DecompressionStream` /
 * `TextDecoder` APIs so `@intermed/importer` stays dependency-free and
 * compatible with the strict runtime closure policy.
 */

export type XlsxErrorCode =
  | 'oversized-workbook'
  | 'malformed-zip'
  | 'unsupported-zip64'
  | 'unsupported-compression'
  | 'uncompressed-size-exceeded'
  | 'entry-bound-exceeded'
  | 'missing-worksheet'
  | 'malformed-xml'
  | 'row-bound-exceeded'
  | 'empty-worksheet';

export interface XlsxReadOptions {
  readonly maxRawBytes?: number;
  readonly maxUncompressedBytes?: number;
  readonly maxEntries?: number;
  readonly maxRows?: number;
  readonly maxColumns?: number;
}

export interface XlsxRow {
  /** 1-based worksheet row number from the XML `r` attribute (or sequential). */
  readonly rowNumber: number;
  /** Positional cell strings indexed by 0-based column number. */
  readonly cells: readonly string[];
}

export type XlsxReadResult =
  | {
      readonly ok: true;
      readonly sheetName: string;
      readonly sheetPath: string;
      readonly rows: readonly XlsxRow[];
    }
  | {
      readonly ok: false;
      readonly code: XlsxErrorCode;
      readonly detail: string;
    };

interface ZipEntry {
  readonly name: string;
  readonly compressionMethod: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
  readonly flags: number;
}

const DEFAULT_MAX_RAW_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
const DEFAULT_MAX_ENTRIES = 128;
const DEFAULT_MAX_ROWS = 100_000;
const DEFAULT_MAX_COLUMNS = 64;

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const MAX_EOCD_SEARCH = 65_557;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/** Normalize ZIP internal paths and reject traversal or absolute paths. */
function sanitizeZipPath(rawName: string): string | null {
  const normalized = rawName.replaceAll('\\', '/');
  if (
    normalized.length === 0 ||
    normalized.startsWith('/') ||
    normalized.includes('\0')
  ) {
    return null;
  }
  const parts = normalized.split('/');
  if (parts.some((part) => part === '..' || part === '.')) return null;
  return normalized;
}

/** Locate the End of Central Directory record from the tail of a ZIP buffer. */
function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  if (bytes.length < 22) return -1;
  const minOffset = Math.max(0, bytes.length - MAX_EOCD_SEARCH);
  for (let offset = bytes.length - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      const commentLength = view.getUint16(offset + 20, true);
      if (offset + 22 + commentLength === bytes.length) return offset;
    }
  }
  return -1;
}

/** Read one Central Directory entry starting at `cursor`. */
function readCentralDirectoryEntry(
  bytes: Uint8Array,
  view: DataView,
  cursor: number,
  cdEnd: number,
):
  | { readonly ok: true; readonly entry: ZipEntry; readonly nextCursor: number }
  | {
      readonly ok: false;
      readonly code: XlsxErrorCode;
      readonly detail: string;
    } {
  if (cursor + 46 > cdEnd) {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: 'Truncated ZIP central directory header',
    };
  }
  if (view.getUint32(cursor, true) !== CENTRAL_DIR_SIGNATURE) {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: 'Invalid ZIP central directory signature',
    };
  }
  const flags = view.getUint16(cursor + 8, true);
  const compressionMethod = view.getUint16(cursor + 10, true);
  const compressedSize = view.getUint32(cursor + 20, true);
  const uncompressedSize = view.getUint32(cursor + 24, true);
  const nameLen = view.getUint16(cursor + 28, true);
  const extraLen = view.getUint16(cursor + 30, true);
  const commentLen = view.getUint16(cursor + 32, true);
  const localHeaderOffset = view.getUint32(cursor + 42, true);
  if (
    compressedSize === 0xffffffff ||
    uncompressedSize === 0xffffffff ||
    localHeaderOffset === 0xffffffff
  ) {
    return {
      ok: false,
      code: 'unsupported-zip64',
      detail: 'ZIP64 entry sizes are not supported',
    };
  }
  const nextCursor = cursor + 46 + nameLen + extraLen + commentLen;
  if (nextCursor > cdEnd) {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: 'ZIP central directory entry extends past directory end',
    };
  }
  let rawName: string;
  try {
    rawName = utf8Decoder.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLen),
    );
  } catch {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: 'ZIP entry name is not valid UTF-8',
    };
  }
  const name = sanitizeZipPath(rawName);
  if (name === null) {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: 'ZIP contains an unsafe entry path',
    };
  }
  return {
    ok: true,
    nextCursor,
    entry: {
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      flags,
    },
  };
}

/** Parse Central Directory metadata for all entries within configured bounds. */
function parseZipDirectory(
  bytes: Uint8Array,
  maxEntries: number,
  maxUncompressedBytes: number,
):
  | { readonly ok: true; readonly entries: Map<string, ZipEntry> }
  | {
      readonly ok: false;
      readonly code: XlsxErrorCode;
      readonly detail: string;
    } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes, view);
  if (eocdOffset < 0) {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: 'ZIP end-of-central-directory signature not found',
    };
  }
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (
    entryCount === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    return {
      ok: false,
      code: 'unsupported-zip64',
      detail: 'ZIP64 archives are not supported by the bounded reader',
    };
  }
  if (entryCount > maxEntries) {
    return {
      ok: false,
      code: 'entry-bound-exceeded',
      detail: `ZIP contains ${entryCount} entries (limit ${maxEntries})`,
    };
  }
  const cdEnd = cdOffset + cdSize;
  if (cdEnd > eocdOffset) {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: 'ZIP central directory exceeds archive bounds',
    };
  }

  const entries = new Map<string, ZipEntry>();
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let index = 0; index < entryCount; index += 1) {
    const parsed = readCentralDirectoryEntry(bytes, view, cursor, cdEnd);
    if (!parsed.ok) return parsed;
    if (entries.has(parsed.entry.name)) {
      return {
        ok: false,
        code: 'malformed-zip',
        detail: `Duplicate ZIP entry path: ${parsed.entry.name}`,
      };
    }
    totalUncompressed += parsed.entry.uncompressedSize;
    if (totalUncompressed > maxUncompressedBytes) {
      return {
        ok: false,
        code: 'uncompressed-size-exceeded',
        detail: 'Declared ZIP uncompressed size exceeds limit',
      };
    }
    entries.set(parsed.entry.name, parsed.entry);
    cursor = parsed.nextCursor;
  }

  return { ok: true, entries };
}

/** Decompress a raw DEFLATE stream while enforcing a strict output byte cap. */
async function inflateRawBounded(
  compressed: Uint8Array,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  const writePromise = (async () => {
    try {
      await writer.write(new Uint8Array(compressed));
      await writer.close();
    } catch {
      // Errors surface on the reader side or are caught below.
    }
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        await writePromise;
        return null;
      }
      chunks.push(next.value);
    }
    await writePromise;
  } catch {
    await writePromise;
    return null;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Extract and decode one UTF-8 text entry from the ZIP archive. */
async function extractZipEntryText(
  bytes: Uint8Array,
  entry: ZipEntry,
  maxUncompressedBytes: number,
): Promise<
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false;
      readonly code: XlsxErrorCode;
      readonly detail: string;
    }
> {
  if ((entry.flags & 0x01) !== 0) {
    return {
      ok: false,
      code: 'unsupported-compression',
      detail: `Encrypted ZIP entry not supported: ${entry.name}`,
    };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = entry.localHeaderOffset;
  if (offset + 30 > bytes.length) {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: `Local header out of bounds for ${entry.name}`,
    };
  }
  if (view.getUint32(offset, true) !== LOCAL_HEADER_SIGNATURE) {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: `Invalid local header signature for ${entry.name}`,
    };
  }
  const localNameLen = view.getUint16(offset + 26, true);
  const localExtraLen = view.getUint16(offset + 28, true);
  const dataStart = offset + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: `Entry payload out of bounds for ${entry.name}`,
    };
  }
  const payload = bytes.subarray(dataStart, dataEnd);
  let raw: Uint8Array;
  if (entry.compressionMethod === 0) {
    if (payload.byteLength > maxUncompressedBytes) {
      return {
        ok: false,
        code: 'uncompressed-size-exceeded',
        detail: `Entry ${entry.name} exceeds uncompressed limit`,
      };
    }
    raw = payload;
  } else if (entry.compressionMethod === 8) {
    const inflated = await inflateRawBounded(payload, maxUncompressedBytes);
    if (inflated === null) {
      return {
        ok: false,
        code: 'malformed-zip',
        detail: `Failed to inflate ${entry.name} within size bounds`,
      };
    }
    raw = inflated;
  } else {
    return {
      ok: false,
      code: 'unsupported-compression',
      detail: `Unsupported ZIP compression method ${entry.compressionMethod}`,
    };
  }
  try {
    let text = utf8Decoder.decode(raw);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return { ok: true, text };
  } catch {
    return {
      ok: false,
      code: 'malformed-xml',
      detail: `Entry ${entry.name} is not valid UTF-8`,
    };
  }
}

/** Decode standard XML named and numeric character references in a single pass. */
function decodeXmlEntities(text: string): string {
  if (!text.includes('&')) return text;
  let result = '';
  let cursor = 0;
  while (cursor < text.length) {
    const amp = text.indexOf('&', cursor);
    if (amp < 0) {
      result += text.slice(cursor);
      break;
    }
    result += text.slice(cursor, amp);
    const semi = text.indexOf(';', amp + 1);
    if (semi < 0 || semi - amp > 12) {
      result += '&';
      cursor = amp + 1;
      continue;
    }
    const entity = text.slice(amp + 1, semi);
    let replacement: string | null = null;
    if (entity === 'amp') replacement = '&';
    else if (entity === 'lt') replacement = '<';
    else if (entity === 'gt') replacement = '>';
    else if (entity === 'quot') replacement = '"';
    else if (entity === 'apos') replacement = "'";
    else if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      if (Number.isSafeInteger(code) && code >= 0 && code <= 0x10ffff) {
        replacement = String.fromCodePoint(code);
      }
    } else if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      if (Number.isSafeInteger(code) && code >= 0 && code <= 0x10ffff) {
        replacement = String.fromCodePoint(code);
      }
    }
    if (replacement !== null) {
      result += replacement;
      cursor = semi + 1;
    } else {
      result += '&';
      cursor = amp + 1;
    }
  }
  return result;
}

/** Read one XML attribute value within `xml[start..end)` without slicing the tag. */
function readXmlAttributeInRange(
  xml: string,
  start: number,
  end: number,
  name: string,
): string | null {
  let cursor = start;
  while (cursor < end) {
    const found = xml.indexOf(name, cursor);
    if (found < 0 || found >= end) return null;
    const before = found > start ? xml.charCodeAt(found - 1) : 0;
    const isBoundary =
      before === 32 ||
      before === 9 ||
      before === 10 ||
      before === 13 ||
      before === 58;
    const afterName = found + name.length;
    if (isBoundary && afterName + 2 < end && xml.charCodeAt(afterName) === 61) {
      const quote = xml.charCodeAt(afterName + 1);
      if (quote === 34 || quote === 39) {
        const quoteEnd = xml.indexOf(quote === 34 ? '"' : "'", afterName + 2);
        if (quoteEnd >= 0 && quoteEnd < end) {
          const raw = xml.slice(afterName + 2, quoteEnd);
          return raw.includes('&') ? decodeXmlEntities(raw) : raw;
        }
      }
    }
    cursor = found + 1;
  }
  return null;
}

/** Read one XML attribute value from an opening tag substring. */
function readXmlAttribute(tag: string, name: string): string | null {
  return readXmlAttributeInRange(tag, 0, tag.length, name);
}

/** Extract concatenated `<t>` text runs inside a `<si>` or `<is>` XML slice. */
function extractTextRuns(xmlSlice: string): string {
  let result = '';
  let cursor = 0;
  while (cursor < xmlSlice.length) {
    const open = xmlSlice.indexOf('<t', cursor);
    if (open < 0) break;
    const nextChar = xmlSlice.charCodeAt(open + 2);
    if (
      nextChar !== 62 &&
      nextChar !== 32 &&
      nextChar !== 9 &&
      nextChar !== 10 &&
      nextChar !== 13 &&
      nextChar !== 47
    ) {
      cursor = open + 2;
      continue;
    }
    const tagEnd = xmlSlice.indexOf('>', open + 2);
    if (tagEnd < 0) break;
    if (xmlSlice.charCodeAt(tagEnd - 1) === 47) {
      cursor = tagEnd + 1;
      continue;
    }
    const close = xmlSlice.indexOf('</t>', tagEnd + 1);
    if (close < 0) break;
    result += decodeXmlEntities(xmlSlice.slice(tagEnd + 1, close));
    cursor = close + 4;
  }
  return result;
}

/** Parse `xl/sharedStrings.xml` into an indexed string table. */
function parseSharedStrings(xml: string): readonly string[] {
  const strings: string[] = [];
  let cursor = 0;
  while (cursor < xml.length) {
    const open = xml.indexOf('<si', cursor);
    if (open < 0) break;
    const nextChar = xml.charCodeAt(open + 3);
    if (nextChar !== 62 && nextChar !== 32 && nextChar !== 47) {
      cursor = open + 3;
      continue;
    }
    const tagEnd = xml.indexOf('>', open + 3);
    if (tagEnd < 0) break;
    if (xml.charCodeAt(tagEnd - 1) === 47) {
      strings.push('');
      cursor = tagEnd + 1;
      continue;
    }
    const close = xml.indexOf('</si>', tagEnd + 1);
    if (close < 0) break;
    strings.push(extractTextRuns(xml.slice(tagEnd + 1, close)));
    cursor = close + 5;
  }
  return strings;
}

/** Resolve the first worksheet name and archive path from workbook metadata. */
async function resolveFirstWorksheet(
  bytes: Uint8Array,
  entries: Map<string, ZipEntry>,
  maxUncompressedBytes: number,
): Promise<
  | {
      readonly ok: true;
      readonly sheetName: string;
      readonly sheetPath: string;
    }
  | {
      readonly ok: false;
      readonly code: XlsxErrorCode;
      readonly detail: string;
    }
> {
  const workbookEntry = entries.get('xl/workbook.xml');
  if (!workbookEntry) {
    return {
      ok: false,
      code: 'missing-worksheet',
      detail: 'Missing xl/workbook.xml in workbook archive',
    };
  }
  const workbookXml = await extractZipEntryText(
    bytes,
    workbookEntry,
    maxUncompressedBytes,
  );
  if (!workbookXml.ok) return workbookXml;

  const sheetStart = workbookXml.text.indexOf('<sheet ');
  if (sheetStart < 0) {
    return {
      ok: false,
      code: 'missing-worksheet',
      detail: 'No <sheet> declaration found in xl/workbook.xml',
    };
  }
  const sheetEnd = workbookXml.text.indexOf('>', sheetStart);
  if (sheetEnd < 0) {
    return {
      ok: false,
      code: 'malformed-xml',
      detail: 'Unterminated <sheet> tag in xl/workbook.xml',
    };
  }
  const sheetTag = workbookXml.text.slice(sheetStart, sheetEnd + 1);
  const sheetName = readXmlAttribute(sheetTag, 'name') ?? 'Sheet1';
  const relId =
    readXmlAttribute(sheetTag, 'r:id') ?? readXmlAttribute(sheetTag, 'id');

  const relsEntry = entries.get('xl/_rels/workbook.xml.rels');
  if (relsEntry && relId) {
    const relsXml = await extractZipEntryText(
      bytes,
      relsEntry,
      maxUncompressedBytes,
    );
    if (!relsXml.ok) return relsXml;
    const target = findRelationshipTarget(relsXml.text, relId);
    if (target) {
      const normalized = normalizeWorksheetTarget(target);
      if (normalized && entries.has(normalized)) {
        return { ok: true, sheetName, sheetPath: normalized };
      }
    }
  }

  if (entries.has('xl/worksheets/sheet1.xml')) {
    return {
      ok: true,
      sheetName,
      sheetPath: 'xl/worksheets/sheet1.xml',
    };
  }
  return {
    ok: false,
    code: 'missing-worksheet',
    detail: 'Could not resolve active worksheet XML entry',
  };
}

/** Find the Target attribute for one relationship Id in workbook.xml.rels. */
function findRelationshipTarget(xml: string, relId: string): string | null {
  let cursor = 0;
  while (cursor < xml.length) {
    const open = xml.indexOf('<Relationship', cursor);
    if (open < 0) break;
    const end = xml.indexOf('>', open);
    if (end < 0) break;
    const tag = xml.slice(open, end + 1);
    if (readXmlAttribute(tag, 'Id') === relId) {
      return readXmlAttribute(tag, 'Target');
    }
    cursor = end + 1;
  }
  return null;
}

/** Resolve a relationship Target relative to `xl/`. */
function normalizeWorksheetTarget(target: string): string | null {
  const cleaned = target.replaceAll('\\', '/');
  const candidate = cleaned.startsWith('/xl/')
    ? cleaned.slice(1)
    : cleaned.startsWith('xl/')
      ? cleaned
      : `xl/${cleaned}`;
  return sanitizeZipPath(candidate);
}

/** Convert an Excel A1-style column prefix (e.g. `AB12`) to a 0-based index. */
function columnIndexFromRef(ref: string): number {
  let col = 0;
  let hasLetter = false;
  for (let index = 0; index < ref.length; index += 1) {
    const code = ref.charCodeAt(index);
    if (code >= 65 && code <= 90) {
      col = col * 26 + (code - 64);
      hasLetter = true;
    } else if (code >= 97 && code <= 122) {
      col = col * 26 + (code - 96);
      hasLetter = true;
    } else {
      break;
    }
  }
  return hasLetter ? col - 1 : -1;
}

/** Fast-path parse non-negative integer from a slice without allocating. */
function parsePositiveIntSlice(
  text: string,
  start: number,
  end: number,
): number {
  if (start >= end) return -1;
  let value = 0;
  for (let index = start; index < end; index += 1) {
    const digit = text.charCodeAt(index) - 48;
    if (digit < 0 || digit > 9) return -1;
    value = value * 10 + digit;
  }
  return value;
}

/** Extract the text of one `<c>...</c>` cell body within `[bodyStart, bodyEnd)`. */
function decodeCellValue(
  xml: string,
  bodyStart: number,
  bodyEnd: number,
  cellType: string | null,
  sharedStrings: readonly string[],
):
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly detail: string } {
  if (cellType === 'inlineStr') {
    return { ok: true, value: extractTextRuns(xml.slice(bodyStart, bodyEnd)) };
  }
  const vStart = xml.indexOf('<v>', bodyStart);
  if (vStart < 0 || vStart >= bodyEnd) return { ok: true, value: '' };
  const vEnd = xml.indexOf('</v>', vStart + 3);
  if (vEnd < 0 || vEnd > bodyEnd) {
    return { ok: false, detail: 'Unterminated <v> element in worksheet cell' };
  }
  if (cellType === 's') {
    const idx = parsePositiveIntSlice(xml, vStart + 3, vEnd);
    if (idx < 0 || idx >= sharedStrings.length) {
      return {
        ok: false,
        detail: `Out-of-range shared string index: ${xml.slice(vStart + 3, vEnd)}`,
      };
    }
    return { ok: true, value: sharedStrings[idx] ?? '' };
  }
  const raw = decodeXmlEntities(xml.slice(vStart + 3, vEnd));
  if (cellType === 'b') {
    return { ok: true, value: raw === '1' ? 'TRUE' : 'FALSE' };
  }
  return { ok: true, value: raw };
}

/** Parse one `<row>...</row>` slice `[rowStart, rowEnd)` into positional cell strings. */
function parseRowCells(
  xml: string,
  rowStart: number,
  rowEnd: number,
  sharedStrings: readonly string[],
  maxColumns: number,
):
  | { readonly ok: true; readonly cells: string[] }
  | { readonly ok: false; readonly detail: string } {
  const cells: string[] = [];
  let cursor = rowStart;
  let nextCol = 0;
  while (cursor < rowEnd) {
    const open = xml.indexOf('<c', cursor);
    if (open < 0 || open >= rowEnd) break;
    const after = xml.charCodeAt(open + 2);
    if (after !== 32 && after !== 62 && after !== 47) {
      cursor = open + 2;
      continue;
    }
    const tagEnd = xml.indexOf('>', open + 2);
    if (tagEnd < 0 || tagEnd >= rowEnd) {
      return { ok: false, detail: 'Unterminated <c> element in worksheet' };
    }
    const ref = readXmlAttributeInRange(xml, open, tagEnd, 'r');
    const colIndex = ref ? columnIndexFromRef(ref) : nextCol;
    const resolvedCol = colIndex >= 0 ? colIndex : nextCol;
    nextCol = resolvedCol + 1;

    if (xml.charCodeAt(tagEnd - 1) === 47) {
      cursor = tagEnd + 1;
      continue;
    }
    const close = xml.indexOf('</c>', tagEnd + 1);
    if (close < 0 || close > rowEnd) {
      return { ok: false, detail: 'Missing </c> closing tag in worksheet' };
    }
    if (resolvedCol < maxColumns) {
      const cellType = readXmlAttributeInRange(xml, open, tagEnd, 't');
      const decoded = decodeCellValue(
        xml,
        tagEnd + 1,
        close,
        cellType,
        sharedStrings,
      );
      if (!decoded.ok) return decoded;
      while (cells.length <= resolvedCol) cells.push('');
      cells[resolvedCol] = decoded.value;
    }
    cursor = close + 4;
  }
  return { ok: true, cells };
}

/** Locate `<sheetData>...</sheetData>` start/end offsets within worksheet XML. */
function findSheetDataBounds(xml: string):
  | { readonly ok: true; readonly start: number; readonly end: number }
  | {
      readonly ok: false;
      readonly code: XlsxErrorCode;
      readonly detail: string;
    } {
  const dataOpen = xml.indexOf('<sheetData');
  if (dataOpen < 0) {
    return {
      ok: false,
      code: 'malformed-xml',
      detail: 'Worksheet XML is missing <sheetData>',
    };
  }
  const dataTagEnd = xml.indexOf('>', dataOpen);
  if (dataTagEnd < 0) {
    return {
      ok: false,
      code: 'malformed-xml',
      detail: 'Unterminated <sheetData> tag',
    };
  }
  if (xml.charCodeAt(dataTagEnd - 1) === 47) {
    return { ok: true, start: dataTagEnd + 1, end: dataTagEnd + 1 };
  }
  const dataClose = xml.indexOf('</sheetData>', dataTagEnd + 1);
  if (dataClose < 0) {
    return {
      ok: false,
      code: 'malformed-xml',
      detail: 'Worksheet XML is missing </sheetData>',
    };
  }
  return { ok: true, start: dataTagEnd + 1, end: dataClose };
}

/** Parse all rows from `<sheetData>...</sheetData>` in linear time. */
function parseSheetRows(
  xml: string,
  sharedStrings: readonly string[],
  maxRows: number,
  maxColumns: number,
):
  | { readonly ok: true; readonly rows: XlsxRow[] }
  | {
      readonly ok: false;
      readonly code: XlsxErrorCode;
      readonly detail: string;
    } {
  const bounds = findSheetDataBounds(xml);
  if (!bounds.ok) return bounds;
  if (bounds.start >= bounds.end) return { ok: true, rows: [] };

  const rows: XlsxRow[] = [];
  let cursor = bounds.start;
  let fallbackRowNumber = 0;

  while (cursor < bounds.end) {
    const open = xml.indexOf('<row', cursor);
    if (open < 0 || open >= bounds.end) break;
    const after = xml.charCodeAt(open + 4);
    if (after !== 32 && after !== 62 && after !== 47) {
      cursor = open + 4;
      continue;
    }
    const tagEnd = xml.indexOf('>', open + 4);
    if (tagEnd < 0 || tagEnd >= bounds.end) {
      return {
        ok: false,
        code: 'malformed-xml',
        detail: 'Unterminated <row> tag in worksheet',
      };
    }
    fallbackRowNumber += 1;
    const rAttr = readXmlAttribute(xml.slice(open, tagEnd + 1), 'r');
    const parsedNum = rAttr ? Number.parseInt(rAttr, 10) : fallbackRowNumber;
    const rowNumber =
      Number.isSafeInteger(parsedNum) && parsedNum > 0
        ? parsedNum
        : fallbackRowNumber;

    if (xml.charCodeAt(tagEnd - 1) === 47) {
      cursor = tagEnd + 1;
      continue;
    }
    const close = xml.indexOf('</row>', tagEnd + 1);
    if (close < 0 || close > bounds.end) {
      return {
        ok: false,
        code: 'malformed-xml',
        detail: 'Missing </row> closing tag in worksheet',
      };
    }
    const parsedCells = parseRowCells(
      xml,
      tagEnd + 1,
      close,
      sharedStrings,
      maxColumns,
    );
    if (!parsedCells.ok) {
      return { ok: false, code: 'malformed-xml', detail: parsedCells.detail };
    }
    if (parsedCells.cells.some((cell) => cell.trim().length > 0)) {
      rows.push({ rowNumber, cells: parsedCells.cells });
      if (rows.length > maxRows) {
        return {
          ok: false,
          code: 'row-bound-exceeded',
          detail: `Worksheet exceeds maximum allowed row count (${maxRows})`,
        };
      }
    }
    cursor = close + 6;
  }

  return { ok: true, rows };
}

/**
 * Read the first worksheet of an OOXML `.xlsx` workbook from raw bytes under
 * strict byte, entry, uncompressed-size, row and column bounds.
 */
export async function readFirstXlsxWorksheet(
  bytes: Uint8Array,
  options: XlsxReadOptions = {},
): Promise<XlsxReadResult> {
  const maxRawBytes = options.maxRawBytes ?? DEFAULT_MAX_RAW_BYTES;
  const maxUncompressedBytes =
    options.maxUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED_BYTES;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
  const maxColumns = options.maxColumns ?? DEFAULT_MAX_COLUMNS;

  if (bytes.byteLength === 0) {
    return {
      ok: false,
      code: 'malformed-zip',
      detail: 'Workbook bytes are empty',
    };
  }
  if (bytes.byteLength > maxRawBytes) {
    return {
      ok: false,
      code: 'oversized-workbook',
      detail: `Workbook exceeds maximum raw byte limit (${maxRawBytes})`,
    };
  }

  const directory = parseZipDirectory(bytes, maxEntries, maxUncompressedBytes);
  if (!directory.ok) return directory;

  const sheet = await resolveFirstWorksheet(
    bytes,
    directory.entries,
    maxUncompressedBytes,
  );
  if (!sheet.ok) return sheet;

  let sharedStrings: readonly string[] = [];
  const sharedEntry = directory.entries.get('xl/sharedStrings.xml');
  if (sharedEntry) {
    const sharedXml = await extractZipEntryText(
      bytes,
      sharedEntry,
      maxUncompressedBytes,
    );
    if (!sharedXml.ok) return sharedXml;
    sharedStrings = parseSharedStrings(sharedXml.text);
  }

  const sheetEntry = directory.entries.get(sheet.sheetPath);
  if (!sheetEntry) {
    return {
      ok: false,
      code: 'missing-worksheet',
      detail: `Worksheet entry not found: ${sheet.sheetPath}`,
    };
  }
  const sheetXml = await extractZipEntryText(
    bytes,
    sheetEntry,
    maxUncompressedBytes,
  );
  if (!sheetXml.ok) return sheetXml;

  const parsedRows = parseSheetRows(
    sheetXml.text,
    sharedStrings,
    maxRows,
    maxColumns,
  );
  if (!parsedRows.ok) return parsedRows;

  if (parsedRows.rows.length === 0) {
    return {
      ok: false,
      code: 'empty-worksheet',
      detail: 'Worksheet contains no non-empty rows',
    };
  }

  return {
    ok: true,
    sheetName: sheet.sheetName,
    sheetPath: sheet.sheetPath,
    rows: parsedRows.rows,
  };
}
