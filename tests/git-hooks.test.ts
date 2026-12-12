import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  installGitHooks,
  isCiEnvironment,
} from '../scripts/install-git-hooks.mjs';
import {
  filterEslintFiles,
  runPreCommit,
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
});
