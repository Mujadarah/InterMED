import { describe, expect, it } from 'vitest';
import {
  assessSourceDecision,
  deserializeCatalogue,
  deriveStableId,
  findAffectedBundles,
  MEDICATION_CATALOGUE_SCHEMA_VERSION,
  REQUIRED_PRODUCTION_CATALOGUE_USES,
  revokeSourceDecision,
  sealCatalogue,
  serializeCatalogue,
  validateReferentialIntegrity,
  type DataSource,
  type DataSourceId,
  type DatasetVersionId,
  type MedicationCatalogueSnapshot,
  type SourceDecisionRecord,
} from '@intermed/domain';

const PRESENT = (value: string) => ({ status: 'present' as const, value });
const MISSING = { status: 'missing' as const };

function idOf<K extends 'DataSource' | 'DatasetVersion' | 'AtcCode'>(
  kind: K,
  source: string,
  key: string,
) {
  const result = deriveStableId(kind, source, key);
  if (!result.ok) throw new Error(`Invalid id for ${kind}`);
  return result.id;
}

const SOURCE_ID: DataSourceId = idOf(
  'DataSource',
  'anmdmr-nomenclator',
  'anmdmr-nomenclator',
);
const VERSION_ID: DatasetVersionId = idOf(
  'DatasetVersion',
  'anmdmr-nomenclator',
  '2026.06',
);

function productionDataSource(overrides: Partial<DataSource> = {}): DataSource {
  return {
    id: SOURCE_ID,
    sourceKey: 'anmdmr-nomenclator',
    name: 'ANMDMR Nomenclator',
    authority: 'ANMDMR',
    jurisdiction: PRESENT('RO'),
    url: 'https://nomenclator.anm.ro/medicamente',
    licenseOrPermissionReference: PRESENT('ANMDMR-PERM-2026-001'),
    attributionRequirements: PRESENT(
      'Source: ANMDMR Nomenclatorul medicamentelor de uz uman',
    ),
    rightsStatus: 'granted',
    allowedUses: [...REQUIRED_PRODUCTION_CATALOGUE_USES],
    prohibitedUses: [],
    permissionExpiresAt: PRESENT('2027-05-01T00:00:00Z'),
    expectedUpdateCadence: PRESENT('monthly'),
    importMethod: 'official-export',
    coverageDescription: 'ANMDMR Nomenclator snapshot',
    reviewOwner: 'Clinical Governance Lead',
    reviewedAt: '2026-05-01T00:00:00Z',
    ...overrides,
  };
}

function productionDecision(
  overrides: Partial<SourceDecisionRecord> = {},
): SourceDecisionRecord {
  return {
    sourceKey: 'anmdmr-nomenclator',
    sourceName: 'ANMDMR Nomenclator',
    authority: 'ANMDMR',
    jurisdiction: 'RO',
    sourceUrl: 'https://nomenclator.anm.ro/medicamente',
    approvalState: 'approved',
    rightsStatus: 'granted',
    rightsEvidenceReference: 'ANMDMR-PERM-2026-001',
    allowedUses: [...REQUIRED_PRODUCTION_CATALOGUE_USES],
    prohibitedUses: [],
    permissionGrantedAt: '2026-05-01T00:00:00.000Z',
    permissionExpiresAt: '2027-05-01T00:00:00.000Z',
    attributionRequirements:
      'Source: ANMDMR Nomenclatorul medicamentelor de uz uman',
    clinicalReviewReference: 'CLIN-REVIEW-2026-001',
    legalOwnerSignOff: {
      signedBy: 'Legal Owner',
      signedAt: '2026-05-01T00:00:00.000Z',
      reference: 'LEGAL-2026-001',
    },
    clinicalOwnerSignOff: {
      signedBy: 'Clinical Lead',
      signedAt: '2026-05-01T00:00:00.000Z',
      reference: 'CLIN-2026-001',
    },
    ...overrides,
  };
}

function snapshotWithAtc(
  source: DataSource,
  codeSystem: 'who-atc' | 'anmdmr-atc' | 'synthetic-illustrative',
  illustrative: boolean,
): MedicationCatalogueSnapshot {
  const atcId = idOf('AtcCode', 'anmdmr-nomenclator', 'N02BE01');
  return sealCatalogue({
    dataSources: [source],
    datasetVersions: [
      {
        id: VERSION_ID,
        dataset: 'intermed-medication-catalogue',
        version: '2026.06',
        sourceIds: [source.id],
        upstreamVersion: PRESENT('2026.06'),
        upstreamPublishedAt: PRESENT('2026-06-01T00:00:00Z'),
        importedAt: '2026-06-02T00:00:00Z',
        publishedAt: PRESENT('2026-06-02T01:00:00Z'),
        status: 'published',
        checksum: '',
        schemaVersion: MEDICATION_CATALOGUE_SCHEMA_VERSION,
        minimumClientVersion: '0.0.0',
        recordCounts: {
          dataSources: 1,
          datasetVersions: 1,
          products: 0,
          activeIngredients: 0,
          medicationIngredients: 0,
          atcCodes: 1,
          dosageForms: 0,
          manufacturers: 0,
          marketingAuthorizationHolders: 0,
          regulatoryDocuments: 0,
        },
        coverage: 'ANMDMR Nomenclator snapshot',
        rightsApprovalReference: 'ANMDMR-PERM-2026-001',
        clinicalReviewReference: 'CLIN-REVIEW-2026-001',
        previousVersionId: MISSING,
      },
    ],
    dosageForms: [],
    manufacturers: [],
    marketingAuthorizationHolders: [],
    activeIngredients: [],
    atcCodes: [
      {
        id: atcId,
        code: 'N02BE01',
        displayName: PRESENT('Paracetamol'),
        codeSystem,
        classificationVersion: PRESENT('2026'),
        illustrative,
        sourceId: source.id,
        datasetVersionId: VERSION_ID,
        sourceRecordKey: 'N02BE01',
      },
    ],
    products: [],
    medicationIngredients: [],
    regulatoryDocuments: [],
  });
}

describe('official ATC validation and serialization', () => {
  it('accepts official who-atc and anmdmr-atc codes for rights-granted production sources', () => {
    for (const codeSystem of ['who-atc', 'anmdmr-atc'] as const) {
      const snapshot = snapshotWithAtc(
        productionDataSource(),
        codeSystem,
        false,
      );
      expect(validateReferentialIntegrity(snapshot)).toEqual([]);
      const roundTrip = deserializeCatalogue(serializeCatalogue(snapshot));
      expect(roundTrip.ok).toBe(true);
      if (roundTrip.ok) {
        expect(roundTrip.snapshot.atcCodes[0]?.codeSystem).toBe(codeSystem);
        expect(roundTrip.snapshot.atcCodes[0]?.illustrative).toBe(false);
      }
    }
  });

  it('rejects official ATC codes when the source is synthetic or rights are not granted', () => {
    const syntheticSource = productionDataSource({
      allowedUses: ['automated-test'],
    });
    const issuesSynthetic = validateReferentialIntegrity(
      snapshotWithAtc(syntheticSource, 'who-atc', false),
    );
    expect(issuesSynthetic.some((i) => i.code === 'atc-not-illustrative')).toBe(
      true,
    );

    const unresolvedSource = productionDataSource({
      rightsStatus: 'unresolved',
    });
    const issuesUnresolved = validateReferentialIntegrity(
      snapshotWithAtc(unresolvedSource, 'anmdmr-atc', false),
    );
    expect(
      issuesUnresolved.some((i) => i.code === 'atc-not-illustrative'),
    ).toBe(true);
  });

  it('rejects inconsistent illustrative flags during deserialization', () => {
    const badSnapshot = snapshotWithAtc(
      productionDataSource(),
      'who-atc',
      true,
    );
    const parsed = deserializeCatalogue(serializeCatalogue(badSnapshot));
    expect(parsed.ok).toBe(false);

    const missingLicense = productionDataSource({
      licenseOrPermissionReference: MISSING,
    });
    expect(
      validateReferentialIntegrity(
        snapshotWithAtc(missingLicense, 'synthetic-illustrative', true),
      ),
    ).toEqual([]);
  });
});

describe('source decision registry and revocation workflow', () => {
  it('approves a valid rights-granted source decision within its validity window', () => {
    const assessment = assessSourceDecision(
      productionDecision(),
      REQUIRED_PRODUCTION_CATALOGUE_USES,
      '2026-06-15T00:00:00.000Z',
    );
    expect(assessment.ok).toBe(true);
    expect(assessment.expired).toBe(false);
    expect(assessment.revoked).toBe(false);
    expect(assessment.violations).toEqual([]);
  });

  it('rejects expired permissions and missing required uses', () => {
    const expired = assessSourceDecision(
      productionDecision(),
      REQUIRED_PRODUCTION_CATALOGUE_USES,
      '2027-06-01T00:00:00.000Z',
    );
    expect(expired.ok).toBe(false);
    expect(expired.expired).toBe(true);
    expect(expired.violations).toContain('rights-expired');

    const missingUses = assessSourceDecision(
      productionDecision({ allowedUses: ['display'] }),
      REQUIRED_PRODUCTION_CATALOGUE_USES,
      '2026-06-15T00:00:00.000Z',
    );
    expect(missingUses.ok).toBe(false);
    expect(missingUses.violations).toContain(
      'missing-allowed-use:offline-cache',
    );
  });

  it('revokes a source decision and flags all affected client bundles', () => {
    const revoked = revokeSourceDecision(productionDecision(), {
      revokedAt: '2026-07-01T00:00:00.000Z',
      revokedBy: 'Legal Counsel',
      reason: 'License agreement terminated',
      affectedDatasetVersionIds: ['dv-1'],
      handlingPlan:
        'Halt publication and notify clients to purge cached bundle',
    });
    expect(revoked.approvalState).toBe('revoked');

    const assessment = assessSourceDecision(
      revoked,
      REQUIRED_PRODUCTION_CATALOGUE_USES,
      '2026-07-02T00:00:00.000Z',
    );
    expect(assessment.ok).toBe(false);
    expect(assessment.revoked).toBe(true);

    const affected = findAffectedBundles(
      [revoked],
      [
        { datasetVersionId: 'dv-1', sourceKeys: ['anmdmr-nomenclator'] },
        { datasetVersionId: 'dv-2', sourceKeys: ['other-source'] },
      ],
      '2026-07-02T00:00:00.000Z',
    );
    expect(affected.map((b) => b.datasetVersionId)).toEqual(['dv-1']);
    expect(affected[0]?.reason).toBe('source-revoked');
  });
});
