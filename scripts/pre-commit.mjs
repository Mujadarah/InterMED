#!/usr/bin/env node
/**
 * Zero-dependency pre-commit guardrail runner invoked by `.githooks/pre-commit`
 * and `npm run hooks:pre-commit`.
 *
 * Runs strict, check-only local gates on exact staged Git index contents without
 * requiring `INTERMED_NODE22_RUNTIME` or Playwright browser binaries:
 *   1. Prettier (`--check --ignore-unknown`) on staged files using staged config
 *   2. ESLint (`--max-warnings 0 --no-warn-ignored`) on staged JS/TS/MJS/TSX
 *      files using staged `eslint.config.mjs` (when tracked)
 *   3. Architecture boundaries (`scripts/check-boundaries.mjs`) on staged
 *      `apps/`, `packages/`, and `packages/domain/package.json` when relevant
 *   4. Secret hygiene (`tests/secret-hygiene.test.ts`) scanning 100% of tracked
 *      non-allowlisted Git index blobs in memory on every non-empty commit
 *
 * Workspace-provided pieces: installed tool binaries/plugins under `node_modules`
 * (linked into the snapshot directory and unlinked before cleanup) and the
 * `scripts/check-boundaries.mjs` / `tests/secret-hygiene.test.ts` runner scripts.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = fileURLToPath(new URL('..', import.meta.url));
const ESLINT_FILE_PATTERN = /\.(?:[cm]?js|[cm]?ts|[jt]sx)$/i;
const BOUNDARY_SOURCE_PATTERN =
  /^(?:apps|packages)\/.*\.(?:[cm]?[jt]s|[jt]sx)$/i;
const SNAPSHOT_CONFIG_FILES = [
  '.prettierrc.json',
  '.prettierignore',
  '.prettierrc',
  '.prettierrc.js',
  '.prettierrc.cjs',
  '.prettierrc.mjs',
  'package.json',
  '.editorconfig',
  'eslint.config.mjs',
  'eslint.config.js',
  'eslint.config.cjs',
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
 * Read repository-relative index entries (`mode`, `oid`, `path`) from the Git
 * index using `git ls-files --stage -z`, skipping gitlinks and failing closed
 * if unmerged conflict entries (`stage !== '0'`) are present.
 *
 * @param {string} repoRoot
 * @returns {Map<string, { path: string; mode: string; oid: string }>}
 */
function collectStagedIndexEntries(repoRoot) {
  const output = execFileSync('git', ['ls-files', '--stage', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const entries = new Map();
  for (const record of output.split('\0')) {
    if (!record) continue;
    const tabIndex = record.indexOf('\t');
    if (tabIndex === -1) {
      throw new Error(`Unexpected git ls-files --stage record: ${record}`);
    }
    const meta = record.slice(0, tabIndex).split(' ');
    const filePath = record.slice(tabIndex + 1);
    if (meta.length !== 3 || !filePath) {
      throw new Error(`Invalid git ls-files --stage entry: ${record}`);
    }
    const [mode, oid, stage] = meta;
    if (mode === '160000') continue;
    if (stage !== '0') {
      throw new Error(
        `Unmerged conflict entry in Git index: ${filePath} (stage ${stage})`,
      );
    }
    entries.set(filePath, { path: filePath, mode, oid });
  }
  return entries;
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

  for (const configFile of SNAPSHOT_CONFIG_FILES) {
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
 * Stream raw staged blob objects from Git's object database into `snapshotDir`
 * via `git cat-file --batch`, bypassing working-tree checkout filters such as
 * `core.autocrlf` and `.gitattributes` `eol` / smudge rules.
 *
 * @param {string} repoRoot
 * @param {string} snapshotDir
 * @param {readonly { path: string; mode: string; oid: string }[]} batch
 * @returns {void}
 */
function writeBlobsToSnapshot(repoRoot, snapshotDir, batch) {
  const resolvedSnapshotDir = resolve(snapshotDir);
  const input = `${batch.map((entry) => entry.oid).join('\n')}\n`;
  const output = execFileSync('git', ['cat-file', '--batch'], {
    cwd: repoRoot,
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
    if (parts.length !== 3 || parts[1] !== 'blob') {
      throw new Error(`Expected blob object for ${entry.path}, got: ${header}`);
    }
    const size = Number.parseInt(parts[2], 10);
    if (!Number.isInteger(size) || size < 0) {
      throw new Error(`Invalid blob size for ${entry.path}: ${parts[2]}`);
    }
    const contentStart = headerEnd + 1;
    const contentEnd = contentStart + size;
    if (contentEnd >= output.length || output[contentEnd] !== 0x0a) {
      throw new Error(`Truncated blob content for ${entry.path}`);
    }
    const destination = resolve(resolvedSnapshotDir, entry.path);
    const relativePath = relative(resolvedSnapshotDir, destination);
    if (
      !relativePath ||
      relativePath === '..' ||
      relativePath.startsWith('../') ||
      relativePath.startsWith('..\\') ||
      isAbsolute(relativePath)
    ) {
      throw new Error(
        `Refusing to write outside snapshot directory: ${entry.path}`,
      );
    }
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, output.subarray(contentStart, contentEnd));
    offset = contentEnd + 1;
  }
}

/**
 * Materialize the exact raw staged Git index blobs into an empty temporary
 * snapshot directory without touching the working tree, index, or stash stack.
 *
 * @param {string} repoRoot
 * @param {string} snapshotDir
 * @param {readonly string[]} [stagedFiles]
 * @returns {void}
 */
export function materializeStagedIndex(repoRoot, snapshotDir, stagedFiles) {
  const indexEntries = collectStagedIndexEntries(repoRoot);
  const trackedPaths = [...indexEntries.keys()];
  const selectedPaths =
    stagedFiles === undefined
      ? trackedPaths
      : selectSnapshotPaths(trackedPaths, stagedFiles);
  if (selectedPaths.length === 0) {
    return;
  }

  const selectedEntries = [];
  for (const filePath of selectedPaths) {
    const entry = indexEntries.get(filePath);
    if (entry) {
      selectedEntries.push(entry);
    }
  }

  for (const batch of chunk(selectedEntries, CLI_BATCH_SIZE)) {
    writeBlobsToSnapshot(repoRoot, snapshotDir, batch);
  }
}

/**
 * Link `toolRoot/node_modules` into `snapshotDir/node_modules` so staged
 * `eslint.config.mjs` can resolve installed plugins/configs without copying
 * `node_modules`. Uses a directory junction on Windows (no admin needed).
 *
 * @param {string} toolRoot
 * @param {string} snapshotDir
 * @returns {string | null}
 */
function linkSnapshotNodeModules(toolRoot, snapshotDir) {
  const toolNodeModules = resolve(toolRoot, 'node_modules');
  const snapshotNodeModules = resolve(snapshotDir, 'node_modules');
  if (!existsSync(toolNodeModules) || existsSync(snapshotNodeModules)) {
    return null;
  }
  symlinkSync(
    toolNodeModules,
    snapshotNodeModules,
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  return snapshotNodeModules;
}

/**
 * Explicitly unlink the `snapshotDir/node_modules` symlink or Windows junction
 * before removing `snapshotDir` so `toolRoot/node_modules` is never touched.
 *
 * @param {string} linkPath
 * @returns {void}
 */
function unlinkSnapshotNodeModules(linkPath) {
  try {
    unlinkSync(linkPath);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error) {
      if (error.code === 'ENOENT') return;
      if (process.platform === 'win32' && error.code === 'EPERM') {
        rmdirSync(linkPath);
        return;
      }
    }
    throw error;
  }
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

  const eslintFiles = filterEslintFiles(stagedFiles);
  const snapshotEslintConfig = resolve(snapshotDir, 'eslint.config.mjs');
  const hasStagedEslintConfig = existsSync(snapshotEslintConfig);
  if (
    eslintFiles.length > 0 &&
    !hasStagedEslintConfig &&
    repoRoot === toolRoot
  ) {
    onError(
      'pre-commit: staged eslint.config.mjs is required to lint this snapshot.',
    );
    return { exitCode: 1, failedCheck: 'ESLint' };
  }
  // An explicitly separate tool workspace can lend its config to fixture repos.
  const eslintConfigPath = hasStagedEslintConfig
    ? snapshotEslintConfig
    : resolve(toolRoot, 'eslint.config.mjs');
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
      ? { INTERMED_SECRET_SCAN_INDEX: '1' }
      : {
          INTERMED_SECRET_SCAN_INDEX: '1',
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
  const materializeIndex = options.materializeIndex ?? materializeStagedIndex;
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
  let snapshotNodeModulesLink = null;
  try {
    try {
      materializeIndex(repoRoot, snapshotDir, stagedFiles);
      snapshotNodeModulesLink = linkSnapshotNodeModules(toolRoot, snapshotDir);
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
    if (snapshotNodeModulesLink) {
      unlinkSnapshotNodeModules(snapshotNodeModulesLink);
    }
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
