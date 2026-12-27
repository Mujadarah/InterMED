import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  installGitHooks,
  isCiEnvironment,
} from '../scripts/install-git-hooks.mjs';
import {
  filterEslintFiles,
  materializeStagedIndex,
  runPreCommit,
  selectSnapshotPaths,
  shouldRunBoundaryCheck,
} from '../scripts/pre-commit.mjs';
import { scanTrackedFiles } from './secret-hygiene.test.ts';

const repositoryRoot = resolve(import.meta.dirname, '..');

describe('native .githooks entry script', () => {
  it('exists with LF line endings and delegates to scripts/pre-commit.mjs', () => {
    const hookPath = resolve(repositoryRoot, '.githooks/pre-commit');
    const content = readFileSync(hookPath, 'utf8');
    expect(content).not.toContain('\r\n');
    expect(content).toMatch(/^#!\/bin\/sh\n/);
    expect(content).toContain('node scripts/pre-commit.mjs');
  });
});

describe('install-git-hooks', () => {
  it('keeps hook installation out of automatic npm lifecycle scripts', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(repositoryRoot, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(manifest.scripts['hooks:install']).toBe(
      'node scripts/install-git-hooks.mjs',
    );
    for (const script of ['preinstall', 'install', 'postinstall', 'prepare']) {
      expect(manifest.scripts[script] ?? '').not.toMatch(
        /hooks:install|install-git-hooks/,
      );
    }
  });

  it('detects CI environments accurately', () => {
    expect(isCiEnvironment({})).toBe(false);
    expect(isCiEnvironment({ CI: '' })).toBe(false);
    expect(isCiEnvironment({ CI: 'false' })).toBe(false);
    expect(isCiEnvironment({ CI: '0' })).toBe(false);
    expect(isCiEnvironment({ CI: 'true' })).toBe(true);
    expect(isCiEnvironment({ CI: '1' })).toBe(true);
  });

  it('skips cleanly when CI=true without running git config', () => {
    let called = false;
    const result = installGitHooks({
      repoRoot: repositoryRoot,
      env: { CI: 'true' },
      runGit: () => {
        called = true;
      },
    });
    expect(result).toEqual({ installed: false, reason: 'ci' });
    expect(called).toBe(false);
  });

  it('skips cleanly when .git is absent without running git config', async () => {
    const tempDir = await mkdtemp(resolve(tmpdir(), 'intermed-no-git-'));
    try {
      let called = false;
      const result = installGitHooks({
        repoRoot: tempDir,
        env: {},
        runGit: () => {
          called = true;
        },
      });
      expect(result).toEqual({ installed: false, reason: 'no-git' });
      expect(called).toBe(false);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('sets core.hooksPath to .githooks in a git repository', async () => {
    const tempDir = await mkdtemp(resolve(tmpdir(), 'intermed-git-hooks-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: tempDir });
      const result = installGitHooks({ repoRoot: tempDir, env: {} });
      expect(result).toEqual({ installed: true, hooksPath: '.githooks' });
      const configured = execFileSync(
        'git',
        ['config', '--local', '--get', 'core.hooksPath'],
        { cwd: tempDir, encoding: 'utf8' },
      ).trim();
      expect(configured).toBe('.githooks');
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe('pre-commit helpers', () => {
  it('filters JS, TS, MJS, and TSX staged files for ESLint', () => {
    const staged = [
      'README.md',
      'package.json',
      'apps/ios/scripts/example.ts',
      'packages/domain/src/index.ts',
      'scripts/pre-commit.mjs',
      'scripts/helper.js',
      '.githooks/pre-commit',
    ];
    expect(filterEslintFiles(staged)).toEqual([
      'apps/ios/scripts/example.ts',
      'packages/domain/src/index.ts',
      'scripts/pre-commit.mjs',
      'scripts/helper.js',
    ]);
  });

  it('runs boundary checks only when apps/, packages/, or scripts/check-boundaries.mjs are staged', () => {
    expect(shouldRunBoundaryCheck(['README.md', 'CONTRIBUTING.md'])).toBe(
      false,
    );
    expect(shouldRunBoundaryCheck(['apps/ios/scripts/example.ts'])).toBe(true);
    expect(shouldRunBoundaryCheck(['packages/domain/src/index.ts'])).toBe(true);
    expect(shouldRunBoundaryCheck(['scripts/check-boundaries.mjs'])).toBe(true);
  });

  it('exits 0 immediately when there are no staged files', () => {
    const calls: string[] = [];
    const result = runPreCommit({
      repoRoot: repositoryRoot,
      stagedFiles: [],
      runCommand: (label) => {
        calls.push(label);
        return 0;
      },
    });
    expect(result.exitCode).toBe(0);
    expect(calls).toEqual([]);
  });

  it('runs prettier, eslint, boundaries, and secret hygiene in order for app changes', () => {
    const calls: Array<{ label: string; args: string[] }> = [];
    const result = runPreCommit({
      repoRoot: repositoryRoot,
      stagedFiles: ['apps/ios/scripts/example.ts', 'README.md'],
      runCommand: (label, _command, args) => {
        calls.push({ label, args });
        return 0;
      },
    });
    expect(result.exitCode).toBe(0);
    expect(calls.map((c) => c.label)).toEqual([
      'Prettier',
      'ESLint',
      'Architecture boundaries',
      'Secret hygiene',
    ]);
    expect(calls[0]?.args).toContain('--check');
    expect(calls[0]?.args).toContain('--ignore-unknown');
    expect(calls[0]?.args).not.toContain('--write');
    expect(calls[1]?.args).toContain('--max-warnings');
    expect(calls[1]?.args).toContain('--no-warn-ignored');
    expect(calls[1]?.args).not.toContain('--fix');
  });

  it('skips eslint and boundaries for markdown-only commits while still running prettier and secret hygiene', () => {
    const calls: string[] = [];
    const result = runPreCommit({
      repoRoot: repositoryRoot,
      stagedFiles: ['CONTRIBUTING.md', 'docs/DEVELOPMENT.md'],
      runCommand: (label) => {
        calls.push(label);
        return 0;
      },
    });
    expect(result.exitCode).toBe(0);
    expect(calls).toEqual(['Prettier', 'Secret hygiene']);
  });

  it('fails fast with a non-zero exit code and remediation message when any check fails', () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const result = runPreCommit({
      repoRoot: repositoryRoot,
      stagedFiles: ['apps/ios/scripts/example.ts'],
      runCommand: (label) => {
        calls.push(label);
        return label === 'ESLint' ? 1 : 0;
      },
      onError: (msg) => errors.push(msg),
    });
    expect(result.exitCode).toBe(1);
    expect(calls).toEqual(['Prettier', 'ESLint']);
    expect(errors.join('\n')).toMatch(/npm run lint/);
  });

  it('fails closed when the normal hook has no staged ESLint configuration', () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const result = runPreCommit({
      repoRoot: repositoryRoot,
      stagedFiles: ['apps/ios/scripts/example.ts'],
      materializeIndex: () => {},
      runCommand: (label) => {
        calls.push(label);
        return 0;
      },
      onError: (message) => errors.push(message),
    });

    expect(result).toEqual({ exitCode: 1, failedCheck: 'ESLint' });
    expect(calls).toEqual(['Prettier']);
    expect(errors).toEqual([
      'pre-commit: staged eslint.config.mjs is required to lint this snapshot.',
    ]);
  });

  it('selects only minimal snapshot paths for docs-only vs boundary commits', () => {
    const tracked = [
      '.prettierrc.json',
      '.prettierignore',
      'package.json',
      'eslint.config.mjs',
      'docs/note.md',
      'assets/large.png',
      'packages/domain/package.json',
      'packages/domain/src/rule.ts',
      'apps/ios/scripts/example.ts',
    ];
    expect(selectSnapshotPaths(tracked, ['docs/note.md'])).toEqual([
      'docs/note.md',
      '.prettierrc.json',
      '.prettierignore',
      'package.json',
      'eslint.config.mjs',
    ]);
    expect(
      selectSnapshotPaths(tracked, ['apps/ios/scripts/example.ts']),
    ).toEqual([
      'apps/ios/scripts/example.ts',
      '.prettierrc.json',
      '.prettierignore',
      'package.json',
      'eslint.config.mjs',
      'packages/domain/package.json',
      'packages/domain/src/rule.ts',
    ]);
  });

  it('wires all four gates to the temporary snapshot and removes it on pass, failure, and throw', async () => {
    const repo = await createTempGitRepo();
    try {
      const observed: Array<{
        label: string;
        args: string[];
        cwd: string;
        env: Record<string, string> | undefined;
      }> = [];
      let snapshotDir = '';

      const passResult = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        stagedFiles: ['packages/domain/src/rule.ts'],
        materializeIndex: materializeStagedIndex,
        runCommand: (label, _command, args, cwd, env) => {
          observed.push({ label, args, cwd, env });
          if (label === 'Prettier') {
            snapshotDir = cwd;
            expect(existsSync(resolve(snapshotDir, '.prettierrc.json'))).toBe(
              true,
            );
            expect(
              existsSync(resolve(snapshotDir, 'packages/domain/src/rule.ts')),
            ).toBe(true);
            expect(
              existsSync(resolve(snapshotDir, 'packages/domain/package.json')),
            ).toBe(true);
            expect(existsSync(resolve(snapshotDir, 'node_modules'))).toBe(true);
          }
          return 0;
        },
      });

      expect(passResult.exitCode).toBe(0);
      expect(snapshotDir).not.toBe(repo.dir);
      expect(existsSync(snapshotDir)).toBe(false);
      expect(
        existsSync(resolve(repositoryRoot, 'node_modules/eslint/package.json')),
      ).toBe(true);
      expect(observed[0]?.cwd).toBe(snapshotDir);
      expect(observed[1]?.cwd).toBe(snapshotDir);
      expect(observed[1]?.args).toContain('--config');
      expect(observed[1]?.args).toContain(
        resolve(repositoryRoot, 'eslint.config.mjs'),
      );
      expect(observed[2]?.args).toEqual([
        resolve(repositoryRoot, 'scripts/check-boundaries.mjs'),
        '--root',
        snapshotDir,
      ]);
      expect(observed[3]?.env).toEqual({
        INTERMED_SECRET_SCAN_INDEX: '1',
        INTERMED_SECRET_REPO_ROOT: repo.dir,
      });

      let failedSnapshot = '';
      const failResult = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        stagedFiles: ['packages/domain/src/rule.ts'],
        runCommand: (label, _command, _args, cwd) => {
          if (label === 'Prettier') failedSnapshot = cwd;
          return 1;
        },
        onError: () => {},
      });
      expect(failResult).toEqual({ exitCode: 1, failedCheck: 'Prettier' });
      expect(existsSync(failedSnapshot)).toBe(false);

      let thrownSnapshot = '';
      expect(() =>
        runPreCommit({
          repoRoot: repo.dir,
          toolRoot: repositoryRoot,
          stagedFiles: ['packages/domain/src/rule.ts'],
          runCommand: (label, _command, _args, cwd) => {
            if (label === 'Prettier') thrownSnapshot = cwd;
            throw new Error('simulated runner failure');
          },
        }),
      ).toThrow('simulated runner failure');
      expect(existsSync(thrownSnapshot)).toBe(false);
    } finally {
      await repo.cleanup();
    }
  });

  it('fails closed with failedCheck snapshot and removes temp dir when materialization fails', async () => {
    const repo = await createTempGitRepo();
    try {
      const stagedContent = '# Staged change\n';
      const dirtyContent = '# Unstaged working tree edit\n';
      repo.write('docs/note.md', stagedContent);
      repo.stage('docs/note.md');
      repo.write('docs/note.md', dirtyContent);

      const statusBefore = repo.status();
      const indexBefore = repo.indexSnapshot();
      const cachedDiffBefore = repo.cachedDiff();
      let attemptedSnapshotDir = '';
      const calls: string[] = [];
      const errors: string[] = [];

      const result = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        stagedFiles: ['docs/note.md'],
        materializeIndex: (_repoRoot, snapshotDir) => {
          attemptedSnapshotDir = snapshotDir;
          expect(existsSync(snapshotDir)).toBe(true);
          throw new Error('simulated index read failure');
        },
        runCommand: (label) => {
          calls.push(label);
          return 0;
        },
        onError: (message) => errors.push(message),
      });

      expect(result).toEqual({ exitCode: 1, failedCheck: 'snapshot' });
      expect(calls).toEqual([]);
      expect(errors.join('\n')).toContain('simulated index read failure');
      expect(existsSync(attemptedSnapshotDir)).toBe(false);
      expect(repo.read('docs/note.md')).toBe(dirtyContent);
      expect(repo.status()).toBe(statusBefore);
      expect(repo.indexSnapshot()).toBe(indexBefore);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await repo.cleanup();
    }
  }, 20_000);
});

interface TempGitRepo {
  dir: string;
  write: (relativePath: string, content: string | Buffer) => void;
  stage: (...relativePaths: string[]) => void;
  read: (relativePath: string) => string;
  status: () => string;
  indexSnapshot: () => string;
  cachedDiff: () => string;
  cleanup: () => Promise<void>;
}

async function createTempGitRepo(): Promise<TempGitRepo> {
  const dir = await mkdtemp(resolve(tmpdir(), 'intermed-partial-staging-'));
  const runGit = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
  const write = (relativePath: string, content: string | Buffer) => {
    const fullPath = resolve(dir, relativePath);
    mkdirSync(dirname(fullPath), { recursive: true });
    if (typeof content === 'string') {
      writeFileSync(fullPath, content, 'utf8');
    } else {
      writeFileSync(fullPath, content);
    }
  };
  const stage = (...relativePaths: string[]) => {
    runGit('add', '--', ...relativePaths);
  };
  const read = (relativePath: string) =>
    readFileSync(resolve(dir, relativePath), 'utf8');
  const status = () => runGit('status', '--porcelain');
  const indexSnapshot = () => runGit('ls-files', '--stage');
  const cachedDiff = () => runGit('diff', '--cached');

  runGit('init', '-q');
  runGit('config', 'core.autocrlf', 'false');
  runGit('config', 'core.eol', 'lf');
  write('.gitattributes', '* text=auto eol=lf\n');
  write(
    '.prettierrc.json',
    '{\n  "singleQuote": true,\n  "trailingComma": "all"\n}\n',
  );
  write(
    'packages/domain/package.json',
    '{\n  "name": "@intermed/domain",\n  "version": "0.0.0"\n}\n',
  );
  write('packages/domain/src/rule.ts', "export const baseline = 'ok';\n");
  write('docs/note.md', '# Notes\n');
  stage(
    '.gitattributes',
    '.prettierrc.json',
    'packages/domain/package.json',
    'packages/domain/src/rule.ts',
    'docs/note.md',
  );
  runGit(
    '-c',
    'user.email=test@example.com',
    '-c',
    'user.name=Test User',
    'commit',
    '-q',
    '-m',
    'chore: baseline',
  );

  return {
    dir,
    write,
    stage,
    read,
    status,
    indexSnapshot,
    cachedDiff,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

function buildSyntheticSecret(): string {
  return `${['gh', 'p_'].join('')}abcdefghij1234`;
}

function createIntegrationRunner(
  repoDir: string,
  secretCalls: Array<{
    args: string[];
    env: Record<string, string> | undefined;
  }>,
) {
  return (
    label: string,
    command: string,
    args: string[],
    cwd: string,
    env?: Record<string, string>,
  ): number => {
    if (label === 'Secret hygiene') {
      secretCalls.push({ args, env });
      if (env?.INTERMED_SECRET_SCAN_INDEX !== '1') return 1;
      const findings = scanTrackedFiles(
        env.INTERMED_SECRET_REPO_ROOT ?? repoDir,
        true,
      );
      return findings.length === 0 ? 0 : 1;
    }
    return spawnSync(command, args, { cwd, stdio: 'pipe' }).status ?? 1;
  };
}

describe('pre-commit staged-index snapshot integration', () => {
  it('preserves exact staged text and binary bytes under core.autocrlf=true and .gitattributes', async () => {
    const repo = await createTempGitRepo();
    const snapshotDir = await mkdtemp(
      resolve(tmpdir(), 'intermed-byte-fidelity-'),
    );
    try {
      const textBytes = Buffer.from('line1\nline2\n', 'utf8');
      const binaryBytes = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x0a, 0x0d, 0x0a,
        0x80, 0xff,
      ]);
      repo.write('.gitattributes', '* text eol=crlf\n*.bin binary\n');
      repo.write('docs/sample.txt', textBytes);
      repo.write('assets/sample.bin', binaryBytes);
      repo.stage('.gitattributes', 'docs/sample.txt', 'assets/sample.bin');
      execFileSync('git', ['config', 'core.autocrlf', 'true'], {
        cwd: repo.dir,
        stdio: 'pipe',
      });

      const statusBefore = repo.status();
      const indexBefore = repo.indexSnapshot();
      const cachedDiffBefore = repo.cachedDiff();
      materializeStagedIndex(repo.dir, snapshotDir, [
        'docs/sample.txt',
        'assets/sample.bin',
      ]);

      expect(readFileSync(resolve(snapshotDir, 'docs/sample.txt'))).toEqual(
        textBytes,
      );
      expect(readFileSync(resolve(snapshotDir, 'assets/sample.bin'))).toEqual(
        binaryBytes,
      );
      expect(existsSync(resolve(snapshotDir, '.prettierrc.json'))).toBe(true);
      expect(
        existsSync(resolve(snapshotDir, 'packages/domain/src/rule.ts')),
      ).toBe(false);
      expect(repo.status()).toBe(statusBefore);
      expect(repo.indexSnapshot()).toBe(indexBefore);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await rm(snapshotDir, { recursive: true, force: true });
      await repo.cleanup();
    }
  });

  it('fails closed when unmerged conflict entries exist in the Git index', async () => {
    const repo = await createTempGitRepo();
    const snapshotDir = await mkdtemp(
      resolve(tmpdir(), 'intermed-conflict-snapshot-'),
    );
    try {
      const blobSha = execFileSync('git', ['rev-parse', ':docs/note.md'], {
        cwd: repo.dir,
        encoding: 'utf8',
      }).trim();
      execFileSync('git', ['update-index', '--index-info'], {
        cwd: repo.dir,
        input: `100644 ${blobSha} 1\tdocs/conflict.md\n`,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      expect(() =>
        materializeStagedIndex(repo.dir, snapshotDir, ['docs/note.md']),
      ).toThrow(/Unmerged conflict entry/);
    } finally {
      await rm(snapshotDir, { recursive: true, force: true });
      await repo.cleanup();
    }
  });

  it('blocks staged Prettier violations even when the working tree is clean', async () => {
    const repo = await createTempGitRepo();
    try {
      const clean = "export const baseline = 'clean';\n";
      repo.write('packages/domain/src/rule.ts', 'export const baseline="bad"');
      repo.stage('packages/domain/src/rule.ts');
      repo.write('packages/domain/src/rule.ts', clean);

      const statusBefore = repo.status();
      const indexBefore = repo.indexSnapshot();
      const cachedDiffBefore = repo.cachedDiff();
      const result = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        onError: () => {},
      });
      expect(result.exitCode).not.toBe(0);
      expect(result.failedCheck).toBe('Prettier');
      expect(repo.read('packages/domain/src/rule.ts')).toBe(clean);
      expect(repo.status()).toBe(statusBefore);
      expect(repo.indexSnapshot()).toBe(indexBefore);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await repo.cleanup();
    }
  });

  it('blocks staged ESLint violations even when the working tree is clean', async () => {
    const repo = await createTempGitRepo();
    try {
      const clean = "export const baseline = 'clean';\n";
      repo.write(
        'packages/domain/src/rule.ts',
        "const unused = 1;\nexport const baseline = 'bad';\n",
      );
      repo.stage('packages/domain/src/rule.ts');
      repo.write('packages/domain/src/rule.ts', clean);

      const statusBefore = repo.status();
      const indexBefore = repo.indexSnapshot();
      const cachedDiffBefore = repo.cachedDiff();
      const result = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        onError: () => {},
      });
      expect(result.exitCode).not.toBe(0);
      expect(result.failedCheck).toBe('ESLint');
      expect(repo.read('packages/domain/src/rule.ts')).toBe(clean);
      expect(repo.status()).toBe(statusBefore);
      expect(repo.indexSnapshot()).toBe(indexBefore);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await repo.cleanup();
    }
  });

  it('blocks staged architecture boundary violations even when the working tree is clean', async () => {
    const repo = await createTempGitRepo();
    try {
      const cleanManifest =
        '{\n  "name": "@intermed/domain",\n  "version": "0.0.0"\n}\n';
      repo.write(
        'packages/domain/package.json',
        '{\n  "name": "@intermed/domain",\n  "version": "0.0.0",\n  "dependencies": {\n    "lodash": "1.0.0"\n  }\n}\n',
      );
      repo.stage('packages/domain/package.json');
      repo.write('packages/domain/package.json', cleanManifest);

      const statusBefore = repo.status();
      const indexBefore = repo.indexSnapshot();
      const cachedDiffBefore = repo.cachedDiff();
      const result = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        onError: () => {},
      });
      expect(result.exitCode).not.toBe(0);
      expect(result.failedCheck).toBe('Architecture boundaries');
      expect(repo.read('packages/domain/package.json')).toBe(cleanManifest);
      expect(repo.status()).toBe(statusBefore);
      expect(repo.indexSnapshot()).toBe(indexBefore);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await repo.cleanup();
    }
  });

  it('blocks staged domain source boundary violations in the snapshot even when the working tree is clean', async () => {
    const repo = await createTempGitRepo();
    const snapshotDir = await mkdtemp(
      resolve(tmpdir(), 'intermed-boundary-snapshot-'),
    );
    try {
      const clean = "export const baseline = 'clean';\n";
      repo.write(
        'packages/domain/src/rule.ts',
        "export const leaked = localStorage.getItem('k');\n",
      );
      repo.stage('packages/domain/src/rule.ts');
      repo.write('packages/domain/src/rule.ts', clean);

      const cachedDiffBefore = repo.cachedDiff();
      materializeStagedIndex(repo.dir, snapshotDir, [
        'packages/domain/src/rule.ts',
      ]);
      const check = spawnSync(
        process.execPath,
        [
          resolve(repositoryRoot, 'scripts/check-boundaries.mjs'),
          '--root',
          snapshotDir,
        ],
        { cwd: repositoryRoot, encoding: 'utf8' },
      );
      expect(check.status).toBe(1);
      expect(check.stderr).toContain('localStorage');
      expect(repo.read('packages/domain/src/rule.ts')).toBe(clean);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await rm(snapshotDir, { recursive: true, force: true });
      await repo.cleanup();
    }
  });

  it('blocks staged secret shapes even when the working tree is clean', async () => {
    const repo = await createTempGitRepo();
    try {
      const clean = '# Clean notes\n';
      repo.write('docs/note.md', `# Notes\n\n${buildSyntheticSecret()}\n`);
      repo.stage('docs/note.md');
      repo.write('docs/note.md', clean);

      const statusBefore = repo.status();
      const indexBefore = repo.indexSnapshot();
      const cachedDiffBefore = repo.cachedDiff();
      const secretCalls: Array<{
        args: string[];
        env: Record<string, string> | undefined;
      }> = [];
      const result = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        runCommand: createIntegrationRunner(repo.dir, secretCalls),
        onError: () => {},
      });
      expect(result.exitCode).not.toBe(0);
      expect(result.failedCheck).toBe('Secret hygiene');
      expect(secretCalls).toHaveLength(1);
      expect(secretCalls[0]?.args.slice(1)).toEqual([
        'run',
        'tests/secret-hygiene.test.ts',
      ]);
      expect(secretCalls[0]?.env).toEqual({
        INTERMED_SECRET_SCAN_INDEX: '1',
        INTERMED_SECRET_REPO_ROOT: repo.dir,
      });
      expect(repo.read('docs/note.md')).toBe(clean);
      expect(repo.status()).toBe(statusBefore);
      expect(repo.indexSnapshot()).toBe(indexBefore);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await repo.cleanup();
    }
  });

  it('catches a secret in an unstaged previously committed tracked file from the Git index', async () => {
    const repo = await createTempGitRepo();
    try {
      const cleanLegacy = '# Clean working tree copy\n';
      repo.write('docs/legacy.md', `# Legacy\n\n${buildSyntheticSecret()}\n`);
      repo.stage('docs/legacy.md');
      execFileSync(
        'git',
        [
          '-c',
          'user.email=test@example.com',
          '-c',
          'user.name=Test User',
          'commit',
          '-q',
          '-m',
          'chore: legacy file',
        ],
        { cwd: repo.dir, stdio: 'pipe' },
      );

      // Clean legacy.md on disk (unstaged) and stage an unrelated clean note.
      repo.write('docs/legacy.md', cleanLegacy);
      repo.write('docs/note.md', '# Updated clean note\n');
      repo.stage('docs/note.md');

      const statusBefore = repo.status();
      const indexBefore = repo.indexSnapshot();
      const cachedDiffBefore = repo.cachedDiff();
      const secretCalls: Array<{
        args: string[];
        env: Record<string, string> | undefined;
      }> = [];
      const result = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        runCommand: createIntegrationRunner(repo.dir, secretCalls),
        onError: () => {},
      });
      expect(result.exitCode).not.toBe(0);
      expect(result.failedCheck).toBe('Secret hygiene');
      expect(secretCalls).toHaveLength(1);
      expect(repo.read('docs/legacy.md')).toBe(cleanLegacy);
      expect(repo.status()).toBe(statusBefore);
      expect(repo.indexSnapshot()).toBe(indexBefore);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await repo.cleanup();
    }
  });

  it('enforces a stricter staged eslint.config.mjs even when the working tree allows the rule and cleans up its node_modules link', async () => {
    const repo = await createTempGitRepo();
    try {
      const strictConfig = [
        "import { defineConfig } from 'eslint/config';",
        "import js from '@eslint/js';",
        '',
        'export default defineConfig(js.configs.recommended, {',
        '  languageOptions: {',
        "    globals: { console: 'readonly' },",
        '  },',
        '  rules: {',
        "    'no-console': 'error',",
        '  },',
        '});',
        '',
      ].join('\n');
      const permissiveConfig = strictConfig.replace(
        "'no-console': 'error'",
        "'no-console': 'off'",
      );
      const sampleScript =
        'export function logValue(value) {\n  console.log(value);\n}\n';

      repo.write('eslint.config.mjs', strictConfig);
      repo.write('scripts/sample.mjs', sampleScript);
      repo.stage('eslint.config.mjs', 'scripts/sample.mjs');
      repo.write('eslint.config.mjs', permissiveConfig);

      const statusBefore = repo.status();
      const indexBefore = repo.indexSnapshot();
      const cachedDiffBefore = repo.cachedDiff();
      let observedSnapshotDir = '';
      let observedEslintConfig = '';
      const secretCalls: Array<{
        args: string[];
        env: Record<string, string> | undefined;
      }> = [];
      const baseRunner = createIntegrationRunner(repo.dir, secretCalls);
      const result = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        runCommand: (label, command, args, cwd, env) => {
          if (label === 'ESLint') {
            observedSnapshotDir = cwd;
            const cfgIndex = args.indexOf('--config');
            observedEslintConfig =
              cfgIndex >= 0 ? (args[cfgIndex + 1] ?? '') : '';
          }
          return baseRunner(label, command, args, cwd, env);
        },
        onError: () => {},
      });

      expect(result.exitCode).not.toBe(0);
      expect(result.failedCheck).toBe('ESLint');
      expect(observedEslintConfig).toBe(
        resolve(observedSnapshotDir, 'eslint.config.mjs'),
      );
      expect(existsSync(observedSnapshotDir)).toBe(false);
      expect(
        existsSync(resolve(repositoryRoot, 'node_modules/eslint/package.json')),
      ).toBe(true);
      expect(repo.read('eslint.config.mjs')).toBe(permissiveConfig);
      expect(repo.status()).toBe(statusBefore);
      expect(repo.indexSnapshot()).toBe(indexBefore);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await repo.cleanup();
    }
  });

  it('uses a permissive staged eslint.config.mjs even when the working tree config is stricter and cleans up its node_modules link', async () => {
    const repo = await createTempGitRepo();
    try {
      const permissiveConfig = [
        "import { defineConfig } from 'eslint/config';",
        "import js from '@eslint/js';",
        '',
        'export default defineConfig(js.configs.recommended, {',
        '  languageOptions: {',
        "    globals: { console: 'readonly' },",
        '  },',
        '  rules: {',
        "    'no-console': 'off',",
        '  },',
        '});',
        '',
      ].join('\n');
      const strictConfig = permissiveConfig.replace(
        "'no-console': 'off'",
        "'no-console': 'error'",
      );
      const sampleScript =
        'export function logValue(value) {\n  console.log(value);\n}\n';

      repo.write('eslint.config.mjs', permissiveConfig);
      repo.write('scripts/sample.mjs', sampleScript);
      repo.stage('eslint.config.mjs', 'scripts/sample.mjs');
      repo.write('eslint.config.mjs', strictConfig);

      const statusBefore = repo.status();
      const indexBefore = repo.indexSnapshot();
      const cachedDiffBefore = repo.cachedDiff();
      let observedSnapshotDir = '';
      let observedEslintConfig = '';
      const secretCalls: Array<{
        args: string[];
        env: Record<string, string> | undefined;
      }> = [];
      const baseRunner = createIntegrationRunner(repo.dir, secretCalls);
      const result = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        runCommand: (label, command, args, cwd, env) => {
          if (label === 'ESLint') {
            observedSnapshotDir = cwd;
            const cfgIndex = args.indexOf('--config');
            observedEslintConfig =
              cfgIndex >= 0 ? (args[cfgIndex + 1] ?? '') : '';
          }
          return baseRunner(label, command, args, cwd, env);
        },
        onError: () => {},
      });

      expect(result).toEqual({ exitCode: 0 });
      expect(observedEslintConfig).toBe(
        resolve(observedSnapshotDir, 'eslint.config.mjs'),
      );
      expect(existsSync(observedSnapshotDir)).toBe(false);
      expect(
        existsSync(resolve(repositoryRoot, 'node_modules/eslint/package.json')),
      ).toBe(true);
      expect(repo.read('eslint.config.mjs')).toBe(strictConfig);
      expect(repo.status()).toBe(statusBefore);
      expect(repo.indexSnapshot()).toBe(indexBefore);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await repo.cleanup();
    }
  });

  it('passes clean staged changes across all four gates even when unstaged edits violate Prettier, ESLint, boundaries, and secret hygiene', async () => {
    const repo = await createTempGitRepo();
    try {
      const cleanManifest =
        '{\n  "name": "@intermed/domain",\n  "version": "0.0.1"\n}\n';
      const cleanRule = "export const baseline = 'updated';\n";
      const dirtyManifest =
        '{\n  "name": "@intermed/domain",\n  "dependencies": { "lodash": "1.0.0" }\n}\n';
      const dirtyRule = `const unused=1\nexport const dirty=localStorage.getItem("${buildSyntheticSecret()}")`;
      const dirtyNote = `unstaged secret ${buildSyntheticSecret()}\n`;

      repo.write('packages/domain/package.json', cleanManifest);
      repo.write('packages/domain/src/rule.ts', cleanRule);
      repo.stage('packages/domain/package.json', 'packages/domain/src/rule.ts');
      repo.write('packages/domain/package.json', dirtyManifest);
      repo.write('packages/domain/src/rule.ts', dirtyRule);
      repo.write('docs/note.md', dirtyNote);

      const statusBefore = repo.status();
      const indexBefore = repo.indexSnapshot();
      const cachedDiffBefore = repo.cachedDiff();
      const secretCalls: Array<{
        args: string[];
        env: Record<string, string> | undefined;
      }> = [];
      const result = runPreCommit({
        repoRoot: repo.dir,
        toolRoot: repositoryRoot,
        runCommand: createIntegrationRunner(repo.dir, secretCalls),
        onError: () => {},
      });
      expect(result).toEqual({ exitCode: 0 });
      expect(secretCalls).toHaveLength(1);
      expect(secretCalls[0]?.args.slice(1)).toEqual([
        'run',
        'tests/secret-hygiene.test.ts',
      ]);
      expect(secretCalls[0]?.env).toEqual({
        INTERMED_SECRET_SCAN_INDEX: '1',
        INTERMED_SECRET_REPO_ROOT: repo.dir,
      });
      expect(repo.read('packages/domain/package.json')).toBe(dirtyManifest);
      expect(repo.read('packages/domain/src/rule.ts')).toBe(dirtyRule);
      expect(repo.read('docs/note.md')).toBe(dirtyNote);
      expect(repo.status()).toBe(statusBefore);
      expect(repo.indexSnapshot()).toBe(indexBefore);
      expect(repo.cachedDiff()).toBe(cachedDiffBefore);
    } finally {
      await repo.cleanup();
    }
  });
});
