import { deflateRawSync } from 'node:zlib';

export interface ZipEntryInput {
  readonly name: string;
  readonly data: Uint8Array | string;
  readonly method?: 0 | 8;
  readonly flags?: number;
  readonly declaredUncompressedSize?: number;
}

const encoder = new TextEncoder();

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index] ?? 0;
    crc = (CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Build a valid PKZIP archive buffer from raw entry inputs for tests. */
export function buildZipArchive(entries: readonly ZipEntryInput[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const rawBytes =
      typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    const method = entry.method ?? 8;
    const flags = entry.flags ?? 0;
    const payload =
      method === 8
        ? new Uint8Array(deflateRawSync(rawBytes, { level: 1 }))
        : rawBytes;
    const checksum = crc32(rawBytes);
    const uncompressedSize =
      entry.declaredUncompressedSize ?? rawBytes.byteLength;

    const localHeader = new Uint8Array(30 + nameBytes.byteLength);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, flags, true);
    localView.setUint16(8, method, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, payload.byteLength, true);
    localView.setUint32(22, uncompressedSize, true);
    localView.setUint16(26, nameBytes.byteLength, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, payload);

    const centralHeader = new Uint8Array(46 + nameBytes.byteLength);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, flags, true);
    centralView.setUint16(10, method, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, payload.byteLength, true);
    centralView.setUint32(24, uncompressedSize, true);
    centralView.setUint16(28, nameBytes.byteLength, true);
    centralView.setUint32(42, localOffset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    localOffset += localHeader.byteLength + payload.byteLength;
  }

  const cdOffset = localOffset;
  const cdSize = centralParts.reduce((sum, part) => sum + part.byteLength, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, cdOffset, true);

  const totalSize = cdOffset + cdSize + eocd.byteLength;
  const archive = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }
  return archive;
}

function escapeXml(value: string): string {
  let out = '';
  for (let index = 0; index < value.length; index += 1) {
    const ch = value[index] ?? '';
    switch (ch) {
      case '&':
        out += '&amp;';
        break;
      case '<':
        out += '&lt;';
        break;
      case '>':
        out += '&gt;';
        break;
      case '"':
        out += '&quot;';
        break;
      case "'":
        out += '&apos;';
        break;
      default:
        out += ch;
        break;
    }
  }
  return out;
}

function colLetters(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function buildSharedStringsXml(sharedList: readonly string[]): string {
  const siXml = sharedList
    .map((item) => '<si><t>' + escapeXml(item) + '</t></si>')
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="' +
    String(sharedList.length) +
    '" uniqueCount="' +
    String(sharedList.length) +
    '">' +
    siXml +
    '</sst>'
  );
}

export interface XlsxWorkbookBuildOptions {
  readonly sheetName?: string;
  readonly sheetPath?: string;
  readonly useSharedStrings?: boolean;
  readonly method?: 0 | 8;
}

/** Synthesize a minimal valid `.xlsx` workbook from a 2D array of string cells. */
export function buildXlsxWorkbook(
  rows: readonly (readonly (string | null | undefined)[])[],
  options: XlsxWorkbookBuildOptions = {},
): Uint8Array {
  const sheetName = options.sheetName ?? 'Nomenclator';
  const sheetPath = options.sheetPath ?? 'xl/worksheets/sheet1.xml';
  const useSharedStrings = options.useSharedStrings ?? true;
  const method = options.method ?? 8;

  const sharedIndex = new Map<string, number>();
  const sharedList: string[] = [];
  const intern = (value: string): number => {
    const existing = sharedIndex.get(value);
    if (existing !== undefined) return existing;
    const next = sharedList.length;
    sharedIndex.set(value, next);
    sharedList.push(value);
    return next;
  };

  const rowChunks: string[] = [];
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r] ?? [];
    const rowNumber = r + 1;
    const cellChunks: string[] = [];
    for (let c = 0; c < row.length; c += 1) {
      const value = row[c];
      if (value === null || value === undefined) continue;
      const ref = colLetters(c) + String(rowNumber);
      if (useSharedStrings) {
        const idx = intern(value);
        cellChunks.push(
          '<c r="' + ref + '" t="s"><v>' + String(idx) + '</v></c>',
        );
      } else {
        cellChunks.push(
          '<c r="' +
            ref +
            '" t="inlineStr"><is><t>' +
            escapeXml(value) +
            '</t></is></c>',
        );
      }
    }
    rowChunks.push(
      '<row r="' + String(rowNumber) + '">' + cellChunks.join('') + '</row>',
    );
  }

  const relTarget = sheetPath.startsWith('xl/')
    ? sheetPath.slice(3)
    : sheetPath;

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="' +
    escapeXml(sheetName) +
    '" sheetId="1" r:id="rId1"/></sheets>' +
    '</workbook>';

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="' +
    escapeXml(relTarget) +
    '"/>' +
    '</Relationships>';

  const sheetXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetData>' +
    rowChunks.join('') +
    '</sheetData>' +
    '</worksheet>';

  const entries: ZipEntryInput[] = [
    { name: 'xl/workbook.xml', data: workbookXml, method },
    { name: 'xl/_rels/workbook.xml.rels', data: relsXml, method },
    { name: sheetPath, data: sheetXml, method },
  ];

  if (useSharedStrings) {
    entries.push({
      name: 'xl/sharedStrings.xml',
      data: buildSharedStringsXml(sharedList),
      method,
    });
  }

  return buildZipArchive(entries);
}
