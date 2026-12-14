import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  serializeCatalogue,
  validateReferentialIntegrity,
  type PublishedDatasetManifest,
  type SourcePermissionRecord,
} from '@intermed/domain';
import { checkBundle, checkManifest } from '@intermed/local-store';
import {
  adaptAnmdmrXlsx,
  buildDryRunCatalogueSnapshot,
  normalizeAnmdmrHeader,
  parseRawSnapshot,
} from '../../packages/importer/src';
import {
  buildXlsxWorkbook,
  buildZipArchive,
} from './support/xlsx-fixture-builder';
import {
  buildRawDocument,
  fictivolProduct,
  rawBytes,
  testConfig,
} from './support/synthetic-raws';

const IMPORTED_AT = '2026-12-14T10:00:00Z';
const PERMISSION_NOW = '2026-12-14T10:00:00.000Z';

const BASE_HEADERS = [
  'Cod CIM',
  'Denumire comerciala',
  'DCI',
  'Forma farmaceutica',
  'Concentratie',
  'Cod ATC',
  'Actiune terapeutica',
  'Firma / tara producatoare APP',
  'Firma / tara detinatoare APP',
  'Ambalaj',
] as const;

const DIACRITIC_AND_CEDILLA_HEADERS = [
  'Cod CIM',
  'Denumire comercială',
  'DCI',
  'Formă farmaceutică',
  'Concentraţie', // legacy cedilla ţ (U+0163)
  'Cod ATC',
  'Acţiune terapeutică', // legacy cedilla ţ (U+0163) + ă
  'Firma / ţara producătoare APP', // legacy cedilla ţ
  'Firma / țara deținătoare APP', // comma-below ț
  'Ambalaj',
] as const;

function approvedPermission(
  overrides: Partial<SourcePermissionRecord> = {},
): SourcePermissionRecord {
  return {
    sourceKey: 'anmdmr.nomenclator',
    sourceVersion: '2026-12-14',
    state: 'approved',
    rightsStatus: 'granted',
    grantedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2027-01-01T00:00:00.000Z',
    allowedUses: ['retrieval', 'transformation', 'display'],
    prohibitedUses: ['commercial-use'],
    rightsReference: 'SYN-RIGHTS-2026',
    clinicalReviewReference: 'SYN-CLIN-2026',
    ...overrides,
  };
}

function buildConflictFixtureRows(): string[][] {
  const identical = [
    'W90000301',
    'Fictivol Identic',
    'Fictivolinum',
    'Comprimate',
    '10 mg',
    'X99CC01',
    'Actiune A',
    'Prod A',
    'Det A',
    'Cutie x 10',
  ];
  const nameA = [
    'W90000302',
    'Fictivol Varianta A',
    'Fictivolinum',
    'Comprimate',
    '20 mg',
    'X99CC02',
    'Actiune B',
    'Prod B',
    'Det B',
    'Cutie x 20',
  ];
  const nameB = [...nameA];
  nameB[1] = 'Fictivol Varianta B';
  const atcA = [
    'W90000303',
    'Placebex Conflict',
    'Placebinum',
    'Capsule',
    '50 mg',
    'X99CC03',
    'Actiune C',
    'Prod C',
    'Det C',
    'Cutie x 30',
  ];
  const atcB = [...atcA];
  atcB[5] = 'X99DD99';
  atcB[6] = 'Actiune D';
  atcB[9] = 'Cutie x 60';
  return [
    [...BASE_HEADERS],
    identical,
    identical,
    nameA,
    nameA,
    nameB,
    atcA,
    atcB,
  ];
}

function buildUnmappedMarkerFixtureRows(): string[][] {
  const headers = [
    ...BASE_HEADERS,
    'Bulina',
    'Diez',
    'Stea',
    'Triunghi',
    'Dreptunghi',
  ];
  const identicalRow = [
    'W90000701',
    'Fictivol Marker Identic',
    'Fictivolinum',
    'Comprimate',
    '10 mg',
    'X99MM01',
    'Actiune marker A',
    'Prod Marker A',
    'Det Marker A',
    'Cutie x 10',
    'MARKER_IDENTICAL_VALUE',
    '',
    '*',
    '',
    '',
  ];
  const conflictMarkerRowA = [
    'W90000702',
    'Fictivol Marker Conflict',
    'Placebinum',
    'Capsule',
    '25 mg',
    'X99MM02',
    'Actiune marker B',
    'Prod Marker B',
    'Det Marker B',
    'Cutie x 20',
    'MARKER_BULINA_ONLY_A',
    'DIEZ_SAME',
    '*',
    '',
    '',
  ];
  const conflictMarkerRowB = [
    'W90000702',
    'Fictivol Marker Conflict',
    'Placebinum',
    'Capsule',
    '25 mg',
    'X99MM02',
    'Actiune marker B',
    'Prod Marker B',
    'Det Marker B',
    'Cutie x 20',
    'MARKER_BULINA_ONLY_B',
    'DIEZ_SAME',
    '',
    '',
    '',
  ];
  return [
    headers,
    identicalRow,
    identicalRow,
    conflictMarkerRowA,
    conflictMarkerRowB,
  ];
}

function buildSourceScaleRows(): string[][] {
  const rows: string[][] = [[...BASE_HEADERS]];
  for (let index = 0; index < 32_873; index += 1) {
    rows.push([
      `W${String(10_000_000 + index)}`,
      `Fictivol ${index}`,
      `Fictivolinum ${index % 400}`,
      index % 2 === 0 ? 'Comprimate filmate' : 'Capsule',
      `${(index % 10) + 1}0 mg`,
      `X${String(index % 90).padStart(2, '0')}AA01`,
      'Actiune terapeutica fictiva',
      `Producator Fictiv ${index % 50}`,
      `Detinator Fictiv ${index % 50}`,
      'Cutie x 20',
    ]);
  }
  for (let group = 0; group < 60; group += 1) {
    const code = `W${String(90_000_000 + group)}`;
    rows.push([
      code,
      `ConflictProd ${group} A`,
      `ConflictDci ${group}`,
      'Comprimate',
      '50 mg',
      `X99CF${String(group).padStart(2, '0')}`,
      `Actiune ${group} A`,
      'Prod Conflict',
      'Det Conflict',
      'Cutie x 10',
    ]);
    rows.push([
      code,
      group % 3 === 0 ? `ConflictProd ${group} B` : `ConflictProd ${group} A`,
      `ConflictDci ${group}`,
      'Comprimate',
      '50 mg',
      group % 3 === 1
        ? `X98ZZ${String(group).padStart(2, '0')}`
        : `X99CF${String(group).padStart(2, '0')}`,
      group % 3 === 2 ? `Actiune ${group} B` : `Actiune ${group} A`,
      'Prod Conflict',
      'Det Conflict',
      group < 2 ? 'Cutie x 30' : 'Cutie x 10',
    ]);
  }
  return rows;
}

describe('ANMDMR XLSX dry-run import adapter', () => {
  it('parses a valid fabricated workbook and preserves exact CIM, provenance, names, strengths and forms', async () => {
    const workbook = buildXlsxWorkbook([
      BASE_HEADERS,
      [
        'W90000101',
        'Fictivol Plus 500/125',
        'Fictivolinum + Placebinum',
        'Comprimate filmate',
        '500 mg + 125 mg',
        'X99AA01',
        'Analgezic fictiv',
        'Fabrica Fictivă SRL / România',
        'Deținător Fictiv SA / România',
        'Cutie x 2 blistere x 10 compr.',
      ],
      [
        'W90000102',
        'Placebex Forte',
        'Placebinum',
        '-',
        '*',
        'N/A',
        '',
        'Fabrica Fictivă SRL / România',
        '',
        'Cutie x 1 flacon',
      ],
    ]);

    const result = await adaptAnmdmrXlsx(workbook, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });

    expect(result.status).toBe('completed');
    if (result.status !== 'completed') return;

    expect(result.dryRun).toBe(true);
    expect(result.publishable).toBe(false);
    expect(result.rightsDecision).toBe('not-approved');
    expect(result.coverage).toBe('complete');
    expect(result.totals.totalDataRows).toBe(2);
    expect(result.totals.uniqueCims).toBe(2);
    expect(result.totals.acceptedProducts).toBe(2);
    expect(result.totals.quarantinedRows).toBe(0);
    expect(result.totals.conflictingCimGroups).toBe(0);

    const first = result.accepted[0]!;
    expect(first.cim).toBe('W90000101');
    expect(first.commercialName).toBe('Fictivol Plus 500/125');
    expect(first.dci).toEqual({
      status: 'present',
      value: 'Fictivolinum + Placebinum',
    });
    expect(first.dosageForm).toEqual({
      status: 'present',
      value: 'Comprimate filmate',
    });
    expect(first.strength).toEqual({
      status: 'present',
      value: '500 mg + 125 mg',
    });
    expect(first.atcCode).toEqual({ status: 'present', value: 'X99AA01' });
    expect(first.sourceRowNumbers).toEqual([2]);
    expect(first.ambiguityCodes).toEqual([
      'combination-dci-unsplit',
      'multi-component-strength-unparsed',
    ]);

    const second = result.accepted[1]!;
    expect(second.cim).toBe('W90000102');
    expect(second.dosageForm).toEqual({ status: 'missing' });
    expect(second.strength).toEqual({ status: 'missing' });
    expect(second.atcCode).toEqual({ status: 'missing' });
    expect(second.therapeuticAction).toEqual({ status: 'missing' });
    expect(result.totals.missingFieldCounts.dosageForm).toBe(1);
    expect(result.totals.missingFieldCounts.strength).toBe(1);
    expect(result.totals.missingFieldCounts.atcCode).toBe(1);
    expect(result.totals.ambiguousFieldCounts['combination-dci-unsplit']).toBe(
      1,
    );
  });

  it('recognizes Romanian diacritic headers including legacy cedilla and comma-below forms', async () => {
    expect(normalizeAnmdmrHeader('Concentraţie')).toBe('concentratie');
    expect(normalizeAnmdmrHeader('Concentrație')).toBe('concentratie');
    expect(normalizeAnmdmrHeader('Acţiune   terapeutică')).toBe(
      'actiune terapeutica',
    );
    expect(normalizeAnmdmrHeader('Firma / ţara producătoare APP')).toBe(
      'firma / tara producatoare app',
    );

    const workbook = buildXlsxWorkbook(
      [
        DIACRITIC_AND_CEDILLA_HEADERS,
        [
          'W90000201',
          'Sirop Fictiv cu Șofran & Țelină',
          'Fictivolinum',
          'Soluție orală',
          '25 mg/5 ml',
          'X99BB02',
          'Acțiune de test',
          'Producător Fictiv SRL',
          'Deținător Fictiv SA',
          'Flacon x 100 ml',
        ],
      ],
      { useSharedStrings: false, method: 0 },
    );

    const result = await adaptAnmdmrXlsx(workbook, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });

    expect(result.status).toBe('completed');
    if (result.status !== 'completed') return;
    expect(result.coverage).toBe('complete');
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0]!.commercialName).toBe(
      'Sirop Fictiv cu Șofran & Țelină',
    );
    expect(result.accepted[0]!.dosageForm).toEqual({
      status: 'present',
      value: 'Soluție orală',
    });
    expect(result.accepted[0]!.therapeuticAction).toEqual({
      status: 'present',
      value: 'Acțiune de test',
    });
  });

  it('accepts identical duplicates deterministically and quarantines ALL rows for conflicting CIMs', async () => {
    const workbook = buildXlsxWorkbook(buildConflictFixtureRows());
    const result = await adaptAnmdmrXlsx(workbook, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });

    expect(result.status).toBe('completed');
    if (result.status !== 'completed') return;

    expect(result.coverage).toBe('incomplete');
    expect(result.totals.totalDataRows).toBe(7);
    expect(result.totals.uniqueCims).toBe(3);
    expect(result.totals.acceptedProducts).toBe(1);
    expect(result.totals.identicalDuplicatesCollapsed).toBe(1);
    expect(result.totals.conflictingCimGroups).toBe(2);
    expect(result.totals.quarantinedRows).toBe(5);
    expect(result.accepted.map((item) => item.cim)).toEqual(['W90000301']);
    expect(result.accepted[0]!.sourceRowNumbers).toEqual([2, 3]);
    expect(result.accepted[0]!.identicalDuplicateCount).toBe(1);
    expect(result.conflicts).toEqual([
      {
        cimKey: 'w90000302',
        cimValues: ['W90000302'],
        conflictingFields: ['commercialName'],
        rowNumbers: [4, 5, 6],
        rowCount: 3,
      },
      {
        cimKey: 'w90000303',
        cimValues: ['W90000303'],
        conflictingFields: ['atcCode', 'therapeuticAction', 'packaging'],
        rowNumbers: [7, 8],
        rowCount: 2,
      },
    ]);
    expect(result.quarantined).toHaveLength(5);
    expect(
      result.quarantined.every((q) => q.reason === 'conflicting-cim'),
    ).toBe(true);
  });

  it('enforces evaluateSourcePermission when requirePermittedRights is set and keeps anmdmr-synthetic intact', async () => {
    const workbook = buildXlsxWorkbook([
      BASE_HEADERS,
      ['W90000401', 'Fictivol', 'Fictivolinum', 'Comprimate', '5 mg'],
    ]);

    const denied = await adaptAnmdmrXlsx(workbook, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
      permissionRecord: null,
      requirePermittedRights: true,
    });
    expect(denied.status).toBe('rejected');
    if (denied.status === 'rejected') {
      expect(denied.reason).toBe('rights-not-permitted');
      expect(denied.rightsDecision).toBe('not-approved');
      expect(denied.publishable).toBe(false);
    }

    const permitted = await adaptAnmdmrXlsx(workbook, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
      permissionNow: PERMISSION_NOW,
      permissionRecord: approvedPermission(),
      permissionUse: 'transformation',
      requirePermittedRights: true,
    });
    expect(permitted.status).toBe('completed');
    if (permitted.status === 'completed') {
      expect(permitted.rightsDecision).toBe('permitted');
      expect(permitted.dryRun).toBe(true);
      expect(permitted.publishable).toBe(false);
    }

    // Existing anmdmr-synthetic parser remains completely unaffected.
    const syntheticDoc = buildRawDocument({ products: [fictivolProduct()] });
    const parsedSynthetic = parseRawSnapshot(
      rawBytes(syntheticDoc),
      testConfig(),
    );
    expect(parsedSynthetic.status).toBe('success');
  });

  it('rejects malformed XLSX, missing columns, invalid rows, and bound violations cleanly', async () => {
    const notZip = await adaptAnmdmrXlsx(
      new TextEncoder().encode('not a zip'),
      {
        sourceVersion: '2026-12-14',
        importedAt: IMPORTED_AT,
      },
    );
    expect(notZip.status).toBe('rejected');
    if (notZip.status === 'rejected')
      expect(notZip.reason).toBe('malformed-zip');

    const pathTraversalZip = buildZipArchive([
      { name: '../evil.xml', data: '<x/>' },
    ]);
    const traversal = await adaptAnmdmrXlsx(pathTraversalZip, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });
    expect(traversal.status).toBe('rejected');
    if (traversal.status === 'rejected') {
      expect(traversal.reason).toBe('malformed-zip');
    }

    const missingColumnWb = buildXlsxWorkbook([
      ['Cod CIM', 'Denumire comerciala'],
      ['W90000501', 'Fictivol'],
    ]);
    const missingCols = await adaptAnmdmrXlsx(missingColumnWb, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });
    expect(missingCols.status).toBe('rejected');
    if (missingCols.status === 'rejected') {
      expect(missingCols.reason).toBe('missing-required-columns');
      expect(missingCols.issues).toContain('missing-column:dci');
      expect(missingCols.issues).toContain('missing-column:dosageForm');
      expect(missingCols.issues).toContain('missing-column:strength');
    }

    const dupHeaderWb = buildXlsxWorkbook([
      [
        'Cod CIM',
        'CIM',
        'Denumire comerciala',
        'DCI',
        'Forma farmaceutica',
        'Concentratie',
      ],
      ['W1', 'W1', 'Fictivol', 'Fictivolinum', 'Comprimate', '5 mg'],
    ]);
    const dupHeader = await adaptAnmdmrXlsx(dupHeaderWb, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });
    expect(dupHeader.status).toBe('rejected');
    if (dupHeader.status === 'rejected') {
      expect(dupHeader.reason).toBe('duplicate-header-column');
    }

    const headerOnlyWb = buildXlsxWorkbook([BASE_HEADERS]);
    const headerOnly = await adaptAnmdmrXlsx(headerOnlyWb, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });
    expect(headerOnly.status).toBe('rejected');
    if (headerOnly.status === 'rejected') {
      expect(headerOnly.reason).toBe('no-data-rows');
    }

    const badRowsWb = buildXlsxWorkbook([
      BASE_HEADERS,
      ['', 'Missing CIM Product', 'Dci', 'Comprimate', '5 mg'],
      ['W90000502', '', 'Dci', 'Comprimate', '5 mg'],
      ['W90000503\u0007', 'Control Char CIM', 'Dci', 'Comprimate', '5 mg'],
      ['W90000504', 'Valid Product', 'Dci', 'Comprimate', '5 mg'],
    ]);
    const badRows = await adaptAnmdmrXlsx(badRowsWb, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });
    expect(badRows.status).toBe('completed');
    if (badRows.status === 'completed') {
      expect(badRows.coverage).toBe('incomplete');
      expect(badRows.totals.acceptedProducts).toBe(1);
      expect(badRows.totals.invalidRows).toBe(3);
      expect(badRows.totals.quarantinedRows).toBe(3);
      expect(badRows.quarantined.map((q) => q.reason)).toEqual([
        'missing-cim',
        'invalid-cim',
        'missing-commercial-name',
      ]);
    }
  });

  it('builds a domain-valid dry-run catalogue snapshot compatible with local-store verification', async () => {
    const workbook = buildXlsxWorkbook([
      BASE_HEADERS,
      [
        'W90000601',
        'Fictivol DryRun',
        'Fictivolinum',
        'Comprimate filmate',
        '100 mg',
        'X99EE01',
        'Actiune fictiva',
        'Producator Fictiv',
        'Detinator Fictiv',
        'Cutie x 30',
      ],
    ]);

    const result = await adaptAnmdmrXlsx(workbook, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') return;

    const snapshot = buildDryRunCatalogueSnapshot(result);
    expect(validateReferentialIntegrity(snapshot)).toEqual([]);
    expect(snapshot.dataSources[0]!.rightsStatus).toBe('unresolved');
    expect(snapshot.datasetVersions[0]!.status).toBe('staging');
    expect(snapshot.datasetVersions[0]!.rightsApprovalReference).toBe(
      'not-approved',
    );
    expect(snapshot.atcCodes).toEqual([]);
    expect(snapshot.products[0]!.cim).toEqual({
      status: 'present',
      value: 'W90000601',
    });

    // Verify compatibility with the existing local-store download validator contract.
    const text = serializeCatalogue(snapshot);
    const sha256 = crypto.createHash('sha256').update(text).digest('hex');
    const version = snapshot.datasetVersions[0]!;
    const manifest: PublishedDatasetManifest = {
      dataset: version.dataset,
      datasetVersionId: version.id,
      version: version.version,
      sourceIds: [...version.sourceIds],
      upstreamVersion:
        version.upstreamVersion.status === 'present'
          ? version.upstreamVersion.value
          : null,
      upstreamPublishedAt: null,
      publishedAt: null,
      importedAt: version.importedAt,
      checksum: `sha256:${sha256}`,
      schemaVersion: version.schemaVersion,
      minimumClientVersion: version.minimumClientVersion,
      recordCounts: { ...version.recordCounts },
      coverage: version.coverage,
      rightsApprovalReference: version.rightsApprovalReference,
      clinicalReviewReference: version.clinicalReviewReference,
      previousVersionId: null,
    };

    expect(checkManifest(manifest, 'anmdmr-dry-run')).toBeNull();
    const checked = await checkBundle(manifest, text);
    expect(checked.ok).toBe(true);
  });

  it('quarantines CIM groups differing only in unmapped marker columns without leaking values and collapses true duplicates', async () => {
    const workbook = buildXlsxWorkbook(buildUnmappedMarkerFixtureRows());
    const result = await adaptAnmdmrXlsx(workbook, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });

    expect(result.status).toBe('completed');
    if (result.status !== 'completed') return;

    expect(result.coverage).toBe('incomplete');
    expect(result.totals.totalDataRows).toBe(4);
    expect(result.totals.uniqueCims).toBe(2);
    expect(result.totals.acceptedProducts).toBe(1);
    expect(result.totals.identicalDuplicatesCollapsed).toBe(1);
    expect(result.totals.conflictingCimGroups).toBe(1);
    expect(result.totals.quarantinedRows).toBe(2);
    expect(result.accepted.map((item) => item.cim)).toEqual(['W90000701']);
    expect(result.accepted[0]!.sourceRowNumbers).toEqual([2, 3]);
    expect(result.accepted[0]!.identicalDuplicateCount).toBe(1);

    expect(result.conflicts).toEqual([
      {
        cimKey: 'w90000702',
        cimValues: ['W90000702'],
        conflictingFields: [],
        conflictingUnmappedHeaders: ['Bulina', 'Stea'],
        rowNumbers: [4, 5],
        rowCount: 2,
      },
    ]);
    expect(result.quarantined).toHaveLength(2);
    for (const row of result.quarantined) {
      expect(row.reason).toBe('conflicting-cim');
      expect(row.conflictingFields).toEqual([]);
      expect(row.conflictingUnmappedHeaders).toEqual(['Bulina', 'Stea']);
    }

    const serializedOutputs = JSON.stringify({
      accepted: result.accepted,
      conflicts: result.conflicts,
      quarantined: result.quarantined,
      issues: result.issues,
      snapshot: buildDryRunCatalogueSnapshot(result),
    });
    expect(serializedOutputs).not.toContain('MARKER_IDENTICAL_VALUE');
    expect(serializedOutputs).not.toContain('MARKER_BULINA_ONLY_A');
    expect(serializedOutputs).not.toContain('MARKER_BULINA_ONLY_B');
    expect(serializedOutputs).not.toContain('DIEZ_SAME');
  });

  it('preserves authorizationInfo on dry-run accepted records while leaving snapshot authorizationNumber and authorizationDate MISSING', async () => {
    const headers = [...BASE_HEADERS, 'Nr / data ambalaj APP'];
    const workbook = buildXlsxWorkbook([
      headers,
      [
        'W90000801',
        'Fictivol AuthInfo',
        'Fictivolinum',
        'Comprimate',
        '50 mg',
        'X99FF01',
        'Actiune fictiva',
        'Producator Fictiv',
        'Detinator Fictiv',
        'Cutie x 10',
        '12345/2026/01-02 / 14.12.2026',
      ],
    ]);

    const result = await adaptAnmdmrXlsx(workbook, {
      sourceVersion: '2026-12-14',
      importedAt: IMPORTED_AT,
    });
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') return;

    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0]!.authorizationInfo).toEqual({
      status: 'present',
      value: '12345/2026/01-02 / 14.12.2026',
    });

    const snapshot = buildDryRunCatalogueSnapshot(result);
    expect(validateReferentialIntegrity(snapshot)).toEqual([]);
    expect(snapshot.products[0]!.authorizationNumber).toEqual({
      status: 'missing',
    });
    expect(snapshot.products[0]!.authorizationDate).toEqual({
      status: 'missing',
    });
  });

  describe('source-scale determinism (32,993 rows / 32,933 unique CIMs + 60 conflicting groups)', () => {
    const rows = buildSourceScaleRows();
    const workbookForward = buildXlsxWorkbook(rows);
    const workbookReversed = buildXlsxWorkbook([
      rows[0]!,
      ...[...rows.slice(1)].reverse(),
    ]);

    it('reconciles 32,993 rows with exact counts and byte-identical repeated runs', async () => {
      expect(rows.length - 1).toBe(32_993);

      const first = await adaptAnmdmrXlsx(workbookForward, {
        sourceVersion: '2026-12-14',
        importedAt: IMPORTED_AT,
      });
      const second = await adaptAnmdmrXlsx(workbookForward, {
        sourceVersion: '2026-12-14',
        importedAt: IMPORTED_AT,
      });

      expect(first.status).toBe('completed');
      expect(second.status).toBe('completed');
      if (first.status !== 'completed' || second.status !== 'completed') return;

      expect(first.totals.totalDataRows).toBe(32_993);
      expect(first.totals.uniqueCims).toBe(32_933);
      expect(first.totals.acceptedProducts).toBe(32_873);
      expect(first.totals.conflictingCimGroups).toBe(60);
      expect(first.totals.quarantinedRows).toBe(120);
      expect(first.coverage).toBe('incomplete');
      expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    });

    it('produces identical accepted ordering and conflict sets when 32,993 input rows are reversed', async () => {
      const forward = await adaptAnmdmrXlsx(workbookForward, {
        sourceVersion: '2026-12-14',
        importedAt: IMPORTED_AT,
      });
      const reversed = await adaptAnmdmrXlsx(workbookReversed, {
        sourceVersion: '2026-12-14',
        importedAt: IMPORTED_AT,
      });

      expect(forward.status).toBe('completed');
      expect(reversed.status).toBe('completed');
      if (forward.status !== 'completed' || reversed.status !== 'completed') {
        return;
      }

      expect(forward.accepted.map((item) => item.cim)).toEqual(
        reversed.accepted.map((item) => item.cim),
      );
      expect(
        forward.conflicts.map((item) => ({
          cimKey: item.cimKey,
          conflictingFields: item.conflictingFields,
          rowCount: item.rowCount,
        })),
      ).toEqual(
        reversed.conflicts.map((item) => ({
          cimKey: item.cimKey,
          conflictingFields: item.conflictingFields,
          rowCount: item.rowCount,
        })),
      );
    });
  });
});
