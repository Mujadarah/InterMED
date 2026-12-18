import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { SourcePermissionRecord } from '@intermed/domain';
import {
  readPrivateAnmdmrCatalogue,
  refreshAnmdmrCatalogue,
} from '../../packages/importer/src/anmdmr-refresh';
import {
  ANMDMR_PERSONAL_APPWRITE_USER,
  publishReviewedAnmdmrCatalogue,
  publishReviewedPersonalAnmdmrCatalogue,
  type AnmdmrPersonalReleaseApproval,
  type AnmdmrReleaseApproval,
} from '../../packages/importer/src/anmdmr-publication';
import { downloadAnmdmrWorkbook } from '../../scripts/anmdmr-workbook-transport';
import { FakeStore } from './support/fake-ports';
import { testConfig } from './support/synthetic-raws';
import { buildXlsxWorkbook } from './support/xlsx-fixture-builder';

const time = '2026-12-14T19:00:00.000Z';
const hash = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

function scenario() {
  const workbook = buildXlsxWorkbook([
    [
      'Cod CIM',
      'Denumire comerciala',
      'DCI',
      'Forma farmaceutica',
      'Concentratie',
    ],
    ['W90000801', 'Fictivol', 'Fictivolinum', 'Comprimate', '10 mg'],
    ['W90000802', 'Placebex A', 'Placebexinum', 'Comprimate', '10 mg'],
    ['W90000802', 'Placebex B', 'Placebexinum', 'Comprimate', '10 mg'],
  ]);
  const permission: SourcePermissionRecord = {
    sourceKey: 'anmdmr.nomenclator',
    sourceVersion: '2026-12-14',
    state: 'approved',
    rightsStatus: 'granted',
    grantedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2027-01-01T00:00:00.000Z',
    allowedUses: ['retrieval', 'server-storage', 'transformation'],
    prohibitedUses: [],
    rightsReference: 'fixture-only',
    clinicalReviewReference: 'fixture-only',
  };
  const fetchWorkbook = vi.fn(
    async () => new Response(Uint8Array.from(workbook)),
  );
  return {
    fetchWorkbook,
    input: {
      enabled: true,
      sourceVersion: permission.sourceVersion,
      workbookSha256: hash(workbook),
      permission,
      now: () => time,
    },
    ports: {
      downloadWorkbook: () => downloadAnmdmrWorkbook(fetchWorkbook),
      sha256: hash,
      hasStagedWorkbook: vi.fn(async () => false),
      stagePrivately: vi.fn<
        Parameters<typeof refreshAnmdmrCatalogue>[1]['stagePrivately']
      >(async () => {}),
    },
  };
}

describe('scheduled ANMDMR refresh', () => {
  it('does not contact the source without an enabled, correctly scoped grant', async () => {
    const { input, ports, fetchWorkbook } = scenario();
    for (const patch of [
      { enabled: false },
      { permission: null },
      { sourceVersion: 'another-version' },
      {
        permission: {
          ...input.permission,
          allowedUses: ['retrieval' as const],
        },
      },
    ]) {
      const result = await refreshAnmdmrCatalogue(
        { ...input, ...patch },
        ports,
      );
      expect(result.status).toBe('blocked');
    }
    expect(fetchWorkbook).not.toHaveBeenCalled();
    expect(ports.stagePrivately).not.toHaveBeenCalled();
  });

  it('stages only the accepted records and identifies the snapshot by its SHA-256', async () => {
    const { input, ports, fetchWorkbook } = scenario();
    await expect(refreshAnmdmrCatalogue(input, ports)).resolves.toMatchObject({
      status: 'staged',
      acceptedProducts: 1,
      quarantinedRows: 2,
    });
    expect(fetchWorkbook).toHaveBeenCalledWith(
      'https://nomenclator.anm.ro/files/nomenclator.xlsx',
      expect.objectContaining({ redirect: 'error' }),
    );
    const [stage] = ports.stagePrivately.mock.calls[0]!;
    expect(stage.workbookSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(stage.catalogue.products.map((item) => item.commercialName)).toEqual(
      ['Fictivol'],
    );
    expect(stage.catalogue.datasetVersions[0]).toMatchObject({
      dataset: 'anmdmr',
      status: 'staging',
      coverage: 'incomplete',
      rightsApprovalReference: 'not-approved',
    });
  });

  it('reports identity-only deltas and fails closed on a corrupt comparison stage', async () => {
    const { input, ports } = scenario();
    await refreshAnmdmrCatalogue(input, ports);
    const stage = ports.stagePrivately.mock.calls[0]![0];
    const valid = JSON.stringify(stage);
    const snapshot = readPrivateAnmdmrCatalogue(valid, stage.workbookSha256);
    const [existing] = snapshot.products;
    if (!existing) throw new Error('Missing fixture product');
    const readComparisonBaseline = vi.fn(async () => ({
      ...snapshot,
      products: [
        { ...existing, sourceVersion: 'older', lastSeenAt: time },
        { ...existing, sourceProductId: 'W90000802' },
      ],
    }));
    ports.stagePrivately.mockClear();
    await expect(
      refreshAnmdmrCatalogue(input, { ...ports, readComparisonBaseline }),
    ).resolves.toMatchObject({
      status: 'staged',
      sourceVersion: input.sourceVersion,
      conflictingCimGroups: 1,
      delta: { added: 0, changed: 0, removed: 1, unchanged: 1 },
    });
    ports.stagePrivately.mockClear();
    expect(() =>
      readPrivateAnmdmrCatalogue(valid, stage.workbookSha256, 'wrong-version'),
    ).toThrow('Invalid private ANMDMR stage');
    await expect(
      refreshAnmdmrCatalogue(input, {
        ...ports,
        readComparisonBaseline: async () =>
          readPrivateAnmdmrCatalogue('{}', stage.workbookSha256),
      }),
    ).resolves.toEqual({ status: 'failed', reason: 'private-storage' });
    expect(ports.stagePrivately).not.toHaveBeenCalled();
  });

  it('does not parse or stage a changed workbook without a matching review', async () => {
    const { input, ports, fetchWorkbook } = scenario();
    fetchWorkbook.mockResolvedValueOnce(new Response('changed workbook'));
    await expect(refreshAnmdmrCatalogue(input, ports)).resolves.toEqual({
      status: 'blocked',
      reason: 'workbook-not-approved',
    });
    expect(ports.hasStagedWorkbook).not.toHaveBeenCalled();
    expect(ports.stagePrivately).not.toHaveBeenCalled();
  });

  it('rejects an oversized response and a grant that expires before staging', async () => {
    const { input, ports, fetchWorkbook } = scenario();
    fetchWorkbook.mockResolvedValueOnce(
      new Response('small fixture', {
        headers: { 'content-length': '999999999' },
      }),
    );
    await expect(refreshAnmdmrCatalogue(input, ports)).resolves.toEqual({
      status: 'failed',
      reason: 'size',
    });
    const now = vi
      .fn(() => '2027-01-01T00:00:00.000Z')
      .mockReturnValueOnce(time);
    await expect(
      refreshAnmdmrCatalogue({ ...input, now }, ports),
    ).resolves.toEqual({
      status: 'blocked',
      reason: 'rights',
    });
    expect(ports.stagePrivately).not.toHaveBeenCalled();
  });

  it('skips previously staged bytes and writes nothing on upstream failure', async () => {
    const { input, ports, fetchWorkbook } = scenario();
    ports.hasStagedWorkbook.mockResolvedValueOnce(true);
    await expect(refreshAnmdmrCatalogue(input, ports)).resolves.toMatchObject({
      status: 'unchanged',
    });
    fetchWorkbook.mockResolvedValueOnce(
      new Response('unavailable', { status: 503 }),
    );
    await expect(refreshAnmdmrCatalogue(input, ports)).resolves.toMatchObject({
      status: 'failed',
      reason: 'upstream-http',
    });
    expect(ports.stagePrivately).not.toHaveBeenCalled();
  });
});

describe('reviewed ANMDMR publication', () => {
  async function releaseScenario() {
    const { input, ports } = scenario();
    await refreshAnmdmrCatalogue(input, ports);
    const stage = ports.stagePrivately.mock.calls[0]![0];
    const stagedBytes = new TextEncoder().encode(JSON.stringify(stage));
    const store = new FakeStore();
    store.publicationTimestamp = time;
    const sourceVersion = input.sourceVersion;
    const approval: AnmdmrReleaseApproval = {
      permission: {
        ...input.permission,
        allowedUses: [
          ...input.permission.allowedUses,
          'display',
          'offline-cache',
          'redistribution',
        ],
      },
      stagedFileSha256: hash(stagedBytes),
      workbookSha256: stage.workbookSha256,
      approvedBy: 'test-reviewer',
      approvedAt: time,
      approvalReference: 'fixture-review',
      attribution: 'Fictional test source only',
      acceptsQuarantinedRows: true,
      acceptsLargeRemoval: false,
      baselineVersionId: null,
      baselineFingerprint: null,
    };
    return {
      store,
      request: {
        stagedBytes,
        approval,
        config: testConfig({
          sourceKey: input.permission.sourceKey,
          sourceVersion,
        }),
        now: () => time,
        ports: store.publishPorts(),
      },
    };
  }

  it('refuses missing offline rights, edited bytes and an unreviewed partial catalogue', async () => {
    const { store, request } = await releaseScenario();
    const { approval } = request;
    await expect(
      publishReviewedAnmdmrCatalogue({
        ...request,
        approval: {
          ...approval,
          permission: {
            ...approval.permission,
            prohibitedUses: ['offline-cache'],
          },
        },
      }),
    ).resolves.toEqual({ status: 'blocked', reason: 'rights-not-permitted' });
    await expect(
      publishReviewedAnmdmrCatalogue({
        ...request,
        approval: { ...approval, stagedFileSha256: '0'.repeat(64) },
      }),
    ).resolves.toEqual({ status: 'blocked', reason: 'unreviewed-stage' });
    await expect(
      publishReviewedAnmdmrCatalogue({
        ...request,
        approval: { ...approval, acceptsQuarantinedRows: false },
      }),
    ).resolves.toEqual({
      status: 'blocked',
      reason: 'quarantined-rows-not-reviewed',
    });
    expect(store.manifests.size).toBe(0);
    expect(store.files.size).toBe(0);
  });

  it('publishes the explicitly reviewed identity subset and exposes incomplete coverage', async () => {
    const { store, request } = await releaseScenario();
    const result = await publishReviewedAnmdmrCatalogue(request);
    expect(result).toMatchObject({ status: 'published' });
    const [manifest] = store.manifests.values();
    expect(manifest).toMatchObject({
      dataset: 'anmdmr',
      coverage: 'incomplete',
      recordCounts: {
        products: 1,
        regulatoryDocuments: 0,
        medicationIngredients: 0,
        atcCodes: 0,
      },
    });
    const [file] = store.files.values();
    const payload = JSON.parse(new TextDecoder().decode(file));
    expect(payload.products[0].commercialName).toBe('Fictivol');
    expect(payload.products).toHaveLength(1);
    expect(payload.dataSources[0]).toMatchObject({
      rightsStatus: 'granted',
      attributionRequirements: {
        status: 'present',
        value: 'Fictional test source only',
      },
    });
  });

  it('seals a distinct account-only generation without redistribution permissions', async () => {
    const { store, request } = await releaseScenario();
    const approval: AnmdmrPersonalReleaseApproval = {
      ...request.approval,
      audience: 'personal-shell-test' as const,
      appwriteUserId: ANMDMR_PERSONAL_APPWRITE_USER,
      permission: {
        ...request.approval.permission,
        allowedUses: request.approval.permission.allowedUses.filter(
          (use) => use !== 'redistribution',
        ),
        prohibitedUses: ['redistribution' as const],
      },
    };
    await expect(
      publishReviewedAnmdmrCatalogue({ ...request, approval }),
    ).resolves.toMatchObject({ reason: 'rights-not-permitted' });
    await expect(
      publishReviewedPersonalAnmdmrCatalogue({
        ...request,
        approval: { ...approval, permission: request.approval.permission },
      }),
    ).resolves.toMatchObject({ reason: 'rights-not-permitted' });
    expect(store.files.size).toBe(0);
    const result = await publishReviewedPersonalAnmdmrCatalogue({
      ...request,
      approval,
    });
    expect(result).toMatchObject({ status: 'published' });
    const [file] = store.files.values();
    const payload = JSON.parse(new TextDecoder().decode(file));
    expect(payload.datasetVersions[0].id).toMatch(/-personal-ios$/);
    expect(payload.products[0].datasetVersionId).toBe(
      payload.datasetVersions[0].id,
    );
    expect(payload.dosageForms[0].datasetVersionId).toBe(
      payload.datasetVersions[0].id,
    );
    expect(payload.dataSources[0]).toMatchObject({
      allowedUses: [
        'retrieval',
        'server-storage',
        'transformation',
        'display',
        'offline-cache',
      ],
      prohibitedUses: ['redistribution'],
    });
  });

  it('read-verifies a prior commit after the baseline advances without writing it again', async () => {
    const { store, request } = await releaseScenario();
    const first = await publishReviewedAnmdmrCatalogue(request);
    expect(first).toMatchObject({ status: 'published' });
    const [version] = store.manifests.keys();
    store.baseline = {
      baselineVersionId: version ?? 'advanced-version',
      baselineFingerprint: 'advanced-fingerprint',
    };
    const previousWrites = store.calls.filter((name) =>
      name.startsWith('write'),
    );
    await expect(
      publishReviewedAnmdmrCatalogue(request),
    ).resolves.toMatchObject({
      status: 'already-published',
    });
    expect(store.calls.filter((name) => name.startsWith('write'))).toEqual(
      previousWrites,
    );
  });
});
