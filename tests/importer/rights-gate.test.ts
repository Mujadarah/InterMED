import { describe, expect, it } from 'vitest';
import {
  REQUIRED_PRODUCTION_CATALOGUE_USES,
  revokeSourceDecision,
  type SourceDecisionRecord,
} from '@intermed/domain';
import { stage } from '../../packages/importer/src/stage';
import { publish } from '../../packages/importer/src/publisher';
import type {
  CanonicalImporterConfig,
  StageRequest,
} from '../../packages/importer/src/core';
import { FakeStore } from './support/fake-ports';
import {
  buildRawDocument,
  fictivolProduct,
  missing,
  present,
  rawBytes,
  SEEN_INSTANT,
  testConfig,
} from './support/synthetic-raws';

const ANMDMR_SOURCE_KEY = 'anmdmr-nomenclator';

function approvedDecision(
  overrides: Partial<SourceDecisionRecord> = {},
): SourceDecisionRecord {
  return {
    sourceKey: ANMDMR_SOURCE_KEY,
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

function rightsGatedConfig(
  overrides: Partial<CanonicalImporterConfig> = {},
): CanonicalImporterConfig {
  return testConfig({
    sourceKey: ANMDMR_SOURCE_KEY,
    sourcePolicy: 'rights-gated',
    approvedSourceAllowlist: [ANMDMR_SOURCE_KEY],
    sourceDecisionRegistry: [approvedDecision()],
    evaluationTimestamp: '2026-06-15T00:00:00.000Z',
    ...overrides,
  });
}

function anmdmrRawDocument(overrides: Record<string, unknown> = {}) {
  const base = buildRawDocument({
    sourceKey: ANMDMR_SOURCE_KEY,
    products: [fictivolProduct()],
  });
  const datasetVersionKey = base.datasetVersion.version;
  const atcCodes = [
    {
      sourceKey: ANMDMR_SOURCE_KEY,
      datasetVersionKey,
      sourceRecordKey: 'ATC-N02BE01',
      code: 'N02BE01',
      displayName: present('Paracetamol'),
      codeSystem: 'who-atc',
      classificationVersion: present('2026'),
      illustrative: false,
    },
  ];
  const regulatoryDocuments = [
    {
      sourceKey: ANMDMR_SOURCE_KEY,
      datasetVersionKey,
      sourceRecordKey: 'DOC-RCP-001',
      productSourceKey: 'SP-FICTIVOL',
      productSourceKeySource: ANMDMR_SOURCE_KEY,
      type: 'RCP',
      title: present('Rezumatul caracteristicilor produsului'),
      language: present('ro'),
      url: 'https://nomenclator.anm.ro/files/medicament/rcp-001.pdf',
      documentVersion: present('2026-05'),
      publishedAt: present('2026-05-01T00:00:00Z'),
      retrievedAt: present(SEEN_INSTANT),
      lastCheckedAt: SEEN_INSTANT,
      sourceVersion: '2026-05',
      cacheRightsStatus: 'prohibited',
      cachedContentReference: missing,
      checksum: missing,
    },
  ];
  return {
    ...base,
    format: 'anmdmr-nomenclator',
    synthetic: false,
    dataSource: {
      ...base.dataSource,
      name: 'ANMDMR Nomenclator',
      authority: 'ANMDMR',
      jurisdiction: present('RO'),
      url: 'https://nomenclator.anm.ro/medicamente',
      licenseOrPermissionReference: present('ANMDMR-PERM-2026-001'),
      attributionRequirements: present(
        'Source: ANMDMR Nomenclatorul medicamentelor de uz uman',
      ),
      rightsStatus: 'granted',
      allowedUses: [...REQUIRED_PRODUCTION_CATALOGUE_USES],
      prohibitedUses: [],
      permissionExpiresAt: present('2027-05-01T00:00:00Z'),
      reviewedAt: '2026-05-01T00:00:00Z',
    },
    datasetVersion: {
      ...base.datasetVersion,
      rightsApprovalReference: 'ANMDMR-PERM-2026-001',
      clinicalReviewReference: 'CLIN-REVIEW-2026-001',
    },
    atcCodes,
    regulatoryDocuments,
    recordCounts: {
      ...base.recordCounts,
      atcCodes: atcCodes.length,
      regulatoryDocuments: regulatoryDocuments.length,
    },
    ...overrides,
  };
}

function runStage(
  store: FakeStore,
  document: unknown,
  config = rightsGatedConfig(),
) {
  const request: StageRequest = {
    config,
    snapshotBytes: rawBytes(document),
    encoding: 'utf-8',
    ports: store.stagePorts(),
  };
  return stage(request);
}

describe('rights-gated importer staging and publication', () => {
  it('stages and publishes a rights-cleared ANMDMR Nomenclator snapshot with official ATC and external RCP links', async () => {
    const store = new FakeStore();
    const config = rightsGatedConfig();
    const staged = await runStage(store, anmdmrRawDocument(), config);

    expect(staged.status).toBe('staged');
    expect(store.candidates.size).toBe(1);
    const candidateVersionId = [...store.candidates.keys()][0]!;
    const review = store.reviews.get(candidateVersionId)!;

    const published = await publish({
      config,
      candidateVersionId,
      approval: {
        candidateVersionId,
        configSha256: review.configSha256,
        rawSnapshotSha256: review.rawSnapshotSha256,
        candidateSha256: review.candidateSha256,
        baselineVersionId: review.baselineVersionId,
        baselineFingerprint: review.baselineFingerprint,
        approvedBy: 'Release Operator',
        approvedAt: '2026-06-15T00:00:00Z',
        approvalReference: 'ANMDMR-PERM-2026-001',
        largeRemovalApproved: false,
        operationalApproval: true,
      },
      ports: store.publishPorts(),
    });
    expect(published.status).toBe('published');
  });

  it('quarantines non-synthetic sources when rightsStatus is unresolved, denied, or expired', async () => {
    for (const rightsStatus of ['unresolved', 'denied', 'expired'] as const) {
      const store = new FakeStore();
      const base = anmdmrRawDocument();
      const result = await runStage(store, {
        ...base,
        dataSource: { ...base.dataSource, rightsStatus },
      });
      expect(result.status).toBe('quarantined');
      expect(store.candidates.size).toBe(0);
    }
  });

  it('quarantines production sources missing required allowedUses or with expired permissionExpiresAt', async () => {
    const storeMissingUse = new FakeStore();
    const base = anmdmrRawDocument();
    const missingUseResult = await runStage(storeMissingUse, {
      ...base,
      dataSource: {
        ...base.dataSource,
        allowedUses: ['server-storage', 'transformation', 'display'],
      },
    });
    expect(missingUseResult.status).toBe('quarantined');

    const storeExpired = new FakeStore();
    const expiredResult = await runStage(
      storeExpired,
      {
        ...base,
        dataSource: {
          ...base.dataSource,
          permissionExpiresAt: present('2026-06-01T00:00:00.000Z'),
        },
      },
      rightsGatedConfig({ evaluationTimestamp: '2026-06-15T00:00:00.000Z' }),
    );
    expect(expiredResult.status).toBe('quarantined');
  });

  it('quarantines regulatory documents with cachedContentReference when cacheRightsStatus is not permitted', async () => {
    const store = new FakeStore();
    const base = anmdmrRawDocument();
    const result = await runStage(store, {
      ...base,
      regulatoryDocuments: [
        {
          ...base.regulatoryDocuments[0]!,
          cacheRightsStatus: 'prohibited',
          cachedContentReference: present('bucket://rcp/rcp-001.pdf'),
        },
      ],
    });
    expect(result.status).toBe('quarantined');
    expect(store.candidates.size).toBe(0);
  });

  it('halts publication when a source decision is revoked after staging', async () => {
    const store = new FakeStore();
    const stageConfig = rightsGatedConfig();
    const staged = await runStage(store, anmdmrRawDocument(), stageConfig);
    expect(staged.status).toBe('staged');
    const candidateVersionId = [...store.candidates.keys()][0]!;
    const review = store.reviews.get(candidateVersionId)!;

    const revokedRecord = revokeSourceDecision(approvedDecision(), {
      revokedAt: '2026-06-16T00:00:00.000Z',
      revokedBy: 'Legal Counsel',
      reason: 'Permission withdrawn',
      affectedDatasetVersionIds: [candidateVersionId],
      handlingPlan: 'Halt publication and flag cached bundles',
    });

    const publishResult = await publish({
      config: rightsGatedConfig({
        sourceDecisionRegistry: [revokedRecord],
        evaluationTimestamp: '2026-06-17T00:00:00.000Z',
      }),
      candidateVersionId,
      approval: {
        candidateVersionId,
        configSha256: review.configSha256,
        rawSnapshotSha256: review.rawSnapshotSha256,
        candidateSha256: review.candidateSha256,
        baselineVersionId: review.baselineVersionId,
        baselineFingerprint: review.baselineFingerprint,
        approvedBy: 'Release Operator',
        approvedAt: '2026-06-17T00:00:00Z',
        approvalReference: 'ANMDMR-PERM-2026-001',
        largeRemovalApproved: false,
        operationalApproval: true,
      },
      ports: store.publishPorts(),
    });
    expect(publishResult.status).toBe('rejected');
    expect(publishResult.reason).toBe('rights-rejected');
  });
});
