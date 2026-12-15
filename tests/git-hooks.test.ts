import { execFileSync } from 'node:child_process';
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
  formatCheckoutIndexPrefix,
  materializeStagedIndex,
  runPreCommit,
  selectSnapshotPaths,
  shouldRunBoundaryCheck,
} from '../scripts/pre-commit.mjs';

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
      'apps/web/src/App.tsx',
      'packages/domain/src/index.ts',
      'scripts/pre-commit.mjs',
      'scripts/helper.js',
      '.githooks/pre-commit',
    ];
    expect(filterEslintFiles(staged)).toEqual([
      'apps/web/src/App.tsx',
      'packages/domain/src/index.ts',
      'scripts/pre-commit.mjs',
      'scripts/helper.js',
    ]);
  });

  it('runs boundary checks only when apps/, packages/, or scripts/check-boundaries.mjs are staged', () => {
    expect(shouldRunBoundaryCheck(['README.md', 'CONTRIBUTING.md'])).toBe(
      false,
    );
    expect(shouldRunBoundaryCheck(['apps/web/src/App.tsx'])).toBe(true);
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
      stagedFiles: ['apps/web/src/App.tsx', 'README.md'],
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
      stagedFiles: ['apps/web/src/App.tsx'],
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

  it('normalizes git checkout-index prefixes with forward slashes and a single trailing slash', () => {
    expect(
      formatCheckoutIndexPrefix('C:\\Temp\\runner\\intermed-pre-commit-123'),
    ).toBe('C:/Temp/runner/intermed-pre-commit-123/');
    expect(formatCheckoutIndexPrefix('/tmp/intermed-pre-commit-123')).toBe(
      '/tmp/intermed-pre-commit-123/',
    );
    expect(formatCheckoutIndexPrefix('/tmp/intermed-pre-commit-123/')).toBe(
      '/tmp/intermed-pre-commit-123/',
    );
  });

  it('selects only minimal snapshot paths for docs-only vs boundary commits', () => {
    const tracked = [
      '.prettierrc.json',
      '.prettierignore',
      'package.json',
      'docs/note.md',
      'assets/large.png',
      'packages/domain/package.json',
      'packages/domain/src/rule.ts',
      'apps/web/src/App.tsx',
    ];
    expect(selectSnapshotPaths(tracked, ['docs/note.md'])).toEqual([
      'docs/note.md',
      '.prettierrc.json',
      '.prettierignore',
      'package.json',
    ]);
    expect(selectSnapshotPaths(tracked, ['apps/web/src/App.tsx'])).toEqual([
      'apps/web/src/App.tsx',
      '.prettierrc.json',
      '.prettierignore',
      'package.json',
      'packages/domain/package.json',
      'packages/domain/src/rule.ts',
    ]);
  });

  it('wires all four gates to the temporary snapshot and removes it on pass, failure, and throw', () => {
    const observed: Array<{
      label: string;
      args: string[];
      cwd: string;
      env: Record<string, string> | undefined;
    }> = [];
    let snapshotDir = '';

    const passResult = runPreCommit({
      repoRoot: repositoryRoot,
      stagedFiles: ['apps/web/src/Bootstrap.tsx'],
      runCommand: (label, _command, args, cwd, env) => {
        observed.push({ label, args, cwd, env });
        if (label === 'Prettier') {
          snapshotDir = cwd;
          expect(existsSync(snapshotDir)).toBe(true);
        }
        return 0;
      },
    });

    expect(passResult.exitCode).toBe(0);
    expect(snapshotDir).not.toBe(repositoryRoot);
    expect(existsSync(snapshotDir)).toBe(false);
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
      INTERMED_SECRET_SCAN_ROOT: snapshotDir,
    });

    let failedSnapshot = '';
    const failResult = runPreCommit({
      repoRoot: repositoryRoot,
      stagedFiles: ['apps/web/src/Bootstrap.tsx'],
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
        repoRoot: repositoryRoot,
        stagedFiles: ['apps/web/src/Bootstrap.tsx'],
        runCommand: (label, _command, _args, cwd) => {
          if (label === 'Prettier') thrownSnapshot = cwd;
          throw new Error('simulated runner failure');
        },
      }),
    ).toThrow('simulated runner failure');
    expect(existsSync(thrownSnapshot)).toBe(false);
  });
});

interface TempGitRepo {
  dir: string;
  write: (relativePath: string, content: string) => void;
  stage: (...relativePaths: string[]) => void;
  read: (relativePath: string) => string;
  cleanup: () => Promise<void>;
}

async function createTempGitRepo(
  options: { withGitAttributes?: boolean } = {},
): Promise<TempGitRepo> {
  const { withGitAttributes = true } = options;
  const dir = await mkdtemp(resolve(tmpdir(), 'intermed-partial-staging-'));
  const runGit = (...args: string[]) => {
    execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  };
  const write = (relativePath: string, content: string) => {
    const fullPath = resolve(dir, relativePath);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, 'utf8');
  };
  const stage = (...relativePaths: string[]) => {
    runGit('add', '--', ...relativePaths);
  };
  const read = (relativePath: string) =>
    readFileSync(resolve(dir, relativePath), 'utf8');

  runGit('init', '-q');
  runGit('config', 'core.autocrlf', 'false');
  runGit('config', 'core.eol', 'lf');
  const baselineFiles = [
    '.prettierrc.json',
    'packages/domain/package.json',
    'packages/domain/src/rule.ts',
    'docs/note.md',
  ];
  if (withGitAttributes) {
    write('.gitattributes', '* text=auto eol=lf\n');
    baselineFiles.unshift('.gitattributes');
  }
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
  stage(...baselineFiles);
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
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

function buildSyntheticSecret(): string {
  return `${['gh', 'p_'].join('')}abcdefghij1234`;
}

// Each integration test below spawns real Prettier, ESLint, boundary-check,
// and/or nested Vitest child processes against a temporary Git repository.
// On hosted Windows runners under parallel test load, nested Node/Vitest
// startup can exceed the default 5 s budget.
const subprocessIntegrationTimeout = 30_000;

describe('pre-commit staged-index snapshot integration', () => {
  it('preserves LF line endings and materializes only selected paths even when core.autocrlf=true', async () => {
    const repo = await createTempGitRepo({ withGitAttributes: false });
    const snapshotDir = await mkdtemp(
      resolve(tmpdir(), 'intermed-autocrlf-snapshot-'),
    );
    try {
      execFileSync('git', ['config', 'core.autocrlf', 'true'], {
        cwd: repo.dir,
        stdio: 'pipe',
      });
      materializeStagedIndex(repo.dir, snapshotDir, ['docs/note.md']);
      const materialized = readFileSync(
        resolve(snapshotDir, 'docs/note.md'),
        'utf8',
      );
      expect(materialized).toBe('# Notes\n');
      expect(materialized).not.toContain('\r\n');
      expect(existsSync(resolve(snapshotDir, '.prettierrc.json'))).toBe(true);
      expect(
        existsSync(resolve(snapshotDir, 'packages/domain/src/rule.ts')),
      ).toBe(false);
    } finally {
      await rm(snapshotDir, { recursive: true, force: true });
      await repo.cleanup();
    }
  });

  it(
    'blocks staged Prettier violations even when the working tree is clean',
    async () => {
      const repo = await createTempGitRepo();
      try {
        const clean = "export const baseline = 'clean';\n";
        repo.write(
          'packages/domain/src/rule.ts',
          'export const baseline="bad"',
        );
        repo.stage('packages/domain/src/rule.ts');
        repo.write('packages/domain/src/rule.ts', clean);

        const result = runPreCommit({
          repoRoot: repo.dir,
          toolRoot: repositoryRoot,
          onError: () => {},
        });
        expect(result.exitCode).not.toBe(0);
        expect(result.failedCheck).toBe('Prettier');
        expect(repo.read('packages/domain/src/rule.ts')).toBe(clean);
      } finally {
        await repo.cleanup();
      }
    },
    subprocessIntegrationTimeout,
  );

  it(
    'blocks staged ESLint violations even when the working tree is clean',
    async () => {
      const repo = await createTempGitRepo();
      try {
        const clean = "export const baseline = 'clean';\n";
        repo.write(
          'packages/domain/src/rule.ts',
          "const unused = 1;\nexport const baseline = 'bad';\n",
        );
        repo.stage('packages/domain/src/rule.ts');
        repo.write('packages/domain/src/rule.ts', clean);

        const result = runPreCommit({
          repoRoot: repo.dir,
          toolRoot: repositoryRoot,
          onError: () => {},
        });
        expect(result.exitCode).not.toBe(0);
        expect(result.failedCheck).toBe('ESLint');
        expect(repo.read('packages/domain/src/rule.ts')).toBe(clean);
      } finally {
        await repo.cleanup();
      }
    },
    subprocessIntegrationTimeout,
  );

  it(
    'blocks staged architecture boundary violations even when the working tree is clean',
    async () => {
      const repo = await createTempGitRepo();
      try {
        const clean = "export const baseline = 'clean';\n";
        repo.write(
          'packages/domain/src/rule.ts',
          "export const leaked = localStorage.getItem('k');\n",
        );
        repo.stage('packages/domain/src/rule.ts');
        repo.write('packages/domain/src/rule.ts', clean);

        const result = runPreCommit({
          repoRoot: repo.dir,
          toolRoot: repositoryRoot,
          onError: () => {},
        });
        expect(result.exitCode).not.toBe(0);
        expect(result.failedCheck).toBe('Architecture boundaries');
        expect(repo.read('packages/domain/src/rule.ts')).toBe(clean);
      } finally {
        await repo.cleanup();
      }
    },
    subprocessIntegrationTimeout,
  );

  it(
    'blocks staged secret shapes even when the working tree is clean',
    async () => {
      const repo = await createTempGitRepo();
      try {
        const clean = '# Clean notes\n';
        repo.write('docs/note.md', `# Notes\n\n${buildSyntheticSecret()}\n`);
        repo.stage('docs/note.md');
        repo.write('docs/note.md', clean);

        const result = runPreCommit({
          repoRoot: repo.dir,
          toolRoot: repositoryRoot,
          onError: () => {},
        });
        expect(result.exitCode).not.toBe(0);
        expect(result.failedCheck).toBe('Secret hygiene');
        expect(repo.read('docs/note.md')).toBe(clean);
      } finally {
        await repo.cleanup();
      }
    },
    subprocessIntegrationTimeout,
  );

  it(
    'passes clean staged changes even when unstaged working-tree edits violate all four gates',
    async () => {
      const repo = await createTempGitRepo();
      try {
        const cleanStaged = "export const baseline = 'updated';\n";
        const dirtyWorkingTree = `const unused=1\nexport const dirty=localStorage.getItem("${buildSyntheticSecret()}")`;
        const dirtyNote = `unstaged secret ${buildSyntheticSecret()}\n`;

        repo.write('packages/domain/src/rule.ts', cleanStaged);
        repo.stage('packages/domain/src/rule.ts');
        repo.write('packages/domain/src/rule.ts', dirtyWorkingTree);
        repo.write('docs/note.md', dirtyNote);

        const result = runPreCommit({
          repoRoot: repo.dir,
          toolRoot: repositoryRoot,
          onError: () => {},
        });
        expect(result).toEqual({ exitCode: 0 });
        expect(repo.read('packages/domain/src/rule.ts')).toBe(dirtyWorkingTree);
        expect(repo.read('docs/note.md')).toBe(dirtyNote);
      } finally {
        await repo.cleanup();
      }
    },
    subprocessIntegrationTimeout,
  );
});
