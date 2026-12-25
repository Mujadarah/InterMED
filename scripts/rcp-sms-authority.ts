import { failPilot } from './rcp-pilot-error.ts';
import type {
  RcpCrosswalkEntry,
  RcpCrosswalkIdentityEvidence,
  RcpEvidenceCrosswalk,
} from './rcp-evidence-model.ts';

const IDENTITY_METHODS = new Set([
  'authority-exact-preferred-name',
  'authority-exact-public-alias',
  'official-bilingual-parallel-text',
  'official-product-composition',
]);

export interface EmaSmsValidationSummary {
  readonly status: 'validated';
  readonly rowsRead: number;
  readonly uniqueAuthorityIds: number;
  readonly validatedExactAuthorityEntries: number;
  readonly validatedIdentityEvidence: number;
  readonly validatedRelatedAuthorityIdentities: number;
}

interface CsvColumns {
  readonly id: number;
  readonly name: number;
  readonly preferred: number;
  readonly domain: number;
  readonly status: number;
  readonly svg: number;
}

interface SmsIdentity {
  readonly id: string;
  readonly names: Set<string>;
  readonly preferredNames: Set<string>;
  validHumanRows: number;
  invalidRows: number;
}

function normalizeExact(value: string): string {
  return value.normalize('NFC').trim().toLowerCase();
}

function failValidation(message: string): never {
  failPilot(
    'invalid-manifest',
    `EMA SMS identity validation failed: ${message}`,
  );
}

function forEachCsvRow(
  text: string,
  onRow: (row: readonly string[]) => void,
): void {
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  let hasContent = false;

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    if (row.length > 1 || row[0] !== '') onRow(row);
    row = [];
    hasContent = false;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field.length === 0) {
      inQuotes = true;
      hasContent = true;
      continue;
    }
    if (char === ',') {
      endField();
      hasContent = true;
      continue;
    }
    if (char === '\n' || char === '\r') {
      endRow();
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      continue;
    }
    field += char;
    hasContent = true;
  }
  if (inQuotes) failValidation('CSV contains an unterminated quoted field');
  if (hasContent || field.length > 0 || row.length > 0) endRow();
}

function columnsFromHeader(header: readonly string[]): CsvColumns {
  const columns = {
    id: header.indexOf('#SMS_ID'),
    name: header.indexOf('Substance_Name'),
    preferred: header.indexOf('Is_Preferred_Name'),
    domain: header.indexOf('Substance_Domain'),
    status: header.indexOf('Status'),
    svg: header.indexOf('SVG_Flag'),
  };
  if (Object.values(columns).some((index) => index < 0)) {
    failValidation('CSV is missing required SMS columns');
  }
  return columns;
}

function isCurrentValidHuman(
  row: readonly string[],
  columns: CsvColumns,
): boolean {
  return (
    row[columns.domain] === 'Human use' &&
    row[columns.status] === 'Current' &&
    row[columns.svg] === '1'
  );
}

function validateSourceProvenance(
  evidence: RcpCrosswalkIdentityEvidence,
): void {
  if (evidence.sources.length === 0) {
    failValidation('identity evidence is missing source provenance');
  }
  for (const source of evidence.sources) {
    let url: URL;
    try {
      url = new URL(source.url);
    } catch {
      failValidation('identity evidence source URL is invalid');
    }
    if (url.protocol !== 'https:') {
      failValidation('identity evidence source URL must use HTTPS');
    }
    if (!/^[0-9a-f]{64}$/u.test(source.sha256)) {
      failValidation('identity evidence source SHA-256 is invalid');
    }
    if (
      source.retrievalTime !== undefined &&
      Number.isNaN(Date.parse(source.retrievalTime))
    ) {
      failValidation('identity evidence retrieval time is invalid');
    }
  }
}

function validateEvidenceShape(entry: RcpCrosswalkEntry): void {
  const evidence = entry.identityEvidence ?? [];
  for (const item of evidence) {
    if (!IDENTITY_METHODS.has(item.method)) {
      failValidation(`unsupported identity evidence method for ${entry.key}`);
    }
    if (item.reviewStatus !== 'candidate-corroborated') {
      failValidation(`unreviewed identity evidence for ${entry.key}`);
    }
    if (item.evidenceVersion.trim().length === 0) {
      failValidation(`missing identity evidence version for ${entry.key}`);
    }
    if (
      item.authoritySystem !== entry.authoritySystem ||
      item.authorityIdentifier !== entry.authorityIdentifier
    ) {
      failValidation(`identity evidence authority conflict for ${entry.key}`);
    }
    validateSourceProvenance(item);
  }
}

function uniqueTerms(entry: RcpCrosswalkEntry): readonly string[] {
  return [
    ...new Set([entry.label, ...entry.aliases].map(normalizeExact)),
  ].filter((term) => term.length > 0);
}

export function validateCrosswalkIdentityEvidence(
  crosswalk: RcpEvidenceCrosswalk,
): void {
  const termOwners = new Map<string, Set<string>>();
  for (const entry of crosswalk.entries) {
    validateEvidenceShape(entry);
    const evidence = entry.identityEvidence ?? [];
    const byAlias = new Map<string, Set<string>>();
    for (const item of evidence) {
      const alias = normalizeExact(item.alias);
      if (alias.length === 0) {
        failValidation(`blank identity evidence alias for ${entry.key}`);
      }
      const owners = byAlias.get(alias) ?? new Set<string>();
      owners.add(item.authorityIdentifier);
      byAlias.set(alias, owners);
    }
    for (const owners of byAlias.values()) {
      if (owners.size !== 1) {
        failValidation(`conflicting identity evidence for ${entry.key}`);
      }
    }
    const declaredTerms = new Set(uniqueTerms(entry));
    for (const alias of byAlias.keys()) {
      if (!declaredTerms.has(alias)) {
        failValidation(
          `identity evidence for ${entry.key} names an undeclared exact term`,
        );
      }
    }
    if (entry.identityStatus === 'exact-authority') {
      if (evidence.length === 0) {
        failValidation(
          `exact-authority entry ${entry.key} lacks identity evidence`,
        );
      }
      for (const term of declaredTerms) {
        if (!byAlias.has(term)) {
          failValidation(
            `exact-authority entry ${entry.key} lacks provenance for a declared exact term`,
          );
        }
      }
    }
    for (const item of evidence) {
      const owners =
        termOwners.get(normalizeExact(item.alias)) ?? new Set<string>();
      owners.add(item.authorityIdentifier);
      termOwners.set(normalizeExact(item.alias), owners);
    }
    for (const related of entry.relatedAuthorityIdentities ?? []) {
      if (related.role !== 'salt-form') {
        failValidation(`unsupported related authority role for ${entry.key}`);
      }
      if (related.authorityIdentifier === entry.authorityIdentifier) {
        failValidation(
          `salt-form identity must remain distinct from active moiety for ${entry.key}`,
        );
      }
    }
  }
  for (const owners of termOwners.values()) {
    if (owners.size > 1) {
      failValidation(
        'ambiguous identity evidence maps one exact term to multiple authorities',
      );
    }
  }
}

export function validateEmaSmsCrosswalk(
  crosswalk: RcpEvidenceCrosswalk,
  csvText: string,
): EmaSmsValidationSummary {
  validateCrosswalkIdentityEvidence(crosswalk);
  const identities = new Map<string, SmsIdentity>();
  const exactNameOwners = new Map<string, Set<string>>();
  let columns: CsvColumns | null = null;
  let rowsRead = 0;

  forEachCsvRow(csvText.replace(/^\uFEFF/u, ''), (row) => {
    if (columns === null) {
      columns = columnsFromHeader(row);
      return;
    }
    rowsRead += 1;
    const id = row[columns.id]?.trim() ?? '';
    const name = row[columns.name] ?? '';
    if (id.length === 0 || name.length === 0) return;
    let identity = identities.get(id);
    if (!identity) {
      identity = {
        id,
        names: new Set<string>(),
        preferredNames: new Set<string>(),
        validHumanRows: 0,
        invalidRows: 0,
      };
      identities.set(id, identity);
    }
    if (isCurrentValidHuman(row, columns)) {
      identity.validHumanRows += 1;
      const normalizedName = normalizeExact(name);
      identity.names.add(normalizedName);
      if (row[columns.preferred] === 'True') {
        identity.preferredNames.add(normalizedName);
      }
      const owners = exactNameOwners.get(normalizedName) ?? new Set<string>();
      owners.add(id);
      exactNameOwners.set(normalizedName, owners);
    } else {
      identity.invalidRows += 1;
    }
  });

  if (columns === null || rowsRead === 0) {
    failValidation('CSV contains no SMS substance rows');
  }

  const requireValidIdentity = (id: string, context: string): SmsIdentity => {
    const identity = identities.get(id);
    if (
      !identity ||
      identity.validHumanRows === 0 ||
      identity.invalidRows > 0
    ) {
      failValidation(`${context} is not a current valid human SMS identity`);
    }
    return identity;
  };

  let validatedExactAuthorityEntries = 0;
  let validatedIdentityEvidence = 0;
  let validatedRelatedAuthorityIdentities = 0;
  for (const entry of crosswalk.entries) {
    const smsRelevant =
      (entry.identityStatus === 'exact-authority' &&
        entry.authoritySystem === 'EMA-SMS') ||
      (entry.identityEvidence ?? []).some(
        (item) => item.authoritySystem === 'EMA-SMS',
      ) ||
      (entry.relatedAuthorityIdentities ?? []).some(
        (item) => item.authoritySystem === 'EMA-SMS',
      );
    if (!smsRelevant) continue;
    const identity = requireValidIdentity(
      entry.authorityIdentifier ?? '',
      `authority identity for ${entry.key}`,
    );
    if (entry.identityStatus === 'exact-authority') {
      validatedExactAuthorityEntries += 1;
    }
    for (const item of entry.identityEvidence ?? []) {
      if (item.authoritySystem !== 'EMA-SMS') continue;
      validatedIdentityEvidence += 1;
      const alias = normalizeExact(item.alias);
      if (item.method === 'authority-exact-preferred-name') {
        if (!identity.preferredNames.has(alias)) {
          failValidation(
            `preferred-name evidence for ${entry.key} does not exactly match its SMS authority`,
          );
        }
      } else if (item.method === 'authority-exact-public-alias') {
        if (!identity.names.has(alias)) {
          failValidation(
            `public alias evidence for ${entry.key} does not exactly match its SMS authority`,
          );
        }
        const owners = exactNameOwners.get(alias);
        if (
          !owners ||
          owners.size !== 1 ||
          !owners.has(item.authorityIdentifier)
        ) {
          failValidation(
            `public alias evidence for ${entry.key} is ambiguous across SMS identities`,
          );
        }
      }
    }
    for (const related of entry.relatedAuthorityIdentities ?? []) {
      if (related.authoritySystem !== 'EMA-SMS') continue;
      requireValidIdentity(
        related.authorityIdentifier,
        `related ${related.role} identity for ${entry.key}`,
      );
      validatedRelatedAuthorityIdentities += 1;
    }
  }

  return {
    status: 'validated',
    rowsRead,
    uniqueAuthorityIds: identities.size,
    validatedExactAuthorityEntries,
    validatedIdentityEvidence,
    validatedRelatedAuthorityIdentities,
  };
}
