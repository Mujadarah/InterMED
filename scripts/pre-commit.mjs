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
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = fileURLToPath(new URL('..', import.meta.url));
const ESLINT_FILE_PATTERN = /\.(?:[cm]?js|[cm]?ts|[jt]sx)$/i;
const BOUNDARY_SOURCE_PATTERN =
  /^(?:apps|packages)\/.*\.(?:[cm]?[jt]s|[jt]sx)$/i;
const PRETTIER_CONFIG_FILES = [
  '.prettierrc.json',
  '.prettierignore',
  '.prettierrc',
  '.prettierrc.js',
  '.prettierrc.cjs',
  '.prettierrc.mjs',
  'package.json',
  '.editorconfig',
];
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
 * Normalize a snapshot directory path for `git checkout-index --prefix=...`
 * using forward slashes and a single trailing slash for Windows compatibility.
 *
 * @param {string} directory
 * @returns {string}
 */
export function formatCheckoutIndexPrefix(directory) {
  const normalized = directory.replaceAll('\\', '/');
  return normalized.endsWith('/') ? normalized : `${normalized}/`;
}

/**
 * List repository-relative tracked file paths from the Git index.
 *
 * @param {string} repoRoot
 * @returns {string[]}
 */
function collectTrackedFiles(repoRoot) {
  const output = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return output.split('\0').filter(Boolean);
}

/**
 * Select the minimal set of tracked index paths required to validate
 * `stagedFiles` across Prettier, ESLint, boundary checks, and secret hygiene.
 *
 * @param {readonly string[]} trackedFiles
 * @param {readonly string[]} stagedFiles
 * @returns {string[]}
 */
export function selectSnapshotPaths(trackedFiles, stagedFiles) {
  const trackedSet = new Set(trackedFiles);
  const selected = new Set();

  for (const file of stagedFiles) {
    const normalized = file.replaceAll('\\', '/');
    if (trackedSet.has(normalized)) {
      selected.add(normalized);
    }
  }

  for (const configFile of PRETTIER_CONFIG_FILES) {
    if (trackedSet.has(configFile)) {
      selected.add(configFile);
    }
  }

  if (shouldRunBoundaryCheck(stagedFiles)) {
    for (const tracked of trackedFiles) {
      if (
        tracked === 'packages/domain/package.json' ||
        BOUNDARY_SOURCE_PATTERN.test(tracked)
      ) {
        selected.add(tracked);
      }
    }
  }

  return [...selected];
}

/**
 * Materialize the needed staged Git index paths into an empty temporary
 * snapshot directory without touching the working tree, index, or stash stack.
 *
 * @param {string} repoRoot
 * @param {string} snapshotDir
 * @param {readonly string[]} [stagedFiles]
 * @returns {void}
 */
export function materializeStagedIndex(repoRoot, snapshotDir, stagedFiles) {
  const prefix = formatCheckoutIndexPrefix(snapshotDir);
  if (stagedFiles !== undefined) {
    const paths = selectSnapshotPaths(
      collectTrackedFiles(repoRoot),
      stagedFiles,
    );
    if (paths.length === 0) {
      return;
    }
    execFileSync(
      'git',
      [
        '-c',
        'core.autocrlf=false',
        'checkout-index',
        '--force',
        `--prefix=${prefix}`,
        '--stdin',
        '-z',
      ],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        input: `${paths.join('\0')}\0`,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    return;
  }

  execFileSync(
    'git',
    [
      '-c',
      'core.autocrlf=false',
      'checkout-index',
      '--all',
      '--force',
      `--prefix=${prefix}`,
    ],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: 'pipe',
    },
  );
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
 * @param {Record<string, string>} [env]
 * @returns {number}
 */
function defaultRunCommand(_label, command, args, cwd, env) {
  const spawnOptions = env
    ? { cwd, env: { ...process.env, ...env }, stdio: 'inherit' }
    : { cwd, stdio: 'inherit' };
  const result = spawnSync(command, args, spawnOptions);
  if (result.error) {
    console.error(
      `pre-commit: failed to execute ${command}: ${result.error.message}`,
    );
    return 1;
  }
  return result.status ?? 1;
}

/**
 * Execute all four pre-commit gates against a materialized snapshot directory.
 *
 * @param {{
 *   repoRoot: string;
 *   toolRoot: string;
 *   snapshotDir: string;
 *   stagedFiles: readonly string[];
 *   nodeExecutable: string;
 *   bins: { prettierBin: string; eslintBin: string; vitestBin: string };
 *   runCommand: (
 *     label: string,
 *     command: string,
 *     args: string[],
 *     cwd: string,
 *     env?: Record<string, string>,
 *   ) => number;
 *   onError: (message: string) => void;
 * }} context
 * @returns {{ exitCode: number; failedCheck?: string }}
 */
function executeSnapshotChecks({
  repoRoot,
  toolRoot,
  snapshotDir,
  stagedFiles,
  nodeExecutable,
  bins,
  runCommand,
  onError,
}) {
  for (const batch of chunk(stagedFiles, CLI_BATCH_SIZE)) {
    const status = runCommand(
      'Prettier',
      nodeExecutable,
      [bins.prettierBin, '--check', '--ignore-unknown', '--', ...batch],
      snapshotDir,
    );
    if (status !== 0) {
      onError(
        'pre-commit: Prettier check failed. Run `npm run format` (or `npx prettier --write <files>`) and re-stage your changes.',
      );
      return { exitCode: status, failedCheck: 'Prettier' };
    }
  }

  const eslintConfigPath = resolve(toolRoot, 'eslint.config.mjs');
  const eslintFiles = filterEslintFiles(stagedFiles);
  for (const batch of chunk(eslintFiles, CLI_BATCH_SIZE)) {
    const status = runCommand(
      'ESLint',
      nodeExecutable,
      [
        bins.eslintBin,
        '--max-warnings',
        '0',
        '--no-warn-ignored',
        '--config',
        eslintConfigPath,
        '--',
        ...batch,
      ],
      snapshotDir,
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
      [
        resolve(toolRoot, 'scripts/check-boundaries.mjs'),
        '--root',
        snapshotDir,
      ],
      toolRoot,
    );
    if (status !== 0) {
      onError(
        'pre-commit: Architecture boundary check failed. Run `npm run check:boundaries` to inspect violations.',
      );
      return { exitCode: status, failedCheck: 'Architecture boundaries' };
    }
  }

  const secretEnv =
    toolRoot === repoRoot
      ? { INTERMED_SECRET_SCAN_ROOT: snapshotDir }
      : {
          INTERMED_SECRET_SCAN_ROOT: snapshotDir,
          INTERMED_SECRET_REPO_ROOT: repoRoot,
        };
  const secretStatus = runCommand(
    'Secret hygiene',
    nodeExecutable,
    [bins.vitestBin, 'run', 'tests/secret-hygiene.test.ts'],
    toolRoot,
    secretEnv,
  );
  if (secretStatus !== 0) {
    onError(
      'pre-commit: Secret hygiene check failed. Run `npx vitest run tests/secret-hygiene.test.ts` and remove any credential-shaped values before committing.',
    );
    return { exitCode: secretStatus, failedCheck: 'Secret hygiene' };
  }

  return { exitCode: 0 };
}

/**
 * Execute all pre-commit checks in fail-fast order against a temporary
 * snapshot of the staged Git index.
 *
 * @param {{
 *   repoRoot?: string;
 *   toolRoot?: string;
 *   stagedFiles?: readonly string[];
 *   nodeExecutable?: string;
 *   runCommand?: (
 *     label: string,
 *     command: string,
 *     args: string[],
 *     cwd: string,
 *     env?: Record<string, string>,
 *   ) => number;
 *   materializeIndex?: (
 *     repoRoot: string,
 *     snapshotDir: string,
 *     stagedFiles: readonly string[],
 *   ) => void;
 *   onError?: (message: string) => void;
 *   onLog?: (message: string) => void;
 * }} [options]
 * @returns {{ exitCode: number; failedCheck?: string }}
 */
export function runPreCommit(options = {}) {
  const repoRoot = options.repoRoot ?? defaultRepoRoot;
  const toolRoot = options.toolRoot ?? repoRoot;
  const stagedFiles = options.stagedFiles ?? collectStagedFiles(repoRoot);
  const nodeExecutable = options.nodeExecutable ?? process.execPath;
  const runCommand = options.runCommand ?? defaultRunCommand;
  const materializeIndex =
    options.materializeIndex ??
    (options.runCommand ? () => {} : materializeStagedIndex);
  const onError = options.onError ?? ((message) => console.error(message));
  const onLog = options.onLog ?? ((message) => console.log(message));

  if (stagedFiles.length === 0) {
    onLog('pre-commit: no staged files to check.');
    return { exitCode: 0 };
  }

  let bins;
  try {
    bins = {
      prettierBin: resolvePackageBin(toolRoot, 'prettier'),
      eslintBin: resolvePackageBin(toolRoot, 'eslint'),
      vitestBin: resolvePackageBin(toolRoot, 'vitest'),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    onError(`pre-commit: ${message}`);
    return { exitCode: 1, failedCheck: 'dependencies' };
  }

  const snapshotDir = mkdtempSync(join(tmpdir(), 'intermed-pre-commit-'));
  try {
    try {
      materializeIndex(repoRoot, snapshotDir, stagedFiles);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      onError(`pre-commit: failed to materialize staged index: ${message}`);
      return { exitCode: 1, failedCheck: 'snapshot' };
    }

    return executeSnapshotChecks({
      repoRoot,
      toolRoot,
      snapshotDir,
      stagedFiles,
      nodeExecutable,
      bins,
      runCommand,
      onError,
    });
  } finally {
    rmSync(snapshotDir, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const { exitCode } = runPreCommit();
  process.exitCode = exitCode;
}
