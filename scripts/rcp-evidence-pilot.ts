import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readFirstXlsxWorksheet } from '../packages/importer/src/xlsx-reader.ts';
import {
  buildEvidenceRegistry,
  canonicalJson,
  renderCandidateReviewExport,
  summarizeRegistry,
  type RcpEvidenceCrosswalk,
  type RcpEvidenceDocumentInput,
  type RcpEvidenceGates,
  type RcpPdfPageText,
} from './rcp-evidence-core.ts';
import {
  parseAnmdmrHtmlRows,
  resolveAnmdmrProductMapping,
  validateEmaDocumentReference,
  validateRcpLocalPathLexically,
  type AnmdmrMappingRow,
  type AnmdmrProductLookup,
  type EmaDocumentEvidenceSpec,
} from './rcp-evidence-local.ts';

const execFileAsync = promisify(execFile);
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_RESOURCE_BYTES = 40 * 1024 * 1024;
const MAX_EXTRACTION_JSON_BYTES = 8 * 1024 * 1024;
const MAX_REMOTE_RESOURCES = 8;
const MAX_DOCUMENTS = 4;
const DEFAULT_REQUEST_DELAY_MS = 1_200;
const FETCH_TIMEOUT_MS = 30_000;

class RcpPilotError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new RcpPilotError(code, message);
}

interface RemoteResourceSpec {
  readonly url: string;
  readonly expectedSha256?: string;
}

interface PilotDocumentSpec {
  readonly documentId: string;
  readonly regulator: 'ANMDMR' | 'EMA';
  readonly documentType: 'RCP' | 'EMA-SmPC';
  readonly officialUrl: string;
  readonly expectedSha256?: string;
  readonly documentVersionOrDate?: string;
  readonly productLookup: AnmdmrProductLookup;
  readonly sourceProductIngredientKeys: readonly string[];
  readonly emaEvidence?: EmaDocumentEvidenceSpec;
}

interface PilotManifest {
  readonly manifestVersion: 'rcp-evidence-pilot-v1';
  readonly requestDelayMs?: number;
  readonly references: {
    readonly anmdmrWorkbook?: RemoteResourceSpec;
    readonly anmdmrIndexPages?: readonly RemoteResourceSpec[];
    readonly emaEparJson?: RemoteResourceSpec;
  };
  readonly crosswalk: RcpEvidenceCrosswalk;
  readonly gates: RcpEvidenceGates;
  readonly documents: readonly PilotDocumentSpec[];
}

interface DownloadedResource {
  readonly spec: RemoteResourceSpec;
  readonly filePath: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly retrievalTime: string;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('invalid-manifest', `Missing required string field: ${field}`);
  }
  return value;
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('invalid-manifest', `Invalid optional string field: ${field}`);
  }
  return value;
}

function parseRemoteResource(
  value: unknown,
  field: string,
): RemoteResourceSpec {
  if (!isRecord(value))
    fail('invalid-manifest', `Missing remote resource: ${field}`);
  const url = requiredString(value.url, `${field}.url`);
  const expectedSha256 = optionalString(
    value.expectedSha256,
    `${field}.expectedSha256`,
  );
  if (expectedSha256 !== undefined && !/^[0-9a-f]{64}$/u.test(expectedSha256)) {
    fail('invalid-manifest', `Invalid SHA-256 for ${field}`);
  }
  return expectedSha256 === undefined ? { url } : { url, expectedSha256 };
}

function parseProductLookup(value: unknown): AnmdmrProductLookup {
  if (!isRecord(value)) fail('invalid-manifest', 'Missing productLookup');
  const method = requiredString(value.method, 'productLookup.method');
  if (method === 'anmdmr-exact-cim-authorization') {
    return {
      method,
      cim: requiredString(value.cim, 'productLookup.cim'),
      authorizationNumber: requiredString(
        value.authorizationNumber,
        'productLookup.authorizationNumber',
      ),
    };
  }
  if (method === 'anmdmr-commercial-name') {
    return {
      method,
      commercialName: requiredString(
        value.commercialName,
        'productLookup.commercialName',
      ),
    };
  }
  fail('invalid-manifest', 'Unsupported productLookup.method');
}

function parseDocument(value: unknown, index: number): PilotDocumentSpec {
  if (!isRecord(value))
    fail('invalid-manifest', `Invalid document at index ${index}`);
  const regulator = requiredString(
    value.regulator,
    `documents[${index}].regulator`,
  );
  const documentType = requiredString(
    value.documentType,
    `documents[${index}].documentType`,
  );
  if (regulator !== 'ANMDMR' && regulator !== 'EMA')
    fail('invalid-manifest', 'Unsupported regulator');
  if (documentType !== 'RCP' && documentType !== 'EMA-SmPC')
    fail('invalid-manifest', 'Unsupported documentType');
  const keys = value.sourceProductIngredientKeys;
  if (
    !Array.isArray(keys) ||
    keys.some((item) => typeof item !== 'string' || item.trim().length === 0)
  ) {
    fail(
      'invalid-manifest',
      'sourceProductIngredientKeys must be nonempty strings',
    );
  }
  let emaEvidence: EmaDocumentEvidenceSpec | undefined;
  if (value.emaEvidence !== undefined) {
    if (!isRecord(value.emaEvidence))
      fail('invalid-manifest', 'Invalid emaEvidence');
    emaEvidence = {
      emaDocumentId: requiredString(
        value.emaEvidence.emaDocumentId,
        'emaEvidence.emaDocumentId',
      ),
      emaProductNumber: requiredString(
        value.emaEvidence.emaProductNumber,
        'emaEvidence.emaProductNumber',
      ),
    };
  }
  const expectedSha256 = optionalString(
    value.expectedSha256,
    `documents[${index}].expectedSha256`,
  );
  if (expectedSha256 !== undefined && !/^[0-9a-f]{64}$/u.test(expectedSha256)) {
    fail('invalid-manifest', 'Invalid document expectedSha256');
  }
  return {
    documentId: requiredString(
      value.documentId,
      `documents[${index}].documentId`,
    ),
    regulator,
    documentType,
    officialUrl: requiredString(
      value.officialUrl,
      `documents[${index}].officialUrl`,
    ),
    ...(expectedSha256 === undefined ? {} : { expectedSha256 }),
    ...(value.documentVersionOrDate === undefined
      ? {}
      : {
          documentVersionOrDate: requiredString(
            value.documentVersionOrDate,
            `documents[${index}].documentVersionOrDate`,
          ),
        }),
    productLookup: parseProductLookup(value.productLookup),
    sourceProductIngredientKeys: keys as readonly string[],
    ...(emaEvidence === undefined ? {} : { emaEvidence }),
  };
}

const CROSSWALK_IDENTITY_STATUSES = new Set([
  'exact-authority',
  'candidate-unverified',
  'unsupported',
]);
const CROSSWALK_KINDS = new Set([
  'single-ingredient',
  'combination',
  'salt',
  'class',
  'nonmedicinal-context',
  'unresolved',
]);
const GATE_VALUES = new Set(['approved', 'unresolved', 'rejected']);
const CLINICAL_REVIEW_STATUSES = new Set([
  'not-reviewed',
  'in-review',
  'approved-signoff',
  'rejected',
]);

function nullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === 'string' && value.trim().length > 0) return value;
  return undefined;
}

function parseCrosswalk(value: unknown): RcpEvidenceCrosswalk {
  if (!isRecord(value)) fail('invalid-manifest', 'crosswalk must be an object');
  const version = requiredString(value.version, 'crosswalk.version');
  if (!Array.isArray(value.entries) || value.entries.length === 0) {
    fail('invalid-manifest', 'crosswalk.entries must be nonempty');
  }
  const seen = new Set<string>();
  const entries = value.entries.map((item, index) => {
    if (!isRecord(item))
      fail('invalid-manifest', `crosswalk.entries[${index}] must be an object`);
    const key = requiredString(item.key, `crosswalk.entries[${index}].key`);
    if (seen.has(key))
      fail('invalid-manifest', 'crosswalk entry keys must be unique');
    seen.add(key);
    if (
      typeof item.identityStatus !== 'string' ||
      !CROSSWALK_IDENTITY_STATUSES.has(item.identityStatus)
    )
      fail('invalid-manifest', 'Unsupported crosswalk identityStatus');
    if (typeof item.kind !== 'string' || !CROSSWALK_KINDS.has(item.kind)) {
      fail('invalid-manifest', 'Unsupported crosswalk kind');
    }
    if (
      !Array.isArray(item.aliases) ||
      item.aliases.some((alias) => typeof alias !== 'string')
    ) {
      fail('invalid-manifest', 'crosswalk aliases must be strings');
    }
    const authoritySystem = nullableString(item.authoritySystem);
    const authorityIdentifier = nullableString(item.authorityIdentifier);
    if (authoritySystem === undefined || authorityIdentifier === undefined) {
      fail(
        'invalid-manifest',
        'crosswalk authority fields must be nonempty strings or null',
      );
    }
    if (
      item.identityStatus === 'exact-authority' &&
      (authoritySystem === null || authorityIdentifier === null)
    ) {
      fail(
        'invalid-manifest',
        'exact-authority crosswalk entries require authority system and identifier',
      );
    }
    return {
      key,
      label: requiredString(item.label, `crosswalk.entries[${index}].label`),
      aliases: item.aliases as readonly string[],
      identityStatus: item.identityStatus as
        'exact-authority' | 'candidate-unverified' | 'unsupported',
      authoritySystem,
      authorityIdentifier,
      kind: item.kind as
        | 'single-ingredient'
        | 'combination'
        | 'salt'
        | 'class'
        | 'nonmedicinal-context'
        | 'unresolved',
    };
  });
  return { version, entries };
}

function parseGates(value: unknown): RcpEvidenceGates {
  if (
    !isRecord(value) ||
    !isRecord(value.rights) ||
    !isRecord(value.clinicalReview)
  ) {
    fail(
      'invalid-manifest',
      'gates must contain rights and clinicalReview objects',
    );
  }
  const rightsInput = value.rights;
  const rightKeys = [
    'privateLocalAssessment',
    'redistribution',
    'translation',
    'commercialUse',
    'thirdPartyContent',
  ] as const;
  const rights: Record<string, 'approved' | 'unresolved' | 'rejected'> = {};
  for (const key of rightKeys) {
    const gate = rightsInput[key];
    if (typeof gate !== 'string' || !GATE_VALUES.has(gate)) {
      fail('invalid-manifest', `Invalid rights gate: ${key}`);
    }
    rights[key] = gate as 'approved' | 'unresolved' | 'rejected';
  }
  const clinicalStatus = value.clinicalReview.status;
  if (
    typeof clinicalStatus !== 'string' ||
    !CLINICAL_REVIEW_STATUSES.has(clinicalStatus)
  ) {
    fail('invalid-manifest', 'Invalid clinical review gate');
  }
  return {
    rights: {
      privateLocalAssessment: rights.privateLocalAssessment ?? 'unresolved',
      redistribution: rights.redistribution ?? 'unresolved',
      translation: rights.translation ?? 'unresolved',
      commercialUse: rights.commercialUse ?? 'unresolved',
      thirdPartyContent: rights.thirdPartyContent ?? 'unresolved',
    },
    clinicalReview: {
      status: clinicalStatus as
        'not-reviewed' | 'in-review' | 'approved-signoff' | 'rejected',
    },
  };
}

function parseManifest(value: unknown): PilotManifest {
  if (!isRecord(value)) fail('invalid-manifest', 'Manifest must be an object');
  if (value.manifestVersion !== 'rcp-evidence-pilot-v1') {
    fail('invalid-manifest', 'Unsupported manifestVersion');
  }
  if (!isRecord(value.references))
    fail('invalid-manifest', 'Missing references');
  if (!isRecord(value.crosswalk) || !isRecord(value.gates)) {
    fail('invalid-manifest', 'Missing crosswalk or gates');
  }
  if (!Array.isArray(value.documents) || value.documents.length === 0) {
    fail('invalid-manifest', 'At least one bounded document is required');
  }
  if (value.documents.length > MAX_DOCUMENTS) {
    fail('input-too-large', `At most ${MAX_DOCUMENTS} documents are allowed`);
  }
  const indexPages = value.references.anmdmrIndexPages;
  if (indexPages !== undefined && !Array.isArray(indexPages)) {
    fail('invalid-manifest', 'anmdmrIndexPages must be an array');
  }
  const delay = value.requestDelayMs;
  if (
    delay !== undefined &&
    (typeof delay !== 'number' || delay < 0 || delay > 10_000)
  ) {
    fail('invalid-manifest', 'requestDelayMs outside bounded range');
  }
  const crosswalk = parseCrosswalk(value.crosswalk);
  const gates = parseGates(value.gates);
  const documents = value.documents.map((item, index) =>
    parseDocument(item, index),
  );
  const crosswalkKeys = new Set(crosswalk.entries.map((entry) => entry.key));
  for (const document of documents) {
    for (const key of document.sourceProductIngredientKeys) {
      if (!crosswalkKeys.has(key)) {
        fail(
          'invalid-manifest',
          'source product ingredient key is missing from the versioned crosswalk',
        );
      }
    }
  }
  return {
    manifestVersion: 'rcp-evidence-pilot-v1',
    ...(delay === undefined ? {} : { requestDelayMs: delay }),
    references: {
      ...(value.references.anmdmrWorkbook === undefined
        ? {}
        : {
            anmdmrWorkbook: parseRemoteResource(
              value.references.anmdmrWorkbook,
              'references.anmdmrWorkbook',
            ),
          }),
      ...(indexPages === undefined
        ? {}
        : {
            anmdmrIndexPages: indexPages.map((item, index) =>
              parseRemoteResource(
                item,
                `references.anmdmrIndexPages[${index}]`,
              ),
            ),
          }),
      ...(value.references.emaEparJson === undefined
        ? {}
        : {
            emaEparJson: parseRemoteResource(
              value.references.emaEparJson,
              'references.emaEparJson',
            ),
          }),
    },
    crosswalk,
    gates,
    documents,
  };
}

function validateOfficialUrl(rawUrl: string): void {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    fail('invalid-source-url', 'Source URL is not parseable');
  }
  if (url.username || url.password)
    fail('invalid-source-url', 'Credentialed source URLs are forbidden');
  const host = url.hostname.toLowerCase();
  const allowedHosts = new Set([
    'nomenclator.anm.ro',
    'www.anm.ro',
    'www.ema.europa.eu',
  ]);
  if (!allowedHosts.has(host))
    fail(
      'invalid-source-url',
      'Source host is outside the approved official pilot boundary',
    );
  if (url.protocol === 'http:' && host !== 'www.anm.ro') {
    fail(
      'invalid-source-url',
      'Plain HTTP is only accepted for legacy official ANMDMR document links',
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    fail(
      'invalid-source-url',
      'Only HTTP(S) official source URLs are accepted',
    );
  }
}

async function downloadResource(
  spec: RemoteResourceSpec,
  filePath: string,
): Promise<DownloadedResource> {
  validateOfficialUrl(spec.url);
  const response = await fetch(spec.url, {
    headers: {
      'user-agent':
        'InterMED local RCP evidence pilot/0.1 (bounded private technical assessment)',
      accept:
        'application/pdf,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/html,*/*;q=0.1',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }).catch(() => fail('source-fetch-failed', 'Official source fetch failed'));
  if (!response.ok)
    fail(
      'source-fetch-failed',
      `Official source returned HTTP ${response.status}`,
    );
  if (response.url) validateOfficialUrl(response.url);
  if (!response.body)
    fail('source-fetch-failed', 'Official source response has no body');
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    totalBytes += value.length;
    if (totalBytes > MAX_RESOURCE_BYTES) {
      await reader.cancel().catch(() => undefined);
      fail('input-too-large', 'Official source exceeds byte bound');
    }
    chunks.push(value);
  }
  if (totalBytes === 0)
    fail('invalid-source', 'Official source response was empty');
  const buffer = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.length;
  }
  const digest = sha256(buffer);
  if (spec.expectedSha256 !== undefined && digest !== spec.expectedSha256) {
    fail(
      'input-metadata-mismatch',
      'Downloaded source SHA-256 does not match the manifest',
    );
  }
  await writeFile(filePath, buffer, { mode: 0o600 });
  await chmod(filePath, 0o600);
  return {
    spec,
    filePath,
    bytes: buffer,
    sha256: digest,
    retrievalTime: new Date().toISOString(),
  };
}

function normalizeHeader(value: string): string {
  return value
    .normalize('NFC')
    .toLowerCase()
    .replace(/[ăâ]/gu, 'a')
    .replace(/î/gu, 'i')
    .replace(/[șş]/gu, 's')
    .replace(/[țţ]/gu, 't')
    .replace(/\s+/gu, ' ')
    .trim();
}

async function parseAnmdmrWorkbookRows(
  bytes: Uint8Array,
): Promise<readonly AnmdmrMappingRow[]> {
  const result = await readFirstXlsxWorksheet(bytes, {
    maxRawBytes: MAX_RESOURCE_BYTES,
    maxRows: 40_000,
    maxColumns: 30,
  });
  if (!result.ok)
    fail('invalid-source', `ANMDMR workbook parse failed: ${result.code}`);
  const [header, ...rows] = result.rows;
  if (!header) fail('invalid-source', 'ANMDMR workbook is empty');
  const aliases = new Map<string, number>();
  const wanted: Readonly<Record<string, string>> = {
    'cod cim': 'cim',
    'denumire comerciala': 'commercialName',
    dci: 'dci',
    'forma farmaceutica': 'dosageForm',
    concentratie: 'strength',
    'nr / data ambalaj app': 'authorizationInfo',
    ambalaj: 'packaging',
    'data actualizare': 'updatedAt',
  };
  header.cells.forEach((cell, index) => {
    const key = wanted[normalizeHeader(cell)];
    if (key !== undefined) aliases.set(key, index);
  });
  for (const key of [
    'cim',
    'commercialName',
    'dci',
    'dosageForm',
    'strength',
    'authorizationInfo',
  ]) {
    if (!aliases.has(key))
      fail('invalid-source', `ANMDMR workbook column missing: ${key}`);
  }
  const cell = (rowCells: readonly string[], key: string): string | null => {
    const index = aliases.get(key);
    const value = index === undefined ? undefined : rowCells[index];
    const normalized = (value ?? '').normalize('NFC').trim();
    return normalized.length === 0 ? null : normalized;
  };
  const mapped: AnmdmrMappingRow[] = [];
  for (const row of rows) {
    const cim = cell(row.cells, 'cim');
    const commercialName = cell(row.cells, 'commercialName');
    const authorizationInfo = cell(row.cells, 'authorizationInfo');
    if (!cim || !commercialName || !authorizationInfo) continue;
    mapped.push({
      cim,
      commercialName,
      dci: cell(row.cells, 'dci'),
      dosageForm: cell(row.cells, 'dosageForm'),
      strength: cell(row.cells, 'strength'),
      authorizationInfo,
      packaging: cell(row.cells, 'packaging'),
      updatedAt: cell(row.cells, 'updatedAt'),
      sourceRowNumbers: [row.rowNumber],
    });
  }
  return mapped;
}

async function extractPdfPages(
  pdfPath: string,
  outputPath: string,
): Promise<readonly RcpPdfPageText[]> {
  const scriptPath = fileURLToPath(
    new URL('./rcp-pdf-text.py', import.meta.url),
  );
  try {
    await execFileAsync('python3', [scriptPath, pdfPath, outputPath], {
      timeout: 60_000,
      maxBuffer: 1024 * 1024,
    });
  } catch {
    fail(
      'pdf-extraction-failed',
      'Bounded PDF extraction failed or pypdf is unavailable',
    );
  }
  const raw = await readFile(outputPath);
  if (raw.length === 0 || raw.length > MAX_EXTRACTION_JSON_BYTES) {
    fail('input-too-large', 'Extracted page JSON exceeds byte bound');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    fail('pdf-extraction-failed', 'Extracted page JSON is unparseable');
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.pages)) {
    fail('pdf-extraction-failed', 'Extracted page JSON has unexpected shape');
  }
  const pages: RcpPdfPageText[] = [];
  for (const item of parsed.pages) {
    if (
      !isRecord(item) ||
      typeof item.pageNumber !== 'number' ||
      typeof item.text !== 'string'
    ) {
      fail(
        'pdf-extraction-failed',
        'Extracted page entry has unexpected shape',
      );
    }
    pages.push({ pageNumber: item.pageNumber, text: item.text });
  }
  return pages;
}

async function readJsonFile(
  filePath: string,
  maxBytes: number,
): Promise<unknown> {
  const bytes = await readFile(filePath);
  if (bytes.length === 0 || bytes.length > maxBytes)
    fail('input-too-large', 'JSON input exceeds byte bound');
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('invalid-json', 'JSON input is unparseable');
  }
}

function repositoryRoot(): string {
  return resolve(fileURLToPath(new URL('..', import.meta.url)));
}

function validateWorkdirOutsideRepository(workdir: string): void {
  const root = repositoryRoot();
  const resolved = resolve(workdir);
  if (resolved === root || resolved.startsWith(`${root}${sep}`)) {
    fail(
      'invalid-output-directory',
      'Private pilot output directory must be outside the repository',
    );
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function runPilot(
  manifestPath: string,
  workdir: string,
): Promise<number> {
  validateRcpLocalPathLexically(manifestPath);
  validateRcpLocalPathLexically(workdir);
  validateWorkdirOutsideRepository(workdir);
  const manifest = parseManifest(
    await readJsonFile(manifestPath, MAX_MANIFEST_BYTES),
  );
  if (!manifest.references.anmdmrWorkbook) {
    fail('invalid-manifest', 'anmdmrWorkbook reference is required');
  }
  if (
    manifest.documents.some((document) => document.emaEvidence !== undefined) &&
    !manifest.references.emaEparJson
  ) {
    fail('invalid-manifest', 'emaEparJson reference is required');
  }
  for (const reference of [
    manifest.references.anmdmrWorkbook,
    ...(manifest.references.anmdmrIndexPages ?? []),
    ...(manifest.references.emaEparJson
      ? [manifest.references.emaEparJson]
      : []),
    ...manifest.documents.map((document) => ({ url: document.officialUrl })),
  ]) {
    validateOfficialUrl(reference.url);
  }
  const resolvedWorkdir = resolve(workdir);
  const cacheDir = resolve(resolvedWorkdir, 'source-cache');
  const extractionDir = resolve(resolvedWorkdir, 'extracted-pages');
  await mkdir(cacheDir, { recursive: true });
  await mkdir(extractionDir, { recursive: true });

  const remoteSpecs: RemoteResourceSpec[] = [];
  if (manifest.references.anmdmrWorkbook)
    remoteSpecs.push(manifest.references.anmdmrWorkbook);
  for (const page of manifest.references.anmdmrIndexPages ?? [])
    remoteSpecs.push(page);
  if (manifest.references.emaEparJson)
    remoteSpecs.push(manifest.references.emaEparJson);
  for (const document of manifest.documents)
    remoteSpecs.push({ url: document.officialUrl });
  if (remoteSpecs.length > MAX_REMOTE_RESOURCES) {
    fail(
      'input-too-large',
      `At most ${MAX_REMOTE_RESOURCES} remote resources are allowed`,
    );
  }

  const downloads = new Map<string, DownloadedResource>();
  const delayMs = manifest.requestDelayMs ?? DEFAULT_REQUEST_DELAY_MS;
  for (const [index, spec] of remoteSpecs.entries()) {
    if (index > 0) await delay(delayMs);
    const key = spec.url;
    if (downloads.has(key)) continue;
    const filePath = resolve(
      cacheDir,
      `source-${String(downloads.size + 1).padStart(2, '0')}.bin`,
    );
    downloads.set(key, await downloadResource(spec, filePath));
  }

  const workbookSpec = manifest.references.anmdmrWorkbook;
  if (!workbookSpec)
    fail('invalid-manifest', 'anmdmrWorkbook reference is required');
  const workbookDownload = downloads.get(workbookSpec.url);
  if (!workbookDownload)
    fail('invalid-manifest', 'anmdmrWorkbook was not downloaded');
  const workbookRows = await parseAnmdmrWorkbookRows(workbookDownload.bytes);
  const htmlRows = (manifest.references.anmdmrIndexPages ?? []).flatMap(
    (page) => {
      const download = downloads.get(page.url);
      if (!download) return [];
      return parseAnmdmrHtmlRows(Buffer.from(download.bytes).toString('utf8'));
    },
  );

  const emaSpec = manifest.references.emaEparJson;
  const emaText = emaSpec
    ? Buffer.from(
        downloads.get(emaSpec.url)?.bytes ?? new Uint8Array(),
      ).toString('utf8')
    : '';

  const documents: RcpEvidenceDocumentInput[] = [];
  for (const [index, spec] of manifest.documents.entries()) {
    const documentSpec: RemoteResourceSpec = {
      url: spec.officialUrl,
      ...(spec.expectedSha256 === undefined
        ? {}
        : { expectedSha256: spec.expectedSha256 }),
    };
    const download = downloads.get(spec.officialUrl);
    if (!download) fail('source-fetch-failed', 'Document was not downloaded');
    if (
      documentSpec.expectedSha256 !== undefined &&
      download.sha256 !== documentSpec.expectedSha256
    ) {
      fail('input-metadata-mismatch', 'Document hash mismatch');
    }
    const extractionPath = resolve(
      extractionDir,
      `document-${String(index + 1).padStart(2, '0')}.json`,
    );
    const pages = await extractPdfPages(download.filePath, extractionPath);
    await chmod(extractionPath, 0o600);

    const mapping = resolveAnmdmrProductMapping(
      spec.productLookup,
      workbookRows,
      htmlRows,
      spec.officialUrl,
    );
    const evidenceRefs = [...mapping.product.mappingEvidenceRefs];
    let versionOrDate = spec.documentVersionOrDate ?? '';
    if (spec.emaEvidence !== undefined) {
      if (!emaSpec || emaText.length === 0)
        fail('invalid-manifest', 'emaEparJson reference is required');
      const validation = validateEmaDocumentReference(
        emaText,
        spec.emaEvidence,
        spec.officialUrl,
      );
      evidenceRefs.push(...validation.evidenceRefs);
      if (validation.status !== 'exact')
        evidenceRefs.push('ema-document-reference-unresolved');
      if (versionOrDate.length === 0 && validation.versionOrDate !== null) {
        versionOrDate = validation.versionOrDate;
      }
    }
    documents.push({
      documentId: spec.documentId,
      regulator: spec.regulator,
      jurisdiction: 'RO',
      documentType: spec.documentType,
      language: 'ro',
      officialUrl: spec.officialUrl,
      retrievalTime: download.retrievalTime,
      documentVersionOrDate: versionOrDate,
      sha256: download.sha256,
      product: {
        ...mapping.product,
        mappingEvidenceRefs: evidenceRefs,
      },
      sourceProductIngredientKeys: spec.sourceProductIngredientKeys,
      pages,
    });
  }

  const registry = buildEvidenceRegistry({
    crosswalk: manifest.crosswalk,
    gates: manifest.gates,
    documents,
  });
  const reviewExport = renderCandidateReviewExport(registry);
  const reviewPath = resolve(resolvedWorkdir, 'candidate-review-export.json');
  await writeFile(reviewPath, reviewExport, { encoding: 'utf8', mode: 0o600 });
  await chmod(reviewPath, 0o600);
  const summary = {
    ...summarizeRegistry(registry),
    input: {
      manifestVersion: manifest.manifestVersion,
      remoteResourceCount: downloads.size,
      documentCount: manifest.documents.length,
    },
    sourceHashes: Object.fromEntries(
      [...downloads.values()].map((download) => [
        download.spec.url,
        download.sha256,
      ]),
    ),
    outputFiles: {
      candidateReviewExport: 'candidate-review-export.json',
    },
  };
  const summaryPath = resolve(resolvedWorkdir, 'aggregate-summary.json');
  await writeFile(summaryPath, `${canonicalJson(summary)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await chmod(summaryPath, 0o600);
  process.stdout.write(`${canonicalJson(summary)}\n`);
  return 0;
}

function parseCli(argv: readonly string[]): {
  manifestPath: string;
  workdir: string;
} {
  let manifestPath = '';
  let workdir = '';
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = argv[index + 1];
    if (argument === '--manifest' && value) {
      manifestPath = value;
      index += 1;
    } else if (argument === '--workdir' && value) {
      workdir = value;
      index += 1;
    } else {
      fail(
        'invalid-local-arguments',
        'Usage: node scripts/rcp-evidence-pilot.ts --manifest /absolute/manifest.json --workdir /absolute/private-workdir',
      );
    }
  }
  if (!manifestPath || !workdir)
    fail(
      'invalid-local-arguments',
      'Both --manifest and --workdir are required',
    );
  return { manifestPath, workdir };
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const { manifestPath, workdir } = parseCli(process.argv.slice(2));
    process.exitCode = await runPilot(manifestPath, workdir);
  } catch (error) {
    if (error instanceof RcpPilotError) {
      process.stderr.write(
        `${JSON.stringify({ status: 'failed', code: error.code })}\n`,
      );
    } else {
      process.stderr.write(
        `${JSON.stringify({ status: 'failed', code: 'local-error' })}\n`,
      );
    }
    process.exitCode = 1;
  }
}
