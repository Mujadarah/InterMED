import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createDeterministicTarGz,
  packageReleaseArtifacts,
  sanitizeReleaseLabel,
  sha256File,
} from '../scripts/package-release-artifacts.mjs';

const repositoryRoot = resolve(import.meta.dirname, '..');

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('release packaging script', () => {
  it('validates release labels and rejects traversal or shell-unsafe input', () => {
    expect(sanitizeReleaseLabel('v1.2.3')).toBe('v1.2.3');
    expect(sanitizeReleaseLabel('main-0123456789ab')).toBe('main-0123456789ab');
    expect(sanitizeReleaseLabel('v1.0.0-rc.1')).toBe('v1.0.0-rc.1');

    for (const invalid of [
      '',
      '   ',
      '.',
      '..',
      '../escape',
      'v1/2',
      'v1\\2',
      'v1 2',
      'v1;rm -rf /',
      'a..b',
    ]) {
      expect(() => sanitizeReleaseLabel(invalid)).toThrow();
    }
  });

  it('produces byte-for-byte deterministic tar.gz archives across mtimes and long paths', () => {
    withTempDir('intermed-det-tar-', (root) => {
      const srcA = join(root, 'src-a');
      const srcB = join(root, 'src-b');
      const deepSubdir = join(
        'nested',
        'segment-alpha-0123456789',
        'segment-beta-0123456789',
        'segment-gamma-0123456789',
        'segment-delta-0123456789',
      );

      for (const src of [srcA, srcB]) {
        mkdirSync(join(src, deepSubdir), { recursive: true });
        writeFileSync(join(src, 'index.html'), '<!doctype html><p>ok</p>\n');
        writeFileSync(
          join(src, deepSubdir, 'very-long-release-asset-name-for-pax.txt'),
          'deterministic-payload\n',
        );
      }

      // Give the two source trees deliberately different file timestamps.
      utimesSync(
        join(srcA, 'index.html'),
        new Date('2020-01-01T00:00:00Z'),
        new Date('2020-01-01T00:00:00Z'),
      );
      utimesSync(
        join(srcB, 'index.html'),
        new Date('2026-10-06T12:34:56Z'),
        new Date('2026-10-06T12:34:56Z'),
      );

      const archiveA = join(root, 'a.tar.gz');
      const archiveB = join(root, 'b.tar.gz');
      createDeterministicTarGz(srcA, archiveA);
      createDeterministicTarGz(srcB, archiveB);

      const bytesA = readFileSync(archiveA);
      const bytesB = readFileSync(archiveB);
      expect(bytesA.equals(bytesB)).toBe(true);

      // Extract with system tar and verify file contents round-trip intact.
      const extracted = join(root, 'extracted');
      mkdirSync(extracted, { recursive: true });
      execFileSync('tar', ['-xzf', archiveA, '-C', extracted]);
      expect(readFileSync(join(extracted, 'index.html'), 'utf8')).toBe(
        '<!doctype html><p>ok</p>\n',
      );
      expect(
        readFileSync(
          join(
            extracted,
            deepSubdir,
            'very-long-release-asset-name-for-pax.txt',
          ),
          'utf8',
        ),
      ).toBe('deterministic-payload\n');
    });
  });

  it('rejects symbolic links and missing or empty source directories', () => {
    withTempDir('intermed-tar-reject-', (root) => {
      const missingDir = join(root, 'missing');
      expect(() =>
        createDeterministicTarGz(missingDir, join(root, 'missing.tar.gz')),
      ).toThrow(/does not exist/);

      const emptyDir = join(root, 'empty');
      mkdirSync(emptyDir, { recursive: true });
      expect(() =>
        createDeterministicTarGz(emptyDir, join(root, 'empty.tar.gz')),
      ).toThrow(/contains no files/);

      const linkDir = join(root, 'with-link');
      mkdirSync(linkDir, { recursive: true });
      writeFileSync(join(linkDir, 'real.txt'), 'ok\n');
      try {
        symlinkSync(join(linkDir, 'real.txt'), join(linkDir, 'link.txt'));
      } catch {
        // Windows without symlink privilege: skip only the symlink assertion.
        return;
      }
      expect(() =>
        createDeterministicTarGz(linkDir, join(root, 'link.tar.gz')),
      ).toThrow(/symbolic link/);
    });
  });

  it('packages web dist and real import-anmdmr artifact reproducibly with SHA256SUMS.txt', () => {
    withTempDir('intermed-release-pkg-', (root) => {
      const fakeWebDist = join(root, 'web-dist');
      mkdirSync(join(fakeWebDist, 'assets'), { recursive: true });
      writeFileSync(
        join(fakeWebDist, 'index.html'),
        '<!doctype html><title>InterMED</title>\n',
      );
      writeFileSync(join(fakeWebDist, 'assets', 'app.js'), 'export {};\n');

      const out1 = join(root, 'out-1');
      const out2 = join(root, 'out-2');
      const first = packageReleaseArtifacts({
        webDistDir: fakeWebDist,
        outputDir: out1,
        label: 'v0.0.0-test',
      });
      const second = packageReleaseArtifacts({
        webDistDir: fakeWebDist,
        outputDir: out2,
        label: 'v0.0.0-test',
      });

      expect(first.webArchive).toBe('intermed-web-v0.0.0-test.tar.gz');
      expect(first.importerArchive).toBe(
        'intermed-import-anmdmr-v0.0.0-test.tar.gz',
      );
      expect(
        readFileSync(first.webArchivePath).equals(
          readFileSync(second.webArchivePath),
        ),
      ).toBe(true);
      expect(
        readFileSync(first.importerArchivePath).equals(
          readFileSync(second.importerArchivePath),
        ),
      ).toBe(true);
      expect(readFileSync(first.checksumsPath, 'utf8')).toBe(
        readFileSync(second.checksumsPath, 'utf8'),
      );

      // Verify SHA256SUMS.txt format and digests.
      const checksumLines = readFileSync(first.checksumsPath, 'utf8')
        .trimEnd()
        .split('\n');
      expect(checksumLines).toHaveLength(2);
      for (const line of checksumLines) {
        const match = /^([0-9a-f]{64}) {2}([A-Za-z0-9._-]+\.tar\.gz)$/.exec(
          line,
        );
        expect(match).not.toBeNull();
        const expectedDigest = match?.[1] ?? '';
        const filename = match?.[2] ?? '';
        expect(expectedDigest).toMatch(/^[0-9a-f]{64}$/);
        expect(filename).not.toBe('');
        const actualDigest = createHash('sha256')
          .update(readFileSync(join(out1, filename)))
          .digest('hex');
        expect(actualDigest).toBe(expectedDigest);
        expect(sha256File(join(out1, filename))).toBe(expectedDigest);
      }

      // Extract the real importer archive and verify required entrypoint/files.
      const extractedImporter = join(root, 'extracted-importer');
      mkdirSync(extractedImporter, { recursive: true });
      execFileSync('tar', [
        '-xzf',
        first.importerArchivePath,
        '-C',
        extractedImporter,
      ]);
      expect(
        readFileSync(join(extractedImporter, 'src', 'main.js'), 'utf8').length,
      ).toBeGreaterThan(0);
      expect(
        JSON.parse(
          readFileSync(join(extractedImporter, 'package.json'), 'utf8'),
        ),
      ).toHaveProperty('main', './src/main.js');
      expect(
        JSON.parse(
          readFileSync(join(extractedImporter, 'package-lock.json'), 'utf8'),
        ),
      ).toHaveProperty('lockfileVersion', 3);
    });
  }, 30_000);

  it('rejects credential-shaped strings in staged import-anmdmr files without writing archives', () => {
    withTempDir('intermed-release-secret-reject-', (root) => {
      const fakeWebDist = join(root, 'web-dist');
      mkdirSync(fakeWebDist, { recursive: true });
      writeFileSync(
        join(fakeWebDist, 'index.html'),
        '<!doctype html><title>InterMED</title>\n',
      );

      const outputDir = join(root, 'out');
      const syntheticKey = ['standard', '_', 'f'.repeat(32)].join('');

      let caughtError: Error | undefined;
      try {
        packageReleaseArtifacts({
          webDistDir: fakeWebDist,
          outputDir,
          label: 'v0.0.0-secret-test',
          buildImporterArtifact: ({ outputParent } = {}) => {
            const staged = join(outputParent ?? root, 'import-anmdmr');
            mkdirSync(join(staged, 'src'), { recursive: true });
            writeFileSync(
              join(staged, 'src', 'main.js'),
              `export const key = '${syntheticKey}';\n`,
            );
            return staged;
          },
        });
      } catch (error) {
        caughtError = error as Error;
      }

      expect(caughtError).toBeInstanceOf(Error);
      expect(caughtError?.message).toContain('src/main.js');
      expect(caughtError?.message).toContain('Appwrite standard_ API key');
      expect(caughtError?.message).not.toContain(syntheticKey);
      expect(
        existsSync(
          join(outputDir, 'intermed-import-anmdmr-v0.0.0-secret-test.tar.gz'),
        ),
      ).toBe(false);
      expect(
        existsSync(join(outputDir, 'intermed-web-v0.0.0-secret-test.tar.gz')),
      ).toBe(false);
      expect(existsSync(join(outputDir, 'SHA256SUMS.txt'))).toBe(false);
    });
  });

  it('still rejects credential-shaped strings inside staged importer package-lock.json', () => {
    withTempDir('intermed-release-lock-secret-', (root) => {
      const fakeWebDist = join(root, 'web-dist');
      mkdirSync(fakeWebDist, { recursive: true });
      writeFileSync(
        join(fakeWebDist, 'index.html'),
        '<!doctype html><title>InterMED</title>\n',
      );

      const outputDir = join(root, 'out');
      const syntheticKey = ['standard', '_', 'a'.repeat(32)].join('');

      expect(() =>
        packageReleaseArtifacts({
          webDistDir: fakeWebDist,
          outputDir,
          label: 'v0.0.0-lock-secret',
          buildImporterArtifact: ({ outputParent } = {}) => {
            const staged = join(outputParent ?? root, 'import-anmdmr');
            mkdirSync(join(staged, 'src'), { recursive: true });
            writeFileSync(join(staged, 'src', 'main.js'), 'export {};\n');
            writeFileSync(
              join(staged, 'package-lock.json'),
              JSON.stringify(
                {
                  name: 'import-anmdmr',
                  lockfileVersion: 3,
                  notes: syntheticKey,
                },
                null,
                2,
              ),
            );
            return staged;
          },
        }),
      ).toThrow(/package-lock\.json: Appwrite standard_ API key/);
    });
  });
});

describe('release-artifacts workflow contract', () => {
  const workflowPath = join(
    repositoryRoot,
    '.github',
    'workflows',
    'release-artifacts.yml',
  );
  const workflowText = readFileSync(workflowPath, 'utf8');

  it('keeps workflow-level permissions read-only and isolates write scopes to attest-and-publish', () => {
    const jobsIndex = workflowText.indexOf('\njobs:\n');
    expect(jobsIndex).toBeGreaterThan(0);
    const header = workflowText.slice(0, jobsIndex);
    expect(header).toMatch(/^permissions:\n\s+contents:\s+read\s*$/m);
    expect(header).not.toMatch(/write/);

    const buildJobStart = workflowText.indexOf('\n  build-and-package:\n');
    const browserJobStart = workflowText.indexOf('\n  browser-tests:\n');
    const attestJobStart = workflowText.indexOf('\n  attest-and-publish:\n');
    expect(buildJobStart).toBeGreaterThan(jobsIndex);
    expect(browserJobStart).toBeGreaterThan(buildJobStart);
    expect(attestJobStart).toBeGreaterThan(browserJobStart);

    const buildJob = workflowText.slice(buildJobStart, browserJobStart);
    const browserJob = workflowText.slice(browserJobStart, attestJobStart);
    const attestJob = workflowText.slice(attestJobStart);

    expect(buildJob).not.toMatch(/permissions:/);
    expect(buildJob).not.toMatch(/:\s*write\b/);
    expect(browserJob).not.toMatch(/permissions:/);
    expect(browserJob).not.toMatch(/:\s*write\b/);
    expect(attestJob).toMatch(/contents:\s+write/);
    expect(attestJob).toMatch(/id-token:\s+write/);
    expect(attestJob).toMatch(/attestations:\s+write/);
  });

  it('pins every GitHub Action to a 40-character commit SHA and disables checkout credential persistence', () => {
    const usesMatches = [...workflowText.matchAll(/\buses:\s+([^\s#]+)/g)];
    expect(usesMatches.length).toBeGreaterThanOrEqual(9);
    for (const [, actionRef] of usesMatches) {
      expect(actionRef, `action ${actionRef} must be SHA-pinned`).toMatch(
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/,
      );
    }
    const checkoutMatches = [
      ...workflowText.matchAll(/actions\/checkout@[0-9a-f]{40}/g),
    ];
    const persistFalseMatches = [
      ...workflowText.matchAll(/persist-credentials:\s+false/g),
    ];
    expect(checkoutMatches.length).toBeGreaterThanOrEqual(2);
    expect(persistFalseMatches.length).toBe(checkoutMatches.length);
    expect(workflowText).toMatch(
      /actions\/attest-build-provenance@[0-9a-f]{40}/,
    );
  });

  it('runs check:fast and Ubuntu browser-tests before attest-and-publish and holds zero Appwrite secrets', () => {
    const buildJobStart = workflowText.indexOf('\n  build-and-package:\n');
    const browserJobStart = workflowText.indexOf('\n  browser-tests:\n');
    const attestJobStart = workflowText.indexOf('\n  attest-and-publish:\n');
    const buildJob = workflowText.slice(buildJobStart, browserJobStart);
    const browserJob = workflowText.slice(browserJobStart, attestJobStart);
    const attestJob = workflowText.slice(attestJobStart);

    expect(buildJob).toContain('node-version: 22.23.2');
    expect(buildJob).toContain('node-version-file: .node-version');
    expect(buildJob).toContain('11.19.0');
    expect(buildJob).toContain('npm ci --no-fund');
    const checkFastIdx = buildJob.indexOf('npm run check:fast');
    const packageReleaseIdx = buildJob.indexOf('npm run package:release');
    expect(checkFastIdx).toBeGreaterThan(-1);
    expect(packageReleaseIdx).toBeGreaterThan(checkFastIdx);
    expect(buildJob).toContain('SHA256SUMS.txt');

    expect(browserJob).toContain('runs-on: ubuntu-24.04');
    expect(browserJob).toContain('node-version-file: .node-version');
    expect(browserJob).toContain('11.19.0');
    expect(browserJob).toContain('npm ci --no-fund');
    const webChecks = readFileSync(
      join(repositoryRoot, '.github', 'workflows', 'web-checks.yml'),
      'utf8',
    );
    const ubuntuJob = webChecks.slice(
      webChecks.indexOf('\n  browser-tests-ubuntu:\n'),
      webChecks.indexOf('\n  verify:\n'),
    );
    const imagePin =
      /^\s+image: mcr\.microsoft\.com\/playwright:v([\d.]+)-noble@sha256:[0-9a-f]{64}$/m;
    const image = imagePin.exec(browserJob);
    expect(image).not.toBeNull();
    expect(image?.[0].trim()).toBe(imagePin.exec(ubuntuJob)?.[0].trim());
    expect(browserJob).toContain(`if [ "$version" != "${image?.[1]}" ]; then`);
    expect(browserJob).not.toMatch(/npx playwright install|actions\/cache@/);
    const versionCheckIdx = browserJob.indexOf(
      'Verify Playwright image version',
    );
    expect(versionCheckIdx).toBeGreaterThan(
      browserJob.indexOf('npm ci --no-fund'),
    );
    const browserBuildIdx = browserJob.indexOf('npm run build');
    const browserTestIdx = browserJob.indexOf('npm run test:browser');
    expect(browserBuildIdx).toBeGreaterThan(versionCheckIdx);
    expect(browserTestIdx).toBeGreaterThan(browserBuildIdx);

    expect(attestJob).toMatch(
      /needs:\s*\[\s*build-and-package\s*,\s*browser-tests\s*\]/,
    );

    // Guard against Appwrite secrets or live Appwrite calls in CI.
    expect(workflowText).not.toMatch(/APPWRITE_/i);
    expect(workflowText).not.toMatch(/INTERMED_SERVER_KEY/i);
    expect(workflowText).not.toMatch(/appwrite-cli/i);
    expect(workflowText).not.toMatch(/fra\.cloud\.appwrite\.io/i);
  });

  it('avoids direct interpolation of untrusted github expressions inside shell run blocks', () => {
    // Ensure github.ref_name / github.event.* are passed via env:, not ${{ ... }} in run: blocks.
    const lines = workflowText.split('\n');
    const runBlocks: string[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      const singleLineRun = /^(\s+)run:\s+(.+)$/.exec(line);
      if (!singleLineRun) continue;
      const indent = singleLineRun[1]!.length;
      const value = singleLineRun[2]!.trim();
      if (value === '|' || value === '>-' || value === '>') {
        const blockLines: string[] = [];
        for (let j = i + 1; j < lines.length; j += 1) {
          const next = lines[j] ?? '';
          if (next.trim() === '') {
            blockLines.push(next);
            continue;
          }
          const nextIndent = next.length - next.trimStart().length;
          if (nextIndent <= indent) break;
          blockLines.push(next);
        }
        runBlocks.push(blockLines.join('\n'));
      } else {
        runBlocks.push(value);
      }
    }
    expect(runBlocks.length).toBeGreaterThan(0);
    for (const block of runBlocks) {
      expect(block).not.toMatch(/\$\{\{\s*github\./);
    }
  });

  it('exposes package:release in package.json without weakening check:fast', () => {
    const pkg = JSON.parse(
      readFileSync(join(repositoryRoot, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(pkg.scripts['package:release']).toBe(
      'node scripts/package-release-artifacts.mjs',
    );
    expect(pkg.scripts['check:fast']).toBe(
      'npm run format:check && npm run lint && npm run typecheck && npm run test && npm run check:boundaries && npm run audit:lockfiles -- --audit-level=low && npm run build && npm run scan:dist',
    );
  });
});
