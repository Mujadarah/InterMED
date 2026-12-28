import type * as fsPromises from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import {
  mkdir,
  symlink,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rm,
  stat,
  writeFile,
  readdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fictionalInput } from '../../scripts/rcp-review-fixture.ts';
import {
  buildEvidenceRegistry,
  type RcpEvidenceDocumentInput,
} from '../../scripts/rcp-evidence-core.ts';
import { intakeLedger } from '../../scripts/rcp-intake.ts';

const input = fictionalInput('original');
const a = input.documents[0]!;
const body = a.pages[0]!.text;
function ledger(
  documents: RcpEvidenceDocumentInput[],
  crosswalk = input.crosswalk,
) {
  return intakeLedger(
    buildEvidenceRegistry({ ...input, documents, crosswalk }),
  );
}

it('retains three presentations including mapping and provenance failures without source content', () => {
  const marker = 'PATIENT-FICT-007';
  const docs = [
    a,
    {
      ...a,
      documentId: 'b',
      product: {
        ...a.product,
        mappingStatus: 'ambiguous' as const,
        mappingEvidenceRefs: [marker],
      },
    },
    {
      ...a,
      documentId: 'c',
      sha256: 'invalid',
      documentReferenceIssues: [marker],
    },
  ];
  const registry = buildEvidenceRegistry({ ...input, documents: docs });
  const result = intakeLedger({
    ...registry,
    candidates: registry.candidates.map((c) => ({
      ...c,
      exactExcerpt: marker,
      draftSynthesis: marker,
      locator: { ...c.locator, unexpected: marker },
    })),
  });
  expect(result.rows).toHaveLength(3);
  expect(result.rows.find((r) => r.documentId === a.documentId)).toMatchObject({
    candidateCount: 1,
    exclusionCount: 0,
    blockers: [],
    authorizationNumber: 'FICT-APP-A/01',
    cim: 'FICT-CIM-A',
    strength: '1mg',
    dosageForm: 'COMPR. FILM.',
    route: 'ORAL',
    sectionStart: 1,
    sectionEnd: 1,
    termId: '200000029809',
    sourceSha256: a.sha256,
    officialUrl: a.officialUrl,
  });
  expect(result.rows.find((r) => r.documentId === 'b')).toMatchObject({
    candidateCount: 0,
    blockers: ['mapping'],
    cim: null,
    authorizationNumber: null,
    action: 'resolve-exact-identity',
  });
  expect(result.rows.find((r) => r.documentId === 'c')).toMatchObject({
    candidateCount: 0,
    blockers: ['provenance'],
    sourceSha256: null,
    action: 'review-source',
  });
  expect(JSON.stringify(result)).not.toMatch(
    /PATIENT|fictional beta|fictional alpha|commercialName|approved|draftSynthesis|mappingEvidence|exactExcerpt|ingredient:|clinicalReview/i,
  );
  expect(result).toEqual(ledger([...docs].reverse()));
  expect(result.interpretation).toBe('no-record-is-not-evidence-of-absence');
});

it('distinguishes eligible zero, exclusions, unresolved targets, missing sections and crosswalk gaps', () => {
  const zero = {
    ...a,
    pages: [
      { pageNumber: 1, text: body.replace('fictional beta', 'unlisted') },
    ],
  };
  expect(ledger([zero]).rows[0]).toMatchObject({
    candidateCount: 0,
    exclusionCount: 0,
    blockers: [],
    action: 'no-matched-crosswalk-term',
    termId: null,
  });
  expect(ledger([input.documents[2]!]).rows[0]).toMatchObject({
    candidateCount: 0,
    exclusionCount: 1,
    action: 'review-exclusions',
  });
  expect(ledger([{ ...a, pages: [] }]).rows[0]?.blockers).toContain(
    'target-span',
  );
  expect(
    ledger([
      { ...a, pages: [{ pageNumber: 1, text: body.replace('4.5 ', '4.7 ') }] },
    ]).rows[0],
  ).toMatchObject({ blockers: ['section'], sectionStart: null });
  expect(
    ledger([{ ...a, sourceProductIngredientKeys: ['unknown'] }]).rows[0]
      ?.blockers,
  ).toContain('crosswalk');
  expect(ledger([input.documents[3]!]).rows[0]).toMatchObject({
    candidateCount: 1,
    blockers: ['crosswalk'],
  });
});

it('binds each source and full crosswalk revision, even for reused document IDs', () => {
  const other = {
    ...a,
    sha256: 'b'.repeat(64),
    pages: input.documents[2]!.pages,
  };
  const rows = ledger([a, other]).rows;
  expect(rows.map((r) => r.candidateCount).sort()).toEqual([0, 1]);
  const ids = [
    ...rows,
    ledger([{ ...a, documentVersionOrDate: 'revision' }]).rows[0]!,
    ledger([a], { ...input.crosswalk, version: 'new' }).rows[0]!,
    ledger([a], {
      ...input.crosswalk,
      entries: input.crosswalk.entries.slice(0, 2),
    }).rows[0]!,
  ].map((r) => r.identity);
  expect(new Set(ids).size).toBe(5);
});

it('omits untrusted URL credentials and ambiguous counts', () => {
  const doc = {
    ...a,
    officialUrl: 'https://example.invalid/a.pdf?token=PRIVATE',
  };
  const result = ledger([doc, doc]);
  expect(result.rows).toHaveLength(2);
  expect(result.rows[0]).toMatchObject({
    officialUrl: null,
    candidateCount: null,
    exclusionCount: null,
    action: 'review-source',
  });
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
});

// Run the existing entry point without a network, workbook, or PDF parser.
it
  .skipIf(process.platform === 'win32')
  .each([
    'success',
    'transport',
    'hash',
    'parser',
    'summary-link',
    'ledger-link',
    'prior-summary-link',
    'prior-ledger-link',
    'prior-candidate-link',
    'ledger-rename-error',
  ])('private pilot output: %s', async (mode) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'rcp-ledger-')));
  const manifest = join(dir, 'manifest.json');
  const out = join(dir, 'out');
  const args = process.argv,
    exitCode = process.exitCode;
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    await writeFile(
      manifest,
      JSON.stringify({
        ...input,
        manifestVersion: 'rcp-evidence-pilot-v1',
        requestDelayMs: 0,
        references: {
          anmdmrWorkbook: { url: 'https://example.invalid/book' },
        },
        documents: [
          {
            ...a,
            productLookup: {
              method: 'anmdmr-commercial-name',
              commercialName: 'FICT',
            },
            ...(mode === 'hash' ? { expectedSha256: 'a'.repeat(64) } : {}),
          },
        ],
      }),
    );
    vi.resetModules();
    vi.doMock('../../scripts/rcp-official-fetch.ts', () => ({
      validateOfficialTransferUrl: () => {},
      fetchWithValidatedRedirects: async () =>
        new Response('fixture', { status: mode === 'transport' ? 503 : 200 }),
    }));
    vi.doMock('../../packages/importer/src/xlsx-reader.ts', () => ({
      readFirstXlsxWorksheet: async () => ({
        ok: true,
        rows: [
          {
            cells: [
              'cod cim',
              'denumire comerciala',
              'dci',
              'forma farmaceutica',
              'concentratie',
              'nr / data ambalaj app',
            ],
          },
        ],
      }),
    }));
    vi.doMock('node:child_process', () => ({
      execFile: (
        _cmd: string,
        argv: string[],
        _opts: unknown,
        done: (error: Error | null) => void,
      ) => {
        if (mode === 'parser') return done(Error('fixture'));
        void writeFile(argv[2]!, JSON.stringify({ pages: a.pages })).then(
          () => done(null),
          done,
        );
      },
    }));
    const results = [
      'candidate-review-export.json',
      'intake-ledger.json',
      'aggregate-summary.json',
    ];
    const hostile = mode.endsWith('ledger-link')
      ? 'intake-ledger.json'
      : mode.endsWith('summary-link')
        ? 'aggregate-summary.json'
        : 'candidate-review-export.json';
    const prior = mode.startsWith('prior-')
      ? results.filter((name) => name !== hostile)
      : [];
    if (mode.endsWith('-link')) {
      await mkdir(out);
      await symlink(manifest, join(out, hostile));
      for (const name of prior)
        await writeFile(join(out, name), 'previous-' + name, { mode: 0o600 });
    }
    if (mode === 'ledger-rename-error') {
      vi.doMock('node:fs/promises', async (importOriginal) => {
        const fs = await importOriginal<typeof fsPromises>();
        return {
          ...fs,
          rename: async (from: string, to: string) => {
            if (to === join(out, 'intake-ledger.json'))
              throw Error('simulated rename failure');
            await fs.rename(from, to);
          },
        };
      });
    }
    const original = await readFile(manifest, 'utf8');
    process.argv = [
      process.execPath,
      resolve('scripts/rcp-evidence-pilot.ts'),
      '--manifest',
      manifest,
      '--workdir',
      out,
    ];
    await import('../../scripts/rcp-evidence-pilot.ts');
    const files = (await readdir(out))
      .filter((name) => !['source-cache', 'extracted-pages'].includes(name))
      .sort();
    if (mode.endsWith('-link')) {
      expect(stderr.mock.calls[0]?.[0]).toContain('invalid-output-target');
      expect(stdout).not.toHaveBeenCalled();
      expect(await readlink(join(out, hostile))).toBe(manifest);
      expect(await readFile(manifest, 'utf8')).toBe(original);
      expect(files).toEqual([...prior, hostile].sort());
      for (const name of prior)
        expect(await readFile(join(out, name), 'utf8')).toBe(
          'previous-' + name,
        );
      return;
    }
    if (mode === 'ledger-rename-error') {
      expect(stderr.mock.calls[0]?.[0]).toContain('local-error');
      expect(stdout).not.toHaveBeenCalled();
      expect(files).toEqual(['candidate-review-export.json']);
      return;
    }
    if (mode !== 'success') {
      expect(stderr.mock.calls[0]?.[0]).toContain(
        mode === 'transport'
          ? 'source-fetch-failed'
          : mode === 'hash'
            ? 'input-metadata-mismatch'
            : 'pdf-extraction-failed',
      );
      expect(stdout).not.toHaveBeenCalled();
      expect(
        (await readdir(out)).filter((name) => name.endsWith('.json')),
      ).toEqual([]);
      return;
    }
    expect(stderr.mock.calls).toEqual([]);
    const file = join(out, 'intake-ledger.json');
    expect((await stat(out)).mode & 0o777).toBe(0o700);
    expect(files).toEqual(results.sort());
    for (const name of results)
      expect((await stat(join(out, name))).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(file, 'utf8')).rows).toHaveLength(1);
    const summary = await readFile(join(out, 'aggregate-summary.json'), 'utf8');
    expect(stdout.mock.calls).toEqual([[summary]]);
    expect(JSON.parse(summary).outputFiles).toEqual({
      candidateReviewExport: 'candidate-review-export.json',
    });
    expect(summary).not.toMatch(
      /ledger|fictional-a|fictional beta|reviewIdentity/i,
    );
  } finally {
    process.argv = args;
    process.exitCode = exitCode;
    vi.restoreAllMocks();
    vi.doUnmock('../../scripts/rcp-official-fetch.ts');
    vi.doUnmock('../../packages/importer/src/xlsx-reader.ts');
    vi.doUnmock('node:child_process');
    vi.doUnmock('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

it('blocks invalid page ranges and incomplete source identity even without matches', () => {
  const zero = {
    ...a,
    pages: [
      { pageNumber: 1, text: body.replace('fictional beta', 'unlisted') },
    ],
  };
  const registry = buildEvidenceRegistry({ ...input, documents: [zero] });
  expect(
    intakeLedger({
      ...registry,
      documents: registry.documents.map((d) => ({
        ...d,
        sectionLocator: { startPage: 1, endPage: 0 },
      })),
    }).rows[0],
  ).toMatchObject({ blockers: ['section'], sectionStart: null });
  expect(
    ledger([zero], {
      ...input.crosswalk,
      entries: input.crosswalk.entries.map((e) => ({
        ...e,
        identityEvidence: [],
      })),
    }).rows[0]?.blockers,
  ).toContain('crosswalk');
});
