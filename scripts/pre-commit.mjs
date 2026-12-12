#!/usr/bin/env node
/**
 * Zero-dependency pre-commit guardrail runner invoked by `.githooks/pre-commit`
 * and `npm run hooks:pre-commit`.
 *
 * Runs strict, check-only local gates on staged files without requiring
 * `INTERMED_NODE22_RUNTIME` or Playwright browser binaries:
 *   1. Prettier (`--check --ignore-unknown`) on staged files
 *   2. ESLint (`--max-warnings 0 --no-warn-ignored`) on staged JS/TS/MJS/TSX files
 *   3. Architecture boundaries (`scripts/check-boundaries.mjs`) when app/package
 *      or boundary-script files are staged
 *   4. Secret hygiene (`tests/secret-hygiene.test.ts`) on every non-empty commit
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = fileURLToPath(new URL('..', import.meta.url));
const ESLINT_FILE_PATTERN = /\.(?:[cm]?js|[cm]?ts|[jt]sx)$/i;
const CLI_BATCH_SIZE = 100;

/**
 * Collect repository-relative staged file paths (Added, Copied, Modified, Renamed).
 *
 * @param {string} [repoRoot]
 * @returns {string[]}
 */
export function collectStagedFiles(repoRoot = defaultRepoRoot) {
  const output = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  return output.split('\0').filter(Boolean);
}

/**
 * Filter staged files to JS, TS, MJS, and TSX files linted by ESLint.
 *
 * @param {readonly string[]} stagedFiles
 * @returns {string[]}
 */
export function filterEslintFiles(stagedFiles) {
  return stagedFiles.filter((file) => ESLINT_FILE_PATTERN.test(file));
}

/**
 * Return true when staged files touch app/package boundaries or the boundary script.
 *
 * @param {readonly string[]} stagedFiles
 * @returns {boolean}
 */
export function shouldRunBoundaryCheck(stagedFiles) {
  return stagedFiles.some((file) => {
    const normalized = file.replaceAll('\\', '/');
    return (
      normalized.startsWith('apps/') ||
      normalized.startsWith('packages/') ||
      normalized === 'scripts/check-boundaries.mjs'
    );
  });
}

/**
 * Resolve a locally installed npm package's CLI JavaScript entrypoint.
 *
 * @param {string} repoRoot
 * @param {string} packageName
 * @param {string} [binName]
 * @returns {string}
 */
export function resolvePackageBin(
  repoRoot,
  packageName,
  binName = packageName,
) {
  const packageDir = resolve(repoRoot, 'node_modules', packageName);
  const manifestPath = resolve(packageDir, 'package.json');
  if (!existsSync(manifestPath)) {
    throw new Error(
      `Missing local dependency "${packageName}". Run "npm ci --no-fund" or "npm install" first.`,
    );
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const binEntry =
    typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.[binName];
  if (typeof binEntry !== 'string' || !binEntry) {
    throw new Error(
      `Could not resolve "${binName}" binary from ${manifestPath}.`,
    );
  }
  return resolve(packageDir, binEntry);
}

/**
 * Split a list into bounded batches to avoid OS command-line length limits.
 *
 * @template T
 * @param {readonly T[]} items
 * @param {number} batchSize
 * @returns {T[][]}
 */
function chunk(items, batchSize) {
  const batches = [];
  for (let index = 0; index < items.length; index += batchSize) {
    batches.push(items.slice(index, index + batchSize));
  }
  return batches;
}

/**
 * Default process runner using `spawnSync` without invoking a shell.
 *
 * @param {string} _label
 * @param {string} command
 * @param {string[]} args
 * @param {string} cwd
 * @returns {number}
 */
function defaultRunCommand(_label, command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) {
    console.error(
      `pre-commit: failed to execute ${command}: ${result.error.message}`,
    );
    return 1;
  }
  return result.status ?? 1;
}

/**
 * Execute all pre-commit checks in fail-fast order.
 *
 * @param {{
 *   repoRoot?: string;
 *   stagedFiles?: readonly string[];
 *   nodeExecutable?: string;
 *   runCommand?: (label: string, command: string, args: string[], cwd: string) => number;
 *   onError?: (message: string) => void;
 *   onLog?: (message: string) => void;
 * }} [options]
 * @returns {{ exitCode: number; failedCheck?: string }}
 */
export function runPreCommit(options = {}) {
  const repoRoot = options.repoRoot ?? defaultRepoRoot;
  const stagedFiles = options.stagedFiles ?? collectStagedFiles(repoRoot);
  const nodeExecutable = options.nodeExecutable ?? process.execPath;
  const runCommand = options.runCommand ?? defaultRunCommand;
  const onError = options.onError ?? ((message) => console.error(message));
  const onLog = options.onLog ?? ((message) => console.log(message));

  if (stagedFiles.length === 0) {
    onLog('pre-commit: no staged files to check.');
    return { exitCode: 0 };
  }

  let prettierBin;
  let eslintBin;
  let vitestBin;
  try {
    prettierBin = resolvePackageBin(repoRoot, 'prettier');
    eslintBin = resolvePackageBin(repoRoot, 'eslint');
    vitestBin = resolvePackageBin(repoRoot, 'vitest');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    onError(`pre-commit: ${message}`);
    return { exitCode: 1, failedCheck: 'dependencies' };
  }

  for (const batch of chunk(stagedFiles, CLI_BATCH_SIZE)) {
    const status = runCommand(
      'Prettier',
      nodeExecutable,
      [prettierBin, '--check', '--ignore-unknown', '--', ...batch],
      repoRoot,
    );
    if (status !== 0) {
      onError(
        'pre-commit: Prettier check failed. Run `npm run format` (or `npx prettier --write <files>`) and re-stage your changes.',
      );
      return { exitCode: status, failedCheck: 'Prettier' };
    }
  }

  const eslintFiles = filterEslintFiles(stagedFiles);
  for (const batch of chunk(eslintFiles, CLI_BATCH_SIZE)) {
    const status = runCommand(
      'ESLint',
      nodeExecutable,
      [eslintBin, '--max-warnings', '0', '--no-warn-ignored', '--', ...batch],
      repoRoot,
    );
    if (status !== 0) {
      onError(
        'pre-commit: ESLint check failed. Run `npm run lint` to inspect and fix issues, then re-stage your changes.',
      );
      return { exitCode: status, failedCheck: 'ESLint' };
    }
  }

  if (shouldRunBoundaryCheck(stagedFiles)) {
    const status = runCommand(
      'Architecture boundaries',
      nodeExecutable,
      [resolve(repoRoot, 'scripts/check-boundaries.mjs')],
      repoRoot,
    );
    if (status !== 0) {
      onError(
        'pre-commit: Architecture boundary check failed. Run `npm run check:boundaries` to inspect violations.',
      );
      return { exitCode: status, failedCheck: 'Architecture boundaries' };
    }
  }

  const secretStatus = runCommand(
    'Secret hygiene',
    nodeExecutable,
    [vitestBin, 'run', 'tests/secret-hygiene.test.ts'],
    repoRoot,
  );
  if (secretStatus !== 0) {
    onError(
      'pre-commit: Secret hygiene check failed. Run `npx vitest run tests/secret-hygiene.test.ts` and remove any credential-shaped values before committing.',
    );
    return { exitCode: secretStatus, failedCheck: 'Secret hygiene' };
  }

  return { exitCode: 0 };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const { exitCode } = runPreCommit();
  process.exitCode = exitCode;
}
