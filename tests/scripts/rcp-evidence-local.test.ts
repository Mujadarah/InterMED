import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseAnmdmrHtmlRows,
  resolveAnmdmrProductMapping,
  validateEmaDocumentReference,
  validateRcpLocalPathLexically,
  type AnmdmrMappingRow,
} from '../../scripts/rcp-evidence-local.ts';

function row(overrides: Partial<AnmdmrMappingRow> = {}): AnmdmrMappingRow {
  return {
    cim: 'FICT-CIM-1',
    commercialName: 'FICT PRODUCT 1 mg',
    dci: 'FICT INGREDIENT',
    dosageForm: 'fictional tablet',
    strength: '1 mg',
    authorizationInfo: 'FICT-APP-1',
    packaging: 'fictional package',
    updatedAt: 'fictional-date',
    sourceRowNumbers: [2],
    ...overrides,
  };
}

function htmlFixture(url = 'https://www.anm.ro/_/_RCP/FICT.pdf'): string {
  return (
    '<button type="button"' +
    ' data-dencom="FICT PRODUCT 1 mg"' +
    ' data-dci="FICT INGREDIENT"' +
    ' data-formafarm="fictional tablet"' +
    ' data-conc="1 mg"' +
    ' data-cim="FICT-CIM-1"' +
    ' data-nrdtamb="FICT-APP-1"' +
    ' data-linkrcp="' +
    url +
    '"' +
    ' data-linkpro="" data-linkamb="">Detalii</button>'
  );
}

describe('ANMDMR local HTML mapping parser', () => {
  it('parses bounded fictional data attributes without retaining markup', () => {
    const rows = parseAnmdmrHtmlRows(htmlFixture());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      cim: 'FICT-CIM-1',
      authorizationInfo: 'FICT-APP-1',
      rcpUrl: 'https://www.anm.ro/_/_RCP/FICT.pdf',
    });
  });
});

describe('ANMDMR product/authorization mapping', () => {
  it('confirms exact mapping only when CIM, authorization, fields, and RCP URL agree', () => {
    const result = resolveAnmdmrProductMapping(
      {
        method: 'anmdmr-exact-cim-authorization',
        cim: 'FICT-CIM-1',
        authorizationNumber: 'FICT-APP-1',
      },
      [row()],
      parseAnmdmrHtmlRows(htmlFixture()),
      'https://www.anm.ro/_/_RCP/FICT.pdf',
    );
    expect(result.product.mappingStatus).toBe('exact');
    expect(result.product.cim).toBe('FICT-CIM-1');
    expect(result.product.commercialName).toBe('FICT PRODUCT 1 mg');
  });

  it('does not exact-map when the HTML RCP URL differs', () => {
    const result = resolveAnmdmrProductMapping(
      {
        method: 'anmdmr-exact-cim-authorization',
        cim: 'FICT-CIM-1',
        authorizationNumber: 'FICT-APP-1',
      },
      [row()],
      parseAnmdmrHtmlRows(htmlFixture('http://www.anm.ro/_/_RCP/OTHER.pdf')),
      'https://www.anm.ro/_/_RCP/FICT.pdf',
    );
    expect(result.product.mappingStatus).toBe('unresolved');
    expect(result.issues.join(' ')).toContain('rcp-url-mismatch');
  });

  it('reports multiple same-name workbook rows as ambiguous without selecting one', () => {
    const result = resolveAnmdmrProductMapping(
      {
        method: 'anmdmr-commercial-name',
        commercialName: 'FICT PRODUCT 1 mg',
      },
      [
        row({ cim: 'FICT-CIM-1', authorizationInfo: 'FICT-APP-1' }),
        row({
          cim: 'FICT-CIM-2',
          authorizationInfo: 'FICT-APP-2',
          sourceRowNumbers: [3],
        }),
      ],
      [],
      'https://example.invalid/fictional.pdf',
    );
    expect(result.product.mappingStatus).toBe('ambiguous');
    expect(result.product.cim).toBeNull();
    expect(result.product.authorizationNumber).toBeNull();
    expect(result.product.strength).toBe('1 mg');
  });

  it('never infers exact authorization from a unique commercial-name match', () => {
    const result = resolveAnmdmrProductMapping(
      {
        method: 'anmdmr-commercial-name',
        commercialName: 'FICT PRODUCT 1 mg',
      },
      [row()],
      [],
      'https://example.invalid/fictional.pdf',
    );
    expect(result.product.mappingStatus).toBe('unresolved');
    expect(result.product.cim).toBeNull();
  });

  it('reports missing workbook coverage separately', () => {
    const result = resolveAnmdmrProductMapping(
      {
        method: 'anmdmr-commercial-name',
        commercialName: 'NOT PRESENT',
      },
      [row()],
      [],
      'https://example.invalid/fictional.pdf',
    );
    expect(result.product.mappingStatus).toBe('missing');
  });
});

describe('EMA document reference validation', () => {
  const json = JSON.stringify({
    data: [
      {
        id: 'FICT-DOC-1',
        type: 'product-information',
        medicine_name: 'FICT MEDICINE',
        ema_product_number: 'FICT/H/C/000001',
        last_updated_date: '2026-01-02T00:00:00Z',
        document_url: 'https://www.ema.europa.eu/en/documents/fictional_en.pdf',
        translations: {
          ro: 'https://www.ema.europa.eu/ro/documents/fictional_ro.pdf',
        },
      },
    ],
  });

  it('confirms exact Romanian translation URL and product number', () => {
    const result = validateEmaDocumentReference(
      json,
      {
        emaDocumentId: 'FICT-DOC-1',
        emaProductNumber: 'FICT/H/C/000001',
      },
      'https://www.ema.europa.eu/ro/documents/fictional_ro.pdf',
    );
    expect(result.status).toBe('exact');
    expect(result.versionOrDate).toBe('2026-01-02T00:00:00Z');
  });

  it('fails closed on URL or product mismatch', () => {
    const result = validateEmaDocumentReference(
      json,
      {
        emaDocumentId: 'FICT-DOC-1',
        emaProductNumber: 'FICT/H/C/000002',
      },
      'https://www.ema.europa.eu/ro/documents/fictional_ro.pdf',
    );
    expect(result.status).toBe('unresolved');
  });
});

describe('local path boundaries', () => {
  it('rejects relative and network-style paths before file access', () => {
    expect(() => validateRcpLocalPathLexically('relative/file.json')).toThrow();
    expect(() =>
      validateRcpLocalPathLexically(
        '\\\\example.invalid\\share\\file.json',
        'win32',
      ),
    ).toThrow();
  });

  it('accepts ordinary absolute local paths', () => {
    expect(() =>
      validateRcpLocalPathLexically('/tmp/fictional.json'),
    ).not.toThrow();
    expect(() =>
      validateRcpLocalPathLexically('C:\\fictional\\file.json', 'win32'),
    ).not.toThrow();
  });
});

function expectedEntrypointCode(code: string): string {
  return process.platform === 'win32' ? 'unsupported-platform' : code;
}

describe('local pilot entrypoint boundaries', () => {
  function runCli(
    manifest: unknown,
    workdir: string,
  ): { status: number; stderr: string } {
    const directory = mkdtempSync(join(tmpdir(), 'intermed-rcp-cli-'));
    const manifestPath = join(directory, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify(manifest));
    try {
      try {
        execFileSync(process.execPath, [
          resolve('scripts/rcp-evidence-pilot.ts'),
          '--manifest',
          manifestPath,
          '--workdir',
          workdir,
        ]);
        return { status: 0, stderr: '' };
      } catch (error) {
        const failure = error as { status?: number; stderr?: Buffer };
        return {
          status: failure.status ?? 1,
          stderr: (failure.stderr ?? Buffer.from('')).toString('utf8'),
        };
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }

  function minimalManifest(): Record<string, unknown> {
    return {
      manifestVersion: 'rcp-evidence-pilot-v1',
      references: {},
      crosswalk: {
        version: 'fictional-v1',
        entries: [
          {
            key: 'fictional-a',
            label: 'fictional a',
            aliases: [],
            identityStatus: 'candidate-unverified',
            authoritySystem: null,
            authorityIdentifier: null,
            kind: 'single-ingredient',
          },
        ],
      },
      gates: {
        rights: {
          privateLocalAssessment: 'approved',
          redistribution: 'unresolved',
          translation: 'unresolved',
          commercialUse: 'unresolved',
          thirdPartyContent: 'unresolved',
        },
        clinicalReview: { status: 'not-reviewed' },
      },
      documents: [
        {
          documentId: 'fictional-doc',
          regulator: 'ANMDMR',
          documentType: 'RCP',
          officialUrl: 'https://example.invalid/fictional.pdf',
          productLookup: {
            method: 'anmdmr-commercial-name',
            commercialName: 'FICT',
          },
          sourceProductIngredientKeys: ['fictional-a'],
        },
      ],
    };
  }

  it('rejects private output inside the repository before any source access', () => {
    const result = runCli(minimalManifest(), resolve('.rcp-private-output'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      expectedEntrypointCode('invalid-output-directory'),
    );
  });

  it('rejects unsupported crosswalk identity before any source access', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'intermed-rcp-workdir-'));
    try {
      const manifest = minimalManifest();
      (
        (manifest.crosswalk as { entries: Array<Record<string, unknown>> })
          .entries[0] ?? {}
      ).identityStatus = 'invented-exactness';
      const result = runCli(manifest, workdir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        expectedEntrypointCode('invalid-manifest'),
      );
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });

  it('rejects exact-authority crosswalk entries without authority identifiers', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'intermed-rcp-workdir-'));
    try {
      const manifest = minimalManifest();
      const entry = (
        manifest.crosswalk as { entries: Array<Record<string, unknown>> }
      ).entries[0];
      if (!entry) throw new Error('fixture missing crosswalk entry');
      entry.identityStatus = 'exact-authority';
      entry.authoritySystem = 'fictional-authority';
      entry.authorityIdentifier = null;
      const result = runCli(manifest, workdir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        expectedEntrypointCode('invalid-manifest'),
      );
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });

  it('rejects exact-authority identity claims that lack versioned alias evidence', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'intermed-rcp-workdir-'));
    try {
      const manifest = minimalManifest();
      const entry = (
        manifest.crosswalk as { entries: Array<Record<string, unknown>> }
      ).entries[0];
      if (!entry) throw new Error('fixture missing crosswalk entry');
      entry.identityStatus = 'exact-authority';
      entry.authoritySystem = 'fictional-authority';
      entry.authorityIdentifier = 'FICT-ID';
      const result = runCli(manifest, workdir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        expectedEntrypointCode('invalid-manifest'),
      );
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });

  it('requires the pinned SMS CSV reference before using EMA SMS exact identity evidence', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'intermed-rcp-workdir-'));
    try {
      const manifest = minimalManifest();
      const entry = (
        manifest.crosswalk as { entries: Array<Record<string, unknown>> }
      ).entries[0];
      if (!entry) throw new Error('fixture missing crosswalk entry');
      entry.identityStatus = 'exact-authority';
      entry.authoritySystem = 'EMA-SMS';
      entry.authorityIdentifier = 'FICT-SMS-ID';
      entry.identityEvidence = [
        {
          alias: 'fictional a',
          method: 'official-bilingual-parallel-text',
          evidenceVersion: 'fictional-evidence-v1',
          authoritySystem: 'EMA-SMS',
          authorityIdentifier: 'FICT-SMS-ID',
          reviewStatus: 'candidate-corroborated',
          sources: [
            {
              url: 'https://www.ema.europa.eu/en/documents/fictional_en.pdf',
              sha256: 'a'.repeat(64),
              locator: 'fictional parallel passage',
            },
          ],
        },
      ];
      (
        manifest.references as {
          anmdmrWorkbook: { url: string; expectedSha256: string };
        }
      ).anmdmrWorkbook = {
        url: 'https://nomenclator.anm.ro/files/nomenclator.xlsx',
        expectedSha256: 'a'.repeat(64),
      };
      const result = runCli(manifest, workdir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        expectedEntrypointCode('invalid-manifest'),
      );
      expect(result.stderr).not.toContain('source-fetch-failed');
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });

  it('rejects a missing workbook reference before any source access', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'intermed-rcp-workdir-'));
    try {
      const manifest = minimalManifest();
      (
        (manifest.documents as Array<Record<string, unknown>>)[0] ?? {}
      ).officialUrl =
        'https://www.ema.europa.eu/ro/documents/product-information/fictional_ro.pdf';
      const result = runCli(manifest, workdir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        expectedEntrypointCode('invalid-manifest'),
      );
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });

  it('rejects unsupported document types before any source access', () => {
    const workdir = mkdtempSync(join(tmpdir(), 'intermed-rcp-workdir-'));
    try {
      const manifest = minimalManifest();
      (
        (manifest.documents as Array<Record<string, unknown>>)[0] ?? {}
      ).documentType = 'package-leaflet';
      const result = runCli(manifest, workdir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        expectedEntrypointCode('invalid-manifest'),
      );
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });

  it('rejects a symlinked workdir that physically resolves inside the repository', () => {
    const directory = mkdtempSync(join(tmpdir(), 'intermed-rcp-link-'));
    const workdir = join(directory, 'repo-link');
    try {
      symlinkSync(resolve('.'), workdir, 'dir');
      const result = runCli(minimalManifest(), workdir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        expectedEntrypointCode('invalid-output-directory'),
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
