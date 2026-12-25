import { posix, win32 } from 'node:path';
import type { RcpEvidenceProduct } from './rcp-evidence-core.ts';

export interface AnmdmrMappingRow {
  readonly cim: string;
  readonly commercialName: string;
  readonly dci: string | null;
  readonly dosageForm: string | null;
  readonly strength: string | null;
  readonly authorizationInfo: string | null;
  readonly packaging: string | null;
  readonly updatedAt: string | null;
  readonly sourceRowNumbers: readonly number[];
}

export interface AnmdmrHtmlMappingRow extends AnmdmrMappingRow {
  readonly rcpUrl: string | null;
  readonly proUrl: string | null;
  readonly ambUrl: string | null;
}

export type AnmdmrProductLookup =
  | {
      readonly method: 'anmdmr-exact-cim-authorization';
      readonly cim: string;
      readonly authorizationNumber: string;
    }
  | {
      readonly method: 'anmdmr-commercial-name';
      readonly commercialName: string;
    };

export interface AnmdmrProductMappingResult {
  readonly product: RcpEvidenceProduct;
  readonly issues: readonly string[];
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&apos;/gu, "'")
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&amp;/gu, '&');
}

function optional(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = decodeHtmlEntities(value).normalize('NFC').trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function parseAnmdmrHtmlRows(
  html: string,
): readonly AnmdmrHtmlMappingRow[] {
  const rows: AnmdmrHtmlMappingRow[] = [];
  const buttonPattern = /<button\b[^>]*data-cim=["'][^"']+["'][^>]*>/giu;
  for (const buttonMatch of html.matchAll(buttonPattern)) {
    const tag = buttonMatch[0];
    const attributes = new Map<string, string>();
    const attributePattern = /\s(data-[a-z]+)=["']([^"']*)["']/giu;
    for (const attributeMatch of tag.matchAll(attributePattern)) {
      const key = attributeMatch[1];
      const value = attributeMatch[2];
      if (key !== undefined && value !== undefined) attributes.set(key, value);
    }
    const cim = optional(attributes.get('data-cim'));
    const commercialName = optional(attributes.get('data-dencom'));
    const authorizationInfo = optional(attributes.get('data-nrdtamb'));
    if (!cim || !commercialName || !authorizationInfo) continue;
    rows.push({
      cim,
      commercialName,
      dci: optional(attributes.get('data-dci')),
      dosageForm: optional(attributes.get('data-formafarm')),
      strength: optional(attributes.get('data-conc')),
      authorizationInfo,
      packaging: optional(attributes.get('data-ambalaj')),
      updatedAt: null,
      sourceRowNumbers: [],
      rcpUrl: optional(attributes.get('data-linkrcp')),
      proUrl: optional(attributes.get('data-linkpro')),
      ambUrl: optional(attributes.get('data-linkamb')),
    });
  }
  return rows;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeExactKey(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toUpperCase();
}

function normalizeComparative(value: string | null | undefined): string {
  return normalizeExactKey(value).toLowerCase();
}

function canonicalUrlForComparison(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.host.toLowerCase()}${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

function commonValue(values: readonly (string | null)[]): string | null {
  if (values.length === 0) return null;
  const first = values[0];
  if (first === null || first === undefined) return null;
  const normalized = normalizeComparative(first);
  return values.every(
    (value) => value !== null && normalizeComparative(value) === normalized,
  )
    ? first
    : null;
}

function emptyProduct(commercialName: string): RcpEvidenceProduct {
  return {
    commercialName,
    mappingStatus: 'unresolved',
    cim: null,
    authorizationNumber: null,
    strength: null,
    dosageForm: null,
    route: null,
    mappingEvidenceRefs: [],
  };
}

function productFromRows(
  commercialName: string,
  mappingStatus: RcpEvidenceProduct['mappingStatus'],
  rows: readonly AnmdmrMappingRow[],
  evidenceRefs: readonly string[],
  includeIdentity: boolean,
): RcpEvidenceProduct {
  const first = rows[0];
  return {
    commercialName,
    mappingStatus,
    cim: includeIdentity ? (first?.cim ?? null) : null,
    authorizationNumber: includeIdentity
      ? (first?.authorizationInfo ?? null)
      : null,
    strength: commonValue(rows.map((row) => row.strength)),
    dosageForm: commonValue(rows.map((row) => row.dosageForm)),
    route: null,
    mappingEvidenceRefs: evidenceRefs,
  };
}

type CommercialNameLookup = Extract<
  AnmdmrProductLookup,
  { method: 'anmdmr-commercial-name' }
>;
type ExactAuthorityLookup = Extract<
  AnmdmrProductLookup,
  { method: 'anmdmr-exact-cim-authorization' }
>;

function resolveCommercialNameMapping(
  lookup: CommercialNameLookup,
  workbookRows: readonly AnmdmrMappingRow[],
): AnmdmrProductMappingResult {
  const wanted = normalizeComparative(lookup.commercialName);
  const matches = workbookRows.filter(
    (row) => normalizeComparative(row.commercialName) === wanted,
  );
  const evidenceRefs = [
    `anmdmr-workbook-commercial-name-match-count:${matches.length}`,
  ];
  if (matches.length === 0) {
    return {
      product: {
        ...emptyProduct(lookup.commercialName),
        mappingStatus: 'missing',
        mappingEvidenceRefs: evidenceRefs,
      },
      issues: ['anmdmr-workbook-mapping-missing'],
    };
  }
  if (matches.length > 1) {
    return {
      product: productFromRows(
        lookup.commercialName,
        'ambiguous',
        matches,
        evidenceRefs,
        false,
      ),
      issues: ['anmdmr-workbook-multiple-authorization-rows'],
    };
  }
  return {
    product: productFromRows(
      lookup.commercialName,
      'unresolved',
      matches,
      evidenceRefs,
      false,
    ),
    issues: ['commercial-name-alone-cannot-establish-exact-authorization'],
  };
}

function compareExactRowEvidence(
  workbook: AnmdmrMappingRow,
  html: AnmdmrHtmlMappingRow,
  documentUrl: string,
): readonly string[] {
  const issues: string[] = [];
  const comparisons: readonly (readonly [
    string,
    string | null,
    string | null,
  ])[] = [
    ['commercial-name', workbook.commercialName, html.commercialName],
    ['dci', workbook.dci, html.dci],
    ['dosage-form', workbook.dosageForm, html.dosageForm],
    ['strength', workbook.strength, html.strength],
  ];
  for (const [field, left, right] of comparisons) {
    if (normalizeComparative(left) !== normalizeComparative(right)) {
      issues.push(`${field}-mismatch`);
    }
  }
  const expectedDocumentUrl = canonicalUrlForComparison(documentUrl);
  const htmlRcpUrl =
    html.rcpUrl === null ? null : canonicalUrlForComparison(html.rcpUrl);
  if (expectedDocumentUrl === null || htmlRcpUrl === null)
    issues.push('rcp-url-invalid');
  else if (expectedDocumentUrl !== htmlRcpUrl) issues.push('rcp-url-mismatch');
  return issues;
}

function resolveExactAuthorityMapping(
  lookup: ExactAuthorityLookup,
  workbookRows: readonly AnmdmrMappingRow[],
  htmlRows: readonly AnmdmrHtmlMappingRow[],
  documentUrl: string,
): AnmdmrProductMappingResult {
  const issues: string[] = [];
  const cim = normalizeExactKey(lookup.cim);
  const authorization = normalizeExactKey(lookup.authorizationNumber);
  const workbookMatches = workbookRows.filter(
    (row) =>
      normalizeExactKey(row.cim) === cim &&
      normalizeExactKey(row.authorizationInfo) === authorization,
  );
  const htmlMatches = htmlRows.filter(
    (row) =>
      normalizeExactKey(row.cim) === cim &&
      normalizeExactKey(row.authorizationInfo) === authorization,
  );
  if (workbookMatches.length !== 1)
    issues.push(`workbook-match-count:${workbookMatches.length}`);
  if (htmlMatches.length !== 1)
    issues.push(`html-match-count:${htmlMatches.length}`);

  const workbook = workbookMatches[0];
  const html = htmlMatches[0];
  if (workbook && html) {
    issues.push(...compareExactRowEvidence(workbook, html, documentUrl));
  }

  const exact =
    workbookMatches.length === 1 &&
    htmlMatches.length === 1 &&
    issues.length === 0 &&
    workbook !== undefined;
  const evidenceRefs = [
    `anmdmr-workbook-exact-match-count:${workbookMatches.length}`,
    `anmdmr-html-exact-match-count:${htmlMatches.length}`,
  ];
  if (exact && workbook) {
    return {
      product: productFromRows(
        workbook.commercialName,
        'exact',
        [workbook],
        evidenceRefs,
        true,
      ),
      issues,
    };
  }
  const status = workbookMatches.length === 0 ? 'missing' : 'unresolved';
  return {
    product: {
      ...productFromRows(
        workbook?.commercialName ?? lookup.cim,
        status,
        workbookMatches,
        evidenceRefs,
        false,
      ),
      cim: null,
      authorizationNumber: null,
    },
    issues,
  };
}

export function resolveAnmdmrProductMapping(
  lookup: AnmdmrProductLookup,
  workbookRows: readonly AnmdmrMappingRow[],
  htmlRows: readonly AnmdmrHtmlMappingRow[],
  documentUrl: string,
): AnmdmrProductMappingResult {
  if (lookup.method === 'anmdmr-commercial-name') {
    return resolveCommercialNameMapping(lookup, workbookRows);
  }
  return resolveExactAuthorityMapping(
    lookup,
    workbookRows,
    htmlRows,
    documentUrl,
  );
}

export interface EmaDocumentEvidenceSpec {
  readonly emaDocumentId: string;
  readonly emaProductNumber: string;
}

export interface EmaDocumentValidationResult {
  readonly status: 'exact' | 'unresolved';
  readonly issues: readonly string[];
  readonly evidenceRefs: readonly string[];
  readonly versionOrDate: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

export function validateEmaDocumentReference(
  jsonText: string,
  spec: EmaDocumentEvidenceSpec,
  romanianDocumentUrl: string,
): EmaDocumentValidationResult {
  const issues: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      status: 'unresolved',
      issues: ['ema-json-unparseable'],
      evidenceRefs: [],
      versionOrDate: null,
    };
  }
  const root = asRecord(parsed);
  const data = Array.isArray(root?.data) ? root.data : [];
  const matches = data
    .map((item) => asRecord(item))
    .filter((item): item is Record<string, unknown> => item !== null)
    .filter(
      (item) =>
        stringValue(item.id) === spec.emaDocumentId &&
        stringValue(item.type) === 'product-information' &&
        stringValue(item.ema_product_number) === spec.emaProductNumber,
    );
  if (matches.length !== 1) {
    return {
      status: 'unresolved',
      issues: [`ema-document-match-count:${matches.length}`],
      evidenceRefs: [`ema-document-match-count:${matches.length}`],
      versionOrDate: null,
    };
  }
  const match = matches[0];
  const translations = asRecord(match?.translations);
  const romanianUrl = stringValue(translations?.ro);
  if (
    romanianUrl === null ||
    canonicalUrlForComparison(romanianUrl) !==
      canonicalUrlForComparison(romanianDocumentUrl)
  )
    issues.push('ema-romanian-url-mismatch');
  const versionOrDate =
    stringValue(match?.last_updated_date) ??
    stringValue(match?.first_published_date);
  if (versionOrDate === null) issues.push('ema-version-date-missing');
  return {
    status: issues.length === 0 ? 'exact' : 'unresolved',
    issues,
    evidenceRefs: [`ema-document-match-count:${matches.length}`],
    versionOrDate,
  };
}

function isPathSeparator(value: string | undefined): boolean {
  return value === '/' || value === '\\';
}

export function validateRcpLocalPathLexically(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): void {
  const absolute =
    platform === 'win32'
      ? win32.isAbsolute(filePath)
      : posix.isAbsolute(filePath);
  if (!absolute)
    throw new Error('An explicit absolute local file path is required');
  if (isPathSeparator(filePath[0]) && isPathSeparator(filePath[1])) {
    throw new Error(
      'UNC, device-namespace and network-style paths are rejected before file access',
    );
  }
}

export function compareStableText(a: string, b: string): number {
  return compareText(a, b);
}
