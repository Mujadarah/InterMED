import {
  deriveStableId,
  evaluateSourcePermission,
  foldLegacyCedilla,
  INTERMED_ID_NAMESPACE,
  MEDICATION_CATALOGUE_SCHEMA_VERSION,
  MISSING,
  presentField,
  sealCatalogue,
  type DataSource,
  type DatasetVersion,
  type DosageForm,
  type FieldState,
  type Manufacturer,
  type MarketingAuthorizationHolder,
  type MedicationCatalogueSnapshot,
  type MedicationIngredient,
  type MedicationProduct,
  type SourcePermissionDecision,
  type SourcePermissionRecord,
  type SourceUse,
} from '@intermed/domain';
import { boundedIssues, hasControlCharacter } from './core';
import { compareKeys } from './keys';
import { normalizeKey } from './normalize';
import {
  readFirstXlsxWorksheet,
  type XlsxErrorCode,
  type XlsxReadOptions,
  type XlsxRow,
} from './xlsx-reader';

export const ANMDMR_DEFAULT_SOURCE_KEY = 'anmdmr.nomenclator';
export const ANMDMR_SOURCE_REFERENCE_URL =
  'https://nomenclator.anm.ro/files/nomenclator.xlsx';

export type AnmdmrColumnKey =
  | 'cim'
  | 'commercialName'
  | 'dci'
  | 'dosageForm'
  | 'strength'
  | 'atcCode'
  | 'therapeuticAction'
  | 'manufacturer'
  | 'marketingAuthorizationHolder'
  | 'packaging'
  | 'authorizationInfo'
  | 'prescription'
  | 'packVolume'
  | 'packValidity'
  | 'updatedAt';

const REQUIRED_COLUMNS: readonly AnmdmrColumnKey[] = [
  'cim',
  'commercialName',
  'dci',
  'dosageForm',
  'strength',
];

type AnmdmrOptionalColumnKey = Exclude<
  AnmdmrColumnKey,
  'cim' | 'commercialName'
>;

const OPTIONAL_TRACKED_FIELDS: readonly AnmdmrOptionalColumnKey[] = [
  'dci',
  'dosageForm',
  'strength',
  'atcCode',
  'therapeuticAction',
  'manufacturer',
  'marketingAuthorizationHolder',
  'packaging',
  'authorizationInfo',
  'prescription',
  'packVolume',
  'packValidity',
  'updatedAt',
];

const ALL_COMPARED_FIELDS: readonly AnmdmrColumnKey[] = [
  'cim',
  'commercialName',
  ...OPTIONAL_TRACKED_FIELDS,
];

const HEADER_ALIASES: Readonly<Record<string, AnmdmrColumnKey>> = {
  'cod cim': 'cim',
  cim: 'cim',
  'denumire comerciala': 'commercialName',
  dci: 'dci',
  'forma farmaceutica': 'dosageForm',
  concentratie: 'strength',
  'cod atc': 'atcCode',
  atc: 'atcCode',
  'actiune terapeutica': 'therapeuticAction',
  'firma / tara producatoare app': 'manufacturer',
  'firma/tara producatoare app': 'manufacturer',
  producator: 'manufacturer',
  'firma / tara detinatoare app': 'marketingAuthorizationHolder',
  'firma/tara detinatoare app': 'marketingAuthorizationHolder',
  'detinator app': 'marketingAuthorizationHolder',
  ambalaj: 'packaging',
  'nr / data ambalaj app': 'authorizationInfo',
  'nr/data ambalaj app': 'authorizationInfo',
  'nr / data app': 'authorizationInfo',
  'nr/data app': 'authorizationInfo',
  prescriptie: 'prescription',
  'volum ambalaj': 'packVolume',
  'valabilitate ambalaj': 'packValidity',
  'data actualizare': 'updatedAt',
};

const PLACEHOLDER_TOKENS = new Set(['', '-', '*', 'n/a', 'na', '—', '–']);

export interface AnmdmrXlsxImportOptions extends XlsxReadOptions {
  /** Logical source identifier (defaults to `anmdmr.nomenclator`). */
  readonly sourceKey?: string;
  /** Source version / snapshot date label (e.g. `2026-12-14`). */
  readonly sourceVersion: string;
  /** Canonical UTC instant for provenance (e.g. `2026-12-14T10:00:00Z`). */
  readonly importedAt: string;
  /**
   * Optional canonical `Date.prototype.toISOString()` instant for
   * `evaluateSourcePermission` (defaults to `importedAt`).
   */
  readonly permissionNow?: string;
  /** Optional trusted permission record evaluated via `evaluateSourcePermission`. */
  readonly permissionRecord?: SourcePermissionRecord | null;
  /** Requested source use for rights evaluation (defaults to `transformation`). */
  readonly permissionUse?: SourceUse;
  /**
   * When true, fail closed if `evaluateSourcePermission` does not return
   * `permitted`. Defaults to false for offline dry-run inspection while still
   * evaluating and reporting `rightsDecision` honestly.
   */
  readonly requirePermittedRights?: boolean;
}

export type AnmdmrFieldMap = Readonly<
  Record<AnmdmrColumnKey, FieldState<string>>
>;

export interface AnmdmrAcceptedRecord {
  /** Canonical normalized CIM key used for deduplication and ordering. */
  readonly cimKey: string;
  /** Exact CIM code as supplied by the workbook (NFC). */
  readonly cim: string;
  /** Exact commercial name as supplied by the workbook (NFC). */
  readonly commercialName: string;
  readonly dci: FieldState<string>;
  readonly dosageForm: FieldState<string>;
  readonly strength: FieldState<string>;
  readonly atcCode: FieldState<string>;
  readonly therapeuticAction: FieldState<string>;
  readonly manufacturer: FieldState<string>;
  readonly marketingAuthorizationHolder: FieldState<string>;
  readonly packaging: FieldState<string>;
  readonly authorizationInfo: FieldState<string>;
  readonly prescription: FieldState<string>;
  readonly packVolume: FieldState<string>;
  readonly packValidity: FieldState<string>;
  readonly updatedAt: FieldState<string>;
  /** 1-based Excel row numbers that produced this record (sorted ascending). */
  readonly sourceRowNumbers: readonly number[];
  /** Number of identical duplicate rows collapsed into this record. */
  readonly identicalDuplicateCount: number;
  /** Non-inferring ambiguity codes detected on preserved fields. */
  readonly ambiguityCodes: readonly string[];
}

export type AnmdmrQuarantineRowReason =
  'missing-cim' | 'invalid-cim' | 'missing-commercial-name' | 'conflicting-cim';

export interface AnmdmrQuarantinedRow {
  readonly rowNumber: number;
  readonly cimKey: string | null;
  readonly cim: string | null;
  readonly reason: AnmdmrQuarantineRowReason;
  readonly conflictingFields?: readonly AnmdmrColumnKey[];
  readonly conflictingUnmappedHeaders?: readonly string[];
  readonly fields: AnmdmrFieldMap;
}

export interface AnmdmrCimConflictSummary {
  readonly cimKey: string;
  readonly cimValues: readonly string[];
  readonly conflictingFields: readonly AnmdmrColumnKey[];
  readonly conflictingUnmappedHeaders?: readonly string[];
  readonly rowNumbers: readonly number[];
  readonly rowCount: number;
}

export interface AnmdmrImportTotals {
  readonly totalDataRows: number;
  readonly uniqueCims: number;
  readonly acceptedProducts: number;
  readonly identicalDuplicatesCollapsed: number;
  readonly quarantinedRows: number;
  readonly conflictingCimGroups: number;
  readonly invalidRows: number;
  readonly missingFieldCounts: Readonly<Record<string, number>>;
  readonly ambiguousFieldCounts: Readonly<Record<string, number>>;
}

export interface AnmdmrHeaderMapping {
  readonly matched: Readonly<Partial<Record<AnmdmrColumnKey, number>>>;
  readonly originalHeaders: readonly string[];
  readonly unmappedHeaders: readonly string[];
}

export type AnmdmrImportRejectReason =
  | XlsxErrorCode
  | 'rights-not-permitted'
  | 'missing-required-columns'
  | 'duplicate-header-column'
  | 'no-data-rows';

export interface AnmdmrImportRejected {
  readonly status: 'rejected';
  readonly dryRun: true;
  readonly publishable: false;
  readonly sourceKey: string;
  readonly sourceVersion: string;
  readonly rightsDecision: SourcePermissionDecision;
  readonly coverage: 'incomplete';
  readonly reason: AnmdmrImportRejectReason;
  readonly issues: readonly string[];
}

export interface AnmdmrImportCompleted {
  readonly status: 'completed';
  readonly dryRun: true;
  readonly publishable: false;
  readonly sourceKey: string;
  readonly sourceVersion: string;
  readonly importedAt: string;
  readonly sheetName: string;
  readonly sheetPath: string;
  readonly rightsDecision: SourcePermissionDecision;
  readonly coverage: 'complete' | 'incomplete';
  readonly headerMapping: AnmdmrHeaderMapping;
  readonly totals: AnmdmrImportTotals;
  readonly accepted: readonly AnmdmrAcceptedRecord[];
  readonly quarantined: readonly AnmdmrQuarantinedRow[];
  readonly conflicts: readonly AnmdmrCimConflictSummary[];
  readonly issues: readonly string[];
}

export type AnmdmrXlsxImportResult =
  AnmdmrImportCompleted | AnmdmrImportRejected;

interface ParsedRowDraft {
  readonly rowNumber: number;
  readonly cimKey: string | null;
  readonly cim: string | null;
  readonly commercialName: string | null;
  readonly invalidReason:
    'missing-cim' | 'invalid-cim' | 'missing-commercial-name' | null;
  readonly fields: AnmdmrFieldMap;
  /** Internal raw row cells for full-row reconciliation; never exposed in outputs. */
  readonly rawCells: readonly string[];
}

const DIACRITIC_FOLD: Readonly<Record<string, string>> = {
  ă: 'a',
  â: 'a',
  î: 'i',
  ș: 's',
  ț: 't',
};

/** Normalize a worksheet header cell for accent- and cedilla-insensitive lookup. */
export function normalizeAnmdmrHeader(raw: string): string {
  const folded = foldLegacyCedilla(raw).normalize('NFC').toLowerCase().trim();
  let out = '';
  let previousSpace = false;
  for (const char of folded) {
    const code = char.codePointAt(0) ?? 0;
    const isSpace =
      code === 32 || code === 9 || code === 10 || code === 13 || code === 160;
    if (isSpace) {
      if (!previousSpace && out.length > 0) {
        out += ' ';
        previousSpace = true;
      }
      continue;
    }
    previousSpace = false;
    out += DIACRITIC_FOLD[char] ?? char;
  }
  return out.endsWith(' ') ? out.slice(0, -1) : out;
}

/** Map row 1 header cells to canonical ANMDMR columns, failing closed on gaps/dupes. */
function mapHeaders(headerCells: readonly string[]):
  | { readonly ok: true; readonly mapping: AnmdmrHeaderMapping }
  | {
      readonly ok: false;
      readonly reason: 'missing-required-columns' | 'duplicate-header-column';
      readonly issues: readonly string[];
    } {
  const matched: Partial<Record<AnmdmrColumnKey, number>> = {};
  const unmappedHeaders: string[] = [];
  const duplicates: string[] = [];

  for (let index = 0; index < headerCells.length; index += 1) {
    const raw = (headerCells[index] ?? '').normalize('NFC').trim();
    if (raw.length === 0) continue;
    const normalized = normalizeAnmdmrHeader(raw);
    const columnKey = HEADER_ALIASES[normalized];
    if (!columnKey) {
      unmappedHeaders.push(raw);
      continue;
    }
    if (matched[columnKey] !== undefined) {
      duplicates.push(`duplicate-header:${columnKey}`);
      continue;
    }
    matched[columnKey] = index;
  }

  if (duplicates.length > 0) {
    return {
      ok: false,
      reason: 'duplicate-header-column',
      issues: boundedIssues(duplicates),
    };
  }

  const missing = REQUIRED_COLUMNS.filter((key) => matched[key] === undefined);
  if (missing.length > 0) {
    return {
      ok: false,
      reason: 'missing-required-columns',
      issues: boundedIssues(missing.map((key) => `missing-column:${key}`)),
    };
  }

  return {
    ok: true,
    mapping: {
      matched,
      originalHeaders: headerCells.map((cell) => cell.normalize('NFC').trim()),
      unmappedHeaders,
    },
  };
}

/** Normalize to NFC only when non-ASCII code units are present. */
function normalizeNfcFast(value: string): string {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) >= 0x80) return value.normalize('NFC');
  }
  return value;
}

/** Convert an optional cell string to FieldState without inferring values. */
function toOptionalField(raw: string | undefined): FieldState<string> {
  if (raw === undefined) return MISSING;
  const normalized = normalizeNfcFast(raw);
  const trimmed = normalized.trim();
  if (PLACEHOLDER_TOKENS.has(trimmed.toLowerCase())) return MISSING;
  return presentField(normalized);
}

/** Detect non-inferring ambiguity markers on preserved DCI and strength text. */
function detectFieldAmbiguities(fields: AnmdmrFieldMap): readonly string[] {
  const codes: string[] = [];
  if (fields.dci.status === 'present') {
    const text = fields.dci.value;
    if (text.includes('+') || text.includes('/') || text.includes(';')) {
      codes.push('combination-dci-unsplit');
    }
  }
  if (fields.strength.status === 'present') {
    const text = fields.strength.value;
    if (text.includes('+') || text.includes(';')) {
      codes.push('multi-component-strength-unparsed');
    }
  }
  return codes;
}

/** Extract and validate one worksheet data row into a typed draft. */
function parseDataRow(
  row: XlsxRow,
  matched: Readonly<Partial<Record<AnmdmrColumnKey, number>>>,
): ParsedRowDraft {
  const cellOf = (key: AnmdmrColumnKey): string | undefined => {
    const index = matched[key];
    return index === undefined ? undefined : row.cells[index];
  };

  const rawCim = normalizeNfcFast(cellOf('cim') ?? '');
  const trimmedCim = rawCim.trim();
  const rawName = normalizeNfcFast(cellOf('commercialName') ?? '');
  const trimmedName = rawName.trim();

  let invalidReason: ParsedRowDraft['invalidReason'] = null;
  let cim: string | null = null;
  let cimKey: string | null = null;
  if (
    trimmedCim.length === 0 ||
    PLACEHOLDER_TOKENS.has(trimmedCim.toLowerCase())
  ) {
    invalidReason = 'missing-cim';
  } else if (hasControlCharacter(trimmedCim)) {
    invalidReason = 'invalid-cim';
  } else {
    cim = rawCim;
    cimKey = normalizeKey(trimmedCim);
  }

  let commercialName: string | null = null;
  if (
    trimmedName.length === 0 ||
    PLACEHOLDER_TOKENS.has(trimmedName.toLowerCase())
  ) {
    if (invalidReason === null) invalidReason = 'missing-commercial-name';
  } else {
    commercialName = rawName;
  }

  const fields: AnmdmrFieldMap = {
    cim: cim !== null ? presentField(cim) : MISSING,
    commercialName:
      commercialName !== null ? presentField(commercialName) : MISSING,
    dci: toOptionalField(cellOf('dci')),
    dosageForm: toOptionalField(cellOf('dosageForm')),
    strength: toOptionalField(cellOf('strength')),
    atcCode: toOptionalField(cellOf('atcCode')),
    therapeuticAction: toOptionalField(cellOf('therapeuticAction')),
    manufacturer: toOptionalField(cellOf('manufacturer')),
    marketingAuthorizationHolder: toOptionalField(
      cellOf('marketingAuthorizationHolder'),
    ),
    packaging: toOptionalField(cellOf('packaging')),
    authorizationInfo: toOptionalField(cellOf('authorizationInfo')),
    prescription: toOptionalField(cellOf('prescription')),
    packVolume: toOptionalField(cellOf('packVolume')),
    packValidity: toOptionalField(cellOf('packValidity')),
    updatedAt: toOptionalField(cellOf('updatedAt')),
  };

  return {
    rowNumber: row.rowNumber,
    cimKey,
    cim,
    commercialName,
    invalidReason,
    fields,
    rawCells: row.cells,
  };
}

/** Deterministic string signature for one FieldState value. */
function fieldSignature(field: FieldState<string>): string {
  if (field.status === 'present') return `p:${field.value}`;
  if (field.status === 'unknown') return `u:${field.reason}`;
  return 'm';
}

/** Identify which mapped fields differ across rows sharing one CIM key. */
function findConflictingFields(
  group: readonly ParsedRowDraft[],
): readonly AnmdmrColumnKey[] {
  const first = group[0];
  if (!first || group.length < 2) return [];
  const differing: AnmdmrColumnKey[] = [];
  for (const key of ALL_COMPARED_FIELDS) {
    const baseline = fieldSignature(first.fields[key]);
    for (let index = 1; index < group.length; index += 1) {
      const candidate = group[index];
      if (candidate && fieldSignature(candidate.fields[key]) !== baseline) {
        differing.push(key);
        break;
      }
    }
  }
  return differing;
}

/** Canonicalize a raw unmapped cell value for equality comparison only. */
function canonicalizeUnmappedCell(raw: string | undefined): string {
  if (raw === undefined || raw.length === 0) return '';
  return normalizeNfcFast(raw).trim();
}

/** Identify which unmapped source columns differ across rows sharing one CIM key. */
function findConflictingUnmappedHeaders(
  group: readonly ParsedRowDraft[],
  originalHeaders: readonly string[],
  matchedIndices: ReadonlySet<number>,
): readonly string[] {
  const first = group[0];
  if (!first || group.length < 2) return [];

  let maxCols = originalHeaders.length;
  for (const item of group) {
    if (item.rawCells.length > maxCols) maxCols = item.rawCells.length;
  }

  const differing = new Set<string>();
  for (let col = 0; col < maxCols; col += 1) {
    if (matchedIndices.has(col)) continue;
    const baseline = canonicalizeUnmappedCell(first.rawCells[col]);
    for (let index = 1; index < group.length; index += 1) {
      const candidate = group[index];
      if (
        candidate &&
        canonicalizeUnmappedCell(candidate.rawCells[col]) !== baseline
      ) {
        const header = originalHeaders[col];
        differing.add(
          header !== undefined && header.length > 0
            ? header
            : `column-${col + 1}`,
        );
        break;
      }
    }
  }
  return [...differing].sort(compareKeys);
}

/** Construct one accepted record from a homogeneous valid CIM group. */
function buildAcceptedRecord(
  cimKey: string,
  first: ParsedRowDraft,
  group: readonly ParsedRowDraft[],
): AnmdmrAcceptedRecord {
  const rowNumbers = group.map((item) => item.rowNumber).sort((a, b) => a - b);
  return {
    cimKey,
    cim: first.cim ?? '',
    commercialName: first.commercialName ?? '',
    dci: first.fields.dci,
    dosageForm: first.fields.dosageForm,
    strength: first.fields.strength,
    atcCode: first.fields.atcCode,
    therapeuticAction: first.fields.therapeuticAction,
    manufacturer: first.fields.manufacturer,
    marketingAuthorizationHolder: first.fields.marketingAuthorizationHolder,
    packaging: first.fields.packaging,
    authorizationInfo: first.fields.authorizationInfo,
    prescription: first.fields.prescription,
    packVolume: first.fields.packVolume,
    packValidity: first.fields.packValidity,
    updatedAt: first.fields.updatedAt,
    sourceRowNumbers: rowNumbers,
    identicalDuplicateCount: group.length - 1,
    ambiguityCodes: detectFieldAmbiguities(first.fields),
  };
}

/** Partition grouped CIM rows into accepted records and quarantined conflicts. */
function reconcileCimGroups(
  byCim: Map<string, ParsedRowDraft[]>,
  quarantined: AnmdmrQuarantinedRow[],
  headerMapping: AnmdmrHeaderMapping,
): {
  readonly accepted: AnmdmrAcceptedRecord[];
  readonly conflicts: AnmdmrCimConflictSummary[];
  readonly identicalDuplicatesCollapsed: number;
  readonly invalidRowsInGroups: number;
} {
  const accepted: AnmdmrAcceptedRecord[] = [];
  const conflicts: AnmdmrCimConflictSummary[] = [];
  const matchedIndices = new Set<number>(
    Object.values(headerMapping.matched).filter(
      (index): index is number => index !== undefined,
    ),
  );
  let identicalDuplicatesCollapsed = 0;
  let invalidRowsInGroups = 0;

  for (const [cimKey, group] of byCim.entries()) {
    const conflictingFields = findConflictingFields(group);
    const conflictingUnmappedHeaders = findConflictingUnmappedHeaders(
      group,
      headerMapping.originalHeaders,
      matchedIndices,
    );
    if (conflictingFields.length > 0 || conflictingUnmappedHeaders.length > 0) {
      const cimValues = [
        ...new Set(
          group
            .map((item) => item.cim)
            .filter((value): value is string => value !== null),
        ),
      ].sort(compareKeys);
      const rowNumbers = group
        .map((item) => item.rowNumber)
        .sort((a, b) => a - b);
      const unmappedMeta =
        conflictingUnmappedHeaders.length > 0
          ? { conflictingUnmappedHeaders }
          : {};
      conflicts.push({
        cimKey,
        cimValues,
        conflictingFields,
        ...unmappedMeta,
        rowNumbers,
        rowCount: group.length,
      });
      for (const item of group) {
        quarantined.push({
          rowNumber: item.rowNumber,
          cimKey,
          cim: item.cim,
          reason: 'conflicting-cim',
          conflictingFields,
          ...unmappedMeta,
          fields: item.fields,
        });
      }
      continue;
    }

    const first = group[0];
    if (!first) continue;
    if (first.invalidReason !== null) {
      invalidRowsInGroups += group.length;
      for (const item of group) {
        quarantined.push({
          rowNumber: item.rowNumber,
          cimKey,
          cim: item.cim,
          reason: item.invalidReason ?? 'missing-commercial-name',
          fields: item.fields,
        });
      }
      continue;
    }

    identicalDuplicatesCollapsed += group.length - 1;
    accepted.push(buildAcceptedRecord(cimKey, first, group));
  }

  accepted.sort((a, b) => compareKeys(a.cimKey, b.cimKey));
  conflicts.sort((a, b) => compareKeys(a.cimKey, b.cimKey));
  return {
    accepted,
    conflicts,
    identicalDuplicatesCollapsed,
    invalidRowsInGroups,
  };
}

/** Tally missing optional fields and ambiguity codes across accepted products. */
function computeFieldTallies(accepted: readonly AnmdmrAcceptedRecord[]): {
  readonly missingFieldCounts: Readonly<Record<string, number>>;
  readonly ambiguousFieldCounts: Readonly<Record<string, number>>;
} {
  const missingCounts: Record<string, number> = {};
  const ambiguousCounts: Record<string, number> = {};
  for (const record of accepted) {
    for (const key of OPTIONAL_TRACKED_FIELDS) {
      if (record[key].status === 'missing') {
        missingCounts[key] = (missingCounts[key] ?? 0) + 1;
      }
    }
    for (const code of record.ambiguityCodes) {
      ambiguousCounts[code] = (ambiguousCounts[code] ?? 0) + 1;
    }
  }
  return {
    missingFieldCounts: missingCounts,
    ambiguousFieldCounts: ambiguousCounts,
  };
}

/** Group parsed worksheet data rows by canonical CIM key and quarantine invalid CIM rows. */
function groupDataRows(
  dataRows: readonly XlsxRow[],
  matched: Readonly<Partial<Record<AnmdmrColumnKey, number>>>,
): {
  readonly byCim: Map<string, ParsedRowDraft[]>;
  readonly quarantined: AnmdmrQuarantinedRow[];
  readonly invalidRowsWithoutCim: number;
} {
  const byCim = new Map<string, ParsedRowDraft[]>();
  const quarantined: AnmdmrQuarantinedRow[] = [];
  let invalidRowsWithoutCim = 0;

  for (const row of dataRows) {
    const draft = parseDataRow(row, matched);
    if (draft.cimKey === null) {
      invalidRowsWithoutCim += 1;
      quarantined.push({
        rowNumber: draft.rowNumber,
        cimKey: null,
        cim: null,
        reason: draft.invalidReason ?? 'missing-cim',
        fields: draft.fields,
      });
      continue;
    }
    const existing = byCim.get(draft.cimKey);
    if (existing) existing.push(draft);
    else byCim.set(draft.cimKey, [draft]);
  }
  return { byCim, quarantined, invalidRowsWithoutCim };
}

/** Build bounded issue summary codes for a completed dry-run import. */
function buildCompletedIssues(
  rightsDecision: SourcePermissionDecision,
  identicalDuplicatesCollapsed: number,
  conflictCount: number,
  invalidRows: number,
): readonly string[] {
  const issues: string[] = [];
  if (rightsDecision !== 'permitted') issues.push(`rights:${rightsDecision}`);
  if (identicalDuplicatesCollapsed > 0) {
    issues.push(
      `identical-duplicates-collapsed:${identicalDuplicatesCollapsed}`,
    );
  }
  if (conflictCount > 0) {
    issues.push(`conflicting-cim-groups:${conflictCount}`);
  }
  if (invalidRows > 0) issues.push(`invalid-rows-quarantined:${invalidRows}`);
  return boundedIssues(issues);
}

/**
 * Server-side / dry-run official ANMDMR XLSX import adapter.
 *
 * Parses an ANMDMR-shaped XLSX workbook from raw bytes, evaluates source rights
 * via `evaluateSourcePermission`, preserves exact CIM and original clinical
 * strings without inference, collapses identical duplicates deterministically,
 * and quarantines ALL rows for any conflicting CIM (no last-write-wins).
 */
export async function adaptAnmdmrXlsx(
  bytes: Uint8Array,
  options: AnmdmrXlsxImportOptions,
): Promise<AnmdmrXlsxImportResult> {
  const sourceKey = options.sourceKey ?? ANMDMR_DEFAULT_SOURCE_KEY;
  const sourceVersion = options.sourceVersion;
  const permissionUse = options.permissionUse ?? 'transformation';
  const rightsDecision = evaluateSourcePermission(
    options.permissionRecord ?? null,
    { sourceKey, sourceVersion, use: permissionUse },
    options.permissionNow ?? options.importedAt,
  );

  const reject = (
    reason: AnmdmrImportRejectReason,
    issues: readonly string[],
  ): AnmdmrImportRejected => ({
    status: 'rejected',
    dryRun: true,
    publishable: false,
    sourceKey,
    sourceVersion,
    rightsDecision,
    coverage: 'incomplete',
    reason,
    issues: boundedIssues(issues),
  });

  if (
    options.requirePermittedRights === true &&
    rightsDecision !== 'permitted'
  ) {
    return reject('rights-not-permitted', [`rights:${rightsDecision}`]);
  }

  const readResult = await readFirstXlsxWorksheet(bytes, options);
  if (!readResult.ok) {
    return reject(readResult.code, [`${readResult.code}:${readResult.detail}`]);
  }

  const [headerRow, ...dataRows] = readResult.rows;
  if (!headerRow) return reject('empty-worksheet', ['empty-worksheet']);
  const headerResult = mapHeaders(headerRow.cells);
  if (!headerResult.ok) return reject(headerResult.reason, headerResult.issues);
  if (dataRows.length === 0) return reject('no-data-rows', ['no-data-rows']);

  const { byCim, quarantined, invalidRowsWithoutCim } = groupDataRows(
    dataRows,
    headerResult.mapping.matched,
  );
  const reconciled = reconcileCimGroups(
    byCim,
    quarantined,
    headerResult.mapping,
  );
  quarantined.sort(
    (a, b) =>
      compareKeys(a.cimKey ?? '', b.cimKey ?? '') || a.rowNumber - b.rowNumber,
  );

  const invalidRows = invalidRowsWithoutCim + reconciled.invalidRowsInGroups;
  const quarantinedRows = quarantined.length;
  const { missingFieldCounts, ambiguousFieldCounts } = computeFieldTallies(
    reconciled.accepted,
  );
  const coverage: 'complete' | 'incomplete' =
    quarantinedRows > 0 || invalidRows > 0 || reconciled.accepted.length === 0
      ? 'incomplete'
      : 'complete';

  return {
    status: 'completed',
    dryRun: true,
    publishable: false,
    sourceKey,
    sourceVersion,
    importedAt: options.importedAt,
    sheetName: readResult.sheetName,
    sheetPath: readResult.sheetPath,
    rightsDecision,
    coverage,
    headerMapping: headerResult.mapping,
    totals: {
      totalDataRows: dataRows.length,
      uniqueCims: byCim.size,
      acceptedProducts: reconciled.accepted.length,
      identicalDuplicatesCollapsed: reconciled.identicalDuplicatesCollapsed,
      quarantinedRows,
      conflictingCimGroups: reconciled.conflicts.length,
      invalidRows,
      missingFieldCounts,
      ambiguousFieldCounts,
    },
    accepted: reconciled.accepted,
    quarantined,
    conflicts: reconciled.conflicts,
    issues: buildCompletedIssues(
      rightsDecision,
      reconciled.identicalDuplicatesCollapsed,
      reconciled.conflicts.length,
      invalidRows,
    ),
  };
}

export interface DryRunSnapshotOptions {
  readonly dataset?: string;
  readonly minimumClientVersion?: string;
  readonly sourceUrl?: string;
}

/** Derive a canonical domain ID or throw when key inputs violate invariants. */
function mustDeriveId<K extends Parameters<typeof deriveStableId>[0]>(
  kind: K,
  sourceKey: string,
  recordKey: string,
) {
  const derived = deriveStableId(kind, sourceKey, recordKey);
  if (!derived.ok) {
    throw new Error(`Unable to derive stable ${kind} id for ${recordKey}`);
  }
  return derived.id;
}

/** Build the unapproved DataSource metadata for a dry-run snapshot. */
function buildDryRunDataSource(
  result: AnmdmrImportCompleted,
  sourceKey: string,
  sourceId: DataSource['id'],
  sourceUrl: string,
): DataSource {
  return {
    id: sourceId,
    sourceKey,
    name: 'ANMDMR Nomenclator (dry-run)',
    authority: 'ANMDMR',
    jurisdiction: presentField('RO'),
    url: sourceUrl,
    licenseOrPermissionReference: MISSING,
    rightsStatus: 'unresolved',
    allowedUses: [],
    prohibitedUses: ['redistribution', 'server-storage', 'commercial-use'],
    permissionExpiresAt: MISSING,
    attributionRequirements: MISSING,
    expectedUpdateCadence: MISSING,
    importMethod: 'xlsx-dry-run-adapter',
    coverageDescription:
      result.coverage === 'complete'
        ? 'Dry-run complete workbook projection (unapproved)'
        : 'Dry-run incomplete workbook projection with quarantined rows (unapproved)',
    reviewOwner: 'unassigned',
    reviewedAt: result.importedAt,
  };
}

/** Intern a dosage form entity by normalized key and return its FieldState ID. */
function internDosageForm(
  field: FieldState<string>,
  map: Map<string, DosageForm>,
  sourceKey: string,
  sourceId: DataSource['id'],
  datasetVersionId: DatasetVersion['id'],
): FieldState<DosageForm['id']> {
  if (field.status !== 'present') return MISSING;
  const key = normalizeKey(field.value.trim());
  let form = map.get(key);
  if (!form) {
    form = {
      id: mustDeriveId('DosageForm', sourceKey, key),
      displayName: field.value,
      originalSourceText: field.value,
      externalCode: MISSING,
      sourceId,
      datasetVersionId,
      sourceRecordKey: key,
    };
    map.set(key, form);
  }
  return presentField(form.id);
}

/** Intern a manufacturer entity by normalized key. */
function internManufacturer(
  field: FieldState<string>,
  map: Map<string, Manufacturer>,
  sourceKey: string,
  sourceId: DataSource['id'],
  datasetVersionId: DatasetVersion['id'],
): readonly Manufacturer['id'][] {
  if (field.status !== 'present') return [];
  const key = normalizeKey(field.value.trim());
  let mfg = map.get(key);
  if (!mfg) {
    mfg = {
      id: mustDeriveId('Manufacturer', sourceKey, key),
      name: field.value,
      country: MISSING,
      sourceId,
      sourceEntityId: MISSING,
      datasetVersionId,
      sourceRecordKey: key,
    };
    map.set(key, mfg);
  }
  return [mfg.id];
}

/** Intern a marketing authorization holder entity by normalized key. */
function internHolder(
  field: FieldState<string>,
  map: Map<string, MarketingAuthorizationHolder>,
  sourceKey: string,
  sourceId: DataSource['id'],
  datasetVersionId: DatasetVersion['id'],
): FieldState<MarketingAuthorizationHolder['id']> {
  if (field.status !== 'present') return MISSING;
  const key = normalizeKey(field.value.trim());
  let holder = map.get(key);
  if (!holder) {
    holder = {
      id: mustDeriveId('MarketingAuthorizationHolder', sourceKey, key),
      name: field.value,
      country: MISSING,
      sourceId,
      sourceEntityId: MISSING,
      datasetVersionId,
      sourceRecordKey: key,
    };
    map.set(key, holder);
  }
  return presentField(holder.id);
}

/** Project accepted ANMDMR records into normalized domain entity lists. */
function projectDryRunEntities(
  result: AnmdmrImportCompleted,
  sourceKey: string,
  sourceId: DataSource['id'],
  datasetVersionId: DatasetVersion['id'],
) {
  const dosageFormByKey = new Map<string, DosageForm>();
  const manufacturerByKey = new Map<string, Manufacturer>();
  const holderByKey = new Map<string, MarketingAuthorizationHolder>();
  const products: MedicationProduct[] = [];
  const medicationIngredients: MedicationIngredient[] = [];

  for (const record of result.accepted) {
    const productId = mustDeriveId(
      'MedicationProduct',
      sourceKey,
      record.cimKey,
    );
    products.push({
      id: productId,
      sourceId,
      sourceProductId: record.cim,
      cim: presentField(record.cim),
      commercialName: record.commercialName,
      originalDciText: record.dci,
      strengthText: record.strength,
      dosageFormId: internDosageForm(
        record.dosageForm,
        dosageFormByKey,
        sourceKey,
        sourceId,
        datasetVersionId,
      ),
      route: MISSING,
      atcCodeIds: [],
      manufacturerIds: internManufacturer(
        record.manufacturer,
        manufacturerByKey,
        sourceKey,
        sourceId,
        datasetVersionId,
      ),
      marketingAuthorizationHolderId: internHolder(
        record.marketingAuthorizationHolder,
        holderByKey,
        sourceKey,
        sourceId,
        datasetVersionId,
      ),
      authorizationNumber: MISSING,
      authorizationDate: MISSING,
      authorizationStatus: MISSING,
      presentationOrPackDescription: record.packaging,
      regulatoryDocumentIds: [],
      sourceVersion: result.sourceVersion,
      datasetVersionId,
      firstSeenAt: result.importedAt,
      lastSeenAt: result.importedAt,
      status: 'unresolved',
    });

    if (record.dci.status === 'present') {
      medicationIngredients.push({
        id: mustDeriveId('MedicationIngredient', sourceKey, record.cimKey),
        productId,
        ingredientId: MISSING,
        sourceIngredientText: record.dci.value,
        strengthValue: MISSING,
        strengthValueNormalized: MISSING,
        strengthUnit: MISSING,
        denominatorValue: MISSING,
        denominatorValueNormalized: MISSING,
        denominatorUnit: MISSING,
        strengthOriginalText: record.strength,
        mappingStatus: 'unresolved',
        mappingVersion: result.sourceVersion,
        sourceId,
        datasetVersionId,
        sourceRecordKey: record.cimKey,
      });
    }
  }

  return {
    products,
    medicationIngredients,
    dosageForms: [...dosageFormByKey.values()].sort((a, b) =>
      compareKeys(a.sourceRecordKey, b.sourceRecordKey),
    ),
    manufacturers: [...manufacturerByKey.values()].sort((a, b) =>
      compareKeys(a.sourceRecordKey, b.sourceRecordKey),
    ),
    marketingAuthorizationHolders: [...holderByKey.values()].sort((a, b) =>
      compareKeys(a.sourceRecordKey, b.sourceRecordKey),
    ),
  };
}

/**
 * Project a completed dry-run ANMDMR XLSX import result into a non-publishable
 * sealed `@intermed/domain` `MedicationCatalogueSnapshot`.
 *
 * Preserves exact CIM, original names, strengths, dosage forms, and unresolved
 * ingredient text without inferring clinical values or relabeling data as
 * synthetic. Official ATC codes are not coerced into `synthetic-illustrative`.
 */
export function buildDryRunCatalogueSnapshot(
  result: AnmdmrImportCompleted,
  options: DryRunSnapshotOptions = {},
): MedicationCatalogueSnapshot {
  const dataset = options.dataset ?? 'anmdmr-dry-run';
  const minimumClientVersion = options.minimumClientVersion ?? '0.0.0';
  const sourceKey = normalizeKey(result.sourceKey);
  const versionKey = `dryrun-${normalizeKey(result.sourceVersion)}`;
  const sourceId = mustDeriveId('DataSource', INTERMED_ID_NAMESPACE, sourceKey);
  const datasetVersionId = mustDeriveId(
    'DatasetVersion',
    sourceKey,
    versionKey,
  );

  const dataSource = buildDryRunDataSource(
    result,
    sourceKey,
    sourceId,
    options.sourceUrl ?? ANMDMR_SOURCE_REFERENCE_URL,
  );
  const entities = projectDryRunEntities(
    result,
    sourceKey,
    sourceId,
    datasetVersionId,
  );

  const datasetVersion: DatasetVersion = {
    id: datasetVersionId,
    dataset,
    sourceIds: [sourceId],
    upstreamVersion: presentField(result.sourceVersion),
    version: versionKey,
    publishedAt: MISSING,
    upstreamPublishedAt: MISSING,
    importedAt: result.importedAt,
    checksum: '',
    schemaVersion: MEDICATION_CATALOGUE_SCHEMA_VERSION,
    minimumClientVersion,
    recordCounts: {
      dataSources: 0,
      datasetVersions: 0,
      products: 0,
      activeIngredients: 0,
      medicationIngredients: 0,
      atcCodes: 0,
      dosageForms: 0,
      manufacturers: 0,
      marketingAuthorizationHolders: 0,
      regulatoryDocuments: 0,
    },
    coverage: result.coverage,
    rightsApprovalReference: 'not-approved',
    clinicalReviewReference: 'not-reviewed',
    previousVersionId: MISSING,
    status: 'staging',
  };

  return sealCatalogue({
    dataSources: [dataSource],
    datasetVersions: [datasetVersion],
    products: entities.products,
    activeIngredients: [],
    medicationIngredients: entities.medicationIngredients,
    atcCodes: [],
    dosageForms: entities.dosageForms,
    manufacturers: entities.manufacturers,
    marketingAuthorizationHolders: entities.marketingAuthorizationHolders,
    regulatoryDocuments: [],
  });
}
