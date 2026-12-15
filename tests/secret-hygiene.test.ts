import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * M12 secret-hygiene guard.
 *
 * Scans every tracked file (git ls-files) for common secret shapes and fails
 * with file and line number only. Matched values are never printed: the
 * failure message carries only `path:line (label)` entries.
 *
 * Each pattern splits its prefix with a one-character class so this file
 * itself carries no matchable secret shape. The allow-list below names synthetic-fixture files
 * explicitly; each entry documents why the file may carry key-shaped text.
 * Prefer shrinking the allow-list over growing it.
 */
const allowListedPaths: readonly string[] = [
  // Synthetic credential-shape fixtures for the dedicated detector tests;
  // values are assembled at runtime and carry no real key material.
  'tests/appwrite-config-secrets.test.ts',
  'tests/scan-dist-secrets.test.ts',
  'tests/support/secret-scan.ts',
];

interface SecretRule {
  readonly label: string;
  readonly pattern: RegExp;
}

// Literal patterns with a one-character class inside each prefix (AK[I]A,
// gh[p]_ ...) so this file never contains a contiguous secret shape that
// this guard or DeepSource would match. No rule uses the g or y flag.
const SECRET_RULES: readonly SecretRule[] = [
  {
    label: 'AWS access key',
    pattern: /(?:AK[I]A|AS[I]A)[0-9A-Z]{16}/,
  },
  {
    // Covers PKCS#8 and the typed RSA, EC, DSA, OpenSSH and encrypted headers.
    label: 'PEM private key block',
    pattern: /-----BEGI[N] (?:[A-Z]+ )*PRIVATE KEY-----/,
  },
  {
    label: 'Appwrite key prefix carrying a value',
    pattern: /standar[d]_[A-Za-z0-9._-]{16,}/,
  },
  {
    label: 'GitHub token prefix carrying a value',
    pattern: /(?:gh[p]_|githu[b]_pat_)[A-Za-z0-9]{10,}/,
  },
  {
    // An optional closing quote covers JSON and YAML keys ("api_key": ...).
    label: 'generic key assignment carrying a quoted value',
    pattern: /ap[i][_-]?key['"]?\s*[:=]\s*['"][A-Za-z0-9]{24,}/i,
  },
];

function secretRules(): readonly SecretRule[] {
  return SECRET_RULES;
}

const INDEX_BLOB_BATCH_SIZE = 200;

function isBinary(source: Buffer): boolean {
  return source.includes(0);
}

function scanBuffer(
  path: string,
  source: Buffer,
  rules: readonly SecretRule[],
  findings: Array<{ path: string; line: number; label: string }>,
): void {
  if (isBinary(source)) return;
  const lines = source.toString('utf8').split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) continue;
    for (const rule of rules) {
      // No rule carries the global or sticky flag, so test() is stateless.
      if (rule.pattern.test(line)) {
        // File and line only: never echo the matched value.
        findings.push({ path, line: index + 1, label: rule.label });
        break;
      }
    }
  }
}

export function resolveSecretScanConfig(
  env: NodeJS.ProcessEnv = process.env,
  defaultRoot: string = resolve(import.meta.dirname, '..'),
): {
  repositoryRoot: string;
  scanIndex: boolean;
} {
  const repoRootEnv = env.INTERMED_SECRET_REPO_ROOT?.trim();
  const scanIndexEnv = env.INTERMED_SECRET_SCAN_INDEX?.trim().toLowerCase();
  return {
    repositoryRoot: repoRootEnv ? resolve(repoRootEnv) : defaultRoot,
    scanIndex: scanIndexEnv === '1' || scanIndexEnv === 'true',
  };
}

function collectTrackedIndexEntries(
  repositoryRoot: string,
  allowListed: ReadonlySet<string>,
): Array<{ path: string; oid: string }> {
  const output = execFileSync('git', ['ls-files', '--stage', '-z'], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const entries: Array<{ path: string; oid: string }> = [];
  for (const record of output.split('\0')) {
    if (!record) continue;
    const tabIndex = record.indexOf('\t');
    if (tabIndex === -1) {
      throw new Error(`Unexpected git ls-files --stage record: ${record}`);
    }
    const meta = record.slice(0, tabIndex).split(' ');
    const filePath = record.slice(tabIndex + 1);
    const mode = meta[0];
    const oid = meta[1];
    const stage = meta[2];
    if (meta.length !== 3 || !mode || !oid || !stage || !filePath) {
      throw new Error(`Invalid git ls-files --stage entry: ${record}`);
    }
    if (mode === '160000') continue;
    if (stage !== '0') {
      throw new Error(
        `Unmerged conflict entry in Git index: ${filePath} (stage ${stage})`,
      );
    }
    if (!allowListed.has(filePath)) {
      entries.push({ path: filePath, oid });
    }
  }
  return entries;
}

function scanIndexBlobBatch(
  repositoryRoot: string,
  batch: readonly { path: string; oid: string }[],
  rules: readonly SecretRule[],
  findings: Array<{ path: string; line: number; label: string }>,
): void {
  const input = `${batch.map((entry) => entry.oid).join('\n')}\n`;
  const output = execFileSync('git', ['cat-file', '--batch'], {
    cwd: repositoryRoot,
    input,
    maxBuffer: 128 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let offset = 0;
  for (const entry of batch) {
    const headerEnd = output.indexOf(0x0a, offset);
    if (headerEnd === -1) {
      throw new Error(
        `Unexpected end of git cat-file output for ${entry.path}`,
      );
    }
    const header = output.subarray(offset, headerEnd).toString('utf8');
    const parts = header.split(' ');
    const sizeText = parts[2];
    if (parts.length !== 3 || parts[1] !== 'blob' || !sizeText) {
      throw new Error(`Expected blob object for ${entry.path}, got: ${header}`);
    }
    const size = Number.parseInt(sizeText, 10);
    if (!Number.isInteger(size) || size < 0) {
      throw new Error(`Invalid blob size for ${entry.path}: ${sizeText}`);
    }
    const contentStart = headerEnd + 1;
    const contentEnd = contentStart + size;
    if (contentEnd >= output.length || output[contentEnd] !== 0x0a) {
      throw new Error(`Truncated blob content for ${entry.path}`);
    }
    scanBuffer(
      entry.path,
      output.subarray(contentStart, contentEnd),
      rules,
      findings,
    );
    offset = contentEnd + 1;
  }
}

export function scanTrackedIndexBlobs(
  repositoryRoot: string,
): Array<{ path: string; line: number; label: string }> {
  const rules = secretRules();
  const allowListed = new Set(allowListedPaths);
  const entries = collectTrackedIndexEntries(repositoryRoot, allowListed);
  const findings: Array<{ path: string; line: number; label: string }> = [];
  for (let index = 0; index < entries.length; index += INDEX_BLOB_BATCH_SIZE) {
    const batch = entries.slice(index, index + INDEX_BLOB_BATCH_SIZE);
    scanIndexBlobBatch(repositoryRoot, batch, rules, findings);
  }
  return findings;
}

export function scanTrackedFiles(
  repositoryRoot: string,
  scanIndex = false,
): Array<{ path: string; line: number; label: string }> {
  if (scanIndex) {
    return scanTrackedIndexBlobs(repositoryRoot);
  }
  const rules = secretRules();
  const allowListed = new Set(allowListedPaths);
  const paths = execFileSync('git', ['ls-files', '-z'], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean)
    .filter((path) => !allowListed.has(path));
  const findings: Array<{ path: string; line: number; label: string }> = [];
  for (const path of paths) {
    const source = readFileSync(resolve(repositoryRoot, path));
    scanBuffer(path, source, rules, findings);
  }
  return findings;
}

describe('secret hygiene', () => {
  it('detects secret shapes in fixture text without echoing values', () => {
    const rules = secretRules();
    const assembledAws = `${['AK', 'IA'].join('')}ABCDEFGHIJKLMNOP`;
    const assembledClassic = `${['gh', 'p_'].join('')}abcdefghij1234`;
    const assembledFineGrained = `${['github', '_pat_'].join('')}abcdefghij1234`;
    const assembledAppwrite = `${['standard', '_'].join('')}${'f'.repeat(32)}`;
    const pemLine = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
    const typedPemLines = ['RSA', 'EC', 'OPENSSH', 'ENCRYPTED'].map((kind) =>
      ['-----BEGIN ', kind, ' PRIVATE KEY-----'].join(''),
    );
    const jsonKeyLine = `"${['ap', 'i'].join('')}_key": "${'a1B2'.repeat(8)}"`;
    const genericLine = `const ${['ap', 'i'].join('')}_${'key'} = "${'a1B2'.repeat(8)}";`;
    const matched = [
      assembledAws,
      assembledClassic,
      assembledFineGrained,
      assembledAppwrite,
      pemLine,
      ...typedPemLines,
      genericLine,
      jsonKeyLine,
    ];
    for (const line of matched) {
      expect(
        rules.some((rule) => rule.pattern.test(line)),
        'a synthetic secret shape must be detected',
      ).toBe(true);
    }
    expect(
      rules.some((rule) =>
        rule.pattern.test(
          'intermed-dev synthetic placeholder without key material',
        ),
      ),
    ).toBe(false);
  });

  it('finds no secret shapes in tracked files outside the fixture allow-list', () => {
    const { repositoryRoot, scanIndex } = resolveSecretScanConfig();
    const findings = scanTrackedFiles(repositoryRoot, scanIndex);
    // File and line only: values must never reach the failure message.
    expect(
      findings.map(({ path, line, label }) => `${path}:${line} (${label})`),
    ).toEqual([]);
  });

  it('scans every tracked Git index blob (staged and unstaged) via INTERMED_SECRET_SCAN_INDEX without reading dirty working-tree files', async () => {
    const repoDir = await mkdtemp(resolve(tmpdir(), 'intermed-secret-repo-'));
    const runGit = (...args: string[]) =>
      execFileSync('git', args, { cwd: repoDir, stdio: 'pipe' });
    const writeRepoFile = (relPath: string, content: string) => {
      const fullPath = resolve(repoDir, relPath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, 'utf8');
    };
    try {
      runGit('init', '-q');
      const syntheticToken = `${['gh', 'p_'].join('')}abcdefghij1234`;
      writeRepoFile('docs/committed.md', `committed: ${syntheticToken}\n`);
      runGit('add', '--', 'docs/committed.md');
      runGit(
        '-c',
        'user.email=test@example.com',
        '-c',
        'user.name=Test User',
        'commit',
        '-q',
        '-m',
        'chore: initial',
      );

      // Edit committed.md to be clean on disk (unstaged) and stage a clean new file.
      writeRepoFile('docs/committed.md', '# Clean working tree copy\n');
      writeRepoFile('docs/staged.md', '# Clean staged file\n');
      runGit('add', '--', 'docs/staged.md');

      const config = resolveSecretScanConfig({
        INTERMED_SECRET_REPO_ROOT: repoDir,
        INTERMED_SECRET_SCAN_INDEX: '1',
      });
      expect(config).toEqual({
        repositoryRoot: resolve(repoDir),
        scanIndex: true,
      });

      // Must still catch the secret in the unstaged previously committed index blob.
      expect(scanTrackedFiles(config.repositoryRoot, config.scanIndex)).toEqual(
        [
          {
            path: 'docs/committed.md',
            line: 1,
            label: 'GitHub token prefix carrying a value',
          },
        ],
      );

      // Clean committed.md in the index, stage a secret in staged.md, then dirty committed.md on disk and clean staged.md on disk.
      writeRepoFile('docs/committed.md', '# Clean index copy\n');
      writeRepoFile('docs/staged.md', `staged: ${syntheticToken}\n`);
      runGit('add', '--', 'docs/committed.md', 'docs/staged.md');
      writeRepoFile('docs/committed.md', `dirty disk: ${syntheticToken}\n`);
      writeRepoFile('docs/staged.md', '# Clean disk copy\n');

      expect(scanTrackedFiles(config.repositoryRoot, config.scanIndex)).toEqual(
        [
          {
            path: 'docs/staged.md',
            line: 1,
            label: 'GitHub token prefix carrying a value',
          },
        ],
      );

      // Clean both index blobs while leaving dirty secrets on disk in both files.
      writeRepoFile('docs/staged.md', '# Clean index copy\n');
      runGit('add', '--', 'docs/staged.md');
      writeRepoFile('docs/staged.md', `dirty staged disk: ${syntheticToken}\n`);
      expect(scanTrackedFiles(config.repositoryRoot, config.scanIndex)).toEqual(
        [],
      );

      // Unmerged conflict entries in the Git index must fail closed.
      const blobSha = execFileSync('git', ['rev-parse', ':docs/staged.md'], {
        cwd: repoDir,
        encoding: 'utf8',
      }).trim();
      execFileSync('git', ['update-index', '--index-info'], {
        cwd: repoDir,
        input: `100644 ${blobSha} 1\tdocs/conflict.md\n`,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      expect(() =>
        scanTrackedFiles(config.repositoryRoot, config.scanIndex),
      ).toThrow(/Unmerged conflict entry/);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('keeps the fixture allow-list itself tracked and minimal', () => {
    const root = resolve(import.meta.dirname, '..');
    const tracked = new Set(
      execFileSync('git', ['ls-files', '-z'], {
        cwd: root,
        encoding: 'utf8',
      })
        .split('\0')
        .filter(Boolean),
    );
    for (const path of allowListedPaths) {
      expect(tracked.has(path), `${path} must stay tracked`).toBe(true);
    }
    expect(allowListedPaths.length).toBeLessThanOrEqual(8);
  });
});
