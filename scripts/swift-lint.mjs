#!/usr/bin/env node
/**
 * Pinned, checksum-verified SwiftLint runner for the native iOS sources.
 *
 * Integrity model: exactly one upstream SwiftLint release artifact is
 * downloaded into the gitignored `.tools/` cache. The archive digest is
 * verified before extraction, and the extracted executable digest is verified
 * on EVERY invocation — including cache hits — so a tampered, replaced or
 * symlinked cached binary is never executed. Corrupted cache entries are
 * wiped and refetched once; if verification still fails the run aborts.
 * Both digests below were cross-corroborated at adoption time through two
 * independent release assets (portable_swiftlint.zip and the macOS binary
 * inside SwiftLintBinary.artifactbundle.zip are byte-identical). Upgrade
 * intentionally by editing all constants together.
 *
 * File selection:
 *   node scripts/swift-lint.mjs                  # Swift files changed vs the
 *                                                # origin/main merge base,
 *                                                # including staged, unstaged
 *                                                # and untracked working-tree files
 *   node scripts/swift-lint.mjs --base <ref|sha> # same, against an explicit ref
 *   node scripts/swift-lint.mjs --all            # every tracked Swift file
 *   node scripts/swift-lint.mjs file.swift ...   # explicit repo files only
 *
 * Synthetic lint fixtures under tests/fixtures/swiftlint/ are never selected
 * implicitly; they exist so the tooling can be smoke-tested and must be named
 * explicitly to be linted.
 *
 * `--fix` is deliberately narrow: it requires explicitly named, tracked Swift
 * files (never --all, never the implicit diff), and applies only the
 * whitespace-pure rules in SAFE_FIX_RULES so semantic, correctness, clinical
 * or test logic can never be rewritten. Diff-review the result. Everything
 * else is read-only: linting never modifies files.
 */

import { createHash } from 'node:crypto';
import { execFileSync, execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  chmodSync,
  lstatSync,
  rmSync,
} from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export const SWIFTLINT_VERSION = '0.65.1';
export const SWIFTLINT_ZIP_SHA256 =
  'c1e429b0599cf1b516f369a2d9ec04eaf0e436f3c12b637df8851fa52ff694d0';
export const SWIFTLINT_BINARY_SHA256 =
  '52112ece2dfa99c2442a1367f9a365d43784714cf224c3675bf8bc2f18ebd7c8';
const SWIFTLINT_URL = `https://github.com/realm/SwiftLint/releases/download/${SWIFTLINT_VERSION}/portable_swiftlint.zip`;

/** Whitespace-pure autocorrectable rules; nothing semantic is ever rewritten. */
export const SAFE_FIX_RULES = [
  'trailing_whitespace',
  'trailing_newline',
  'vertical_whitespace',
];

/** Synthetic fixtures are smoke-test inputs, never implicit lint targets. */
export const FIXTURE_PREFIX = 'tests/fixtures/swiftlint/';

const defaultRepoRoot = fileURLToPath(new URL('..', import.meta.url));

export function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function gitLines(args, cwd) {
  const out = execFileSync('git', args, { encoding: 'utf8', cwd });
  return out.split('\n').filter(Boolean);
}

/**
 * Validate explicit file arguments: real repo-relative Swift sources only.
 * Rejects option-like tokens, non-Swift names, paths escaping the repository,
 * symlinks and missing files. Returns the normalized repo-relative paths.
 */
export function validateExplicitSwiftFiles(files, repoRoot = defaultRepoRoot) {
  const root = path.resolve(repoRoot);
  return files.map((file) => {
    if (file.startsWith('-')) {
      throw new Error(`Refusing option-like file argument: ${file}`);
    }
    if (!file.endsWith('.swift')) {
      throw new Error(`Refusing non-Swift file argument: ${file}`);
    }
    const resolved = path.resolve(root, file);
    const relative = path.relative(root, resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`Refusing out-of-repository file argument: ${file}`);
    }
    if (!existsSync(resolved)) {
      throw new Error(`File does not exist: ${file}`);
    }
    if (lstatSync(resolved).isSymbolicLink()) {
      throw new Error(`Refusing symlinked file argument: ${file}`);
    }
    return relative;
  });
}

export function trackedSwiftFiles(repoRoot = defaultRepoRoot) {
  return gitLines(['ls-files', '*.swift'], repoRoot).filter(
    (f) => f.endsWith('.swift') && !f.startsWith(FIXTURE_PREFIX),
  );
}

function untrackedSwiftFiles(repoRoot) {
  return gitLines(
    ['ls-files', '--others', '--exclude-standard', '*.swift'],
    repoRoot,
  ).filter((f) => f.endsWith('.swift') && !f.startsWith(FIXTURE_PREFIX));
}

/**
 * Changed-file selection: diff the merge base of HEAD and the given ref
 * against the working tree, so committed, staged, unstaged and untracked
 * changes are all linted. Defaults to origin/main, which works identically
 * on published and unpublished branches.
 */
export function changedSwiftFiles(baseRef, repoRoot = defaultRepoRoot) {
  const ref = baseRef || 'origin/main';
  let mergeBase;
  try {
    mergeBase = execFileSync('git', ['merge-base', 'HEAD', ref], {
      encoding: 'utf8',
      cwd: repoRoot,
    }).trim();
  } catch {
    mergeBase = ref;
  }
  const tracked = gitLines(
    ['diff', '--name-only', '--diff-filter=ACMR', mergeBase],
    repoRoot,
  );
  const files = new Set([...tracked, ...untrackedSwiftFiles(repoRoot)]);
  return [...files].filter(
    (f) => f.endsWith('.swift') && !f.startsWith(FIXTURE_PREFIX),
  );
}

function ensureCacheLayout(repoRoot) {
  const cacheDir = path.join(
    repoRoot,
    '.tools',
    'swiftlint',
    SWIFTLINT_VERSION,
  );
  return {
    cacheDir,
    zipPath: path.join(cacheDir, 'portable_swiftlint.zip'),
    binaryPath: path.join(cacheDir, 'swiftlint'),
  };
}

async function downloadZip(zipPath) {
  console.log(
    `Downloading SwiftLint ${SWIFTLINT_VERSION} (pinned release artifact)...`,
  );
  const response = await fetch(SWIFTLINT_URL, {
    redirect: 'follow',
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    throw new Error(`SwiftLint download failed: HTTP ${response.status}`);
  }
  writeFileSync(zipPath, Buffer.from(await response.arrayBuffer()));
}

/**
 * Verify the pinned digests of the archive and the executable. The binary is
 * verified on every invocation, including cache hits; a symlinked, tampered
 * or replaced cache entry is never executed — the cache is wiped once and
 * refetched, and verification failure after that aborts the run.
 */
export async function ensureSwiftLint(repoRoot = defaultRepoRoot) {
  if (process.platform !== 'darwin') {
    throw new Error(
      'The pinned SwiftLint artifact is the macOS portable build; run on macOS.',
    );
  }
  const { cacheDir, zipPath, binaryPath } = ensureCacheLayout(repoRoot);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const binaryPresent =
      existsSync(binaryPath) && !lstatSync(binaryPath).isSymbolicLink();
    if (binaryPresent && sha256File(binaryPath) === SWIFTLINT_BINARY_SHA256) {
      return binaryPath;
    }
    if (existsSync(binaryPath)) {
      console.log(
        'Cached SwiftLint binary failed verification; wiping cache and refetching.',
      );
    }
    rmSync(cacheDir, { recursive: true, force: true });
    mkdirSync(cacheDir, { recursive: true });
    if (!existsSync(zipPath)) {
      await downloadZip(zipPath);
    }
    const zipDigest = sha256File(zipPath);
    if (zipDigest !== SWIFTLINT_ZIP_SHA256) {
      rmSync(zipPath, { force: true });
      if (attempt === 0) {
        continue;
      }
      throw new Error(
        `SwiftLint artifact checksum mismatch: got ${zipDigest}, expected ${SWIFTLINT_ZIP_SHA256}. ` +
          'Refusing to execute; the pinned release bytes do not match.',
      );
    }
    execFileSync('tar', ['-xf', zipPath, '-C', cacheDir]);
    chmodSync(binaryPath, 0o755);
    const binaryDigest = sha256File(binaryPath);
    if (binaryDigest === SWIFTLINT_BINARY_SHA256) {
      return binaryPath;
    }
    if (attempt === 1) {
      throw new Error(
        `SwiftLint executable checksum mismatch after extraction: got ${binaryDigest}, ` +
          `expected ${SWIFTLINT_BINARY_SHA256}. Refusing to execute.`,
      );
    }
  }
  throw new Error('SwiftLint verification failed.');
}

function parseLintJson(stdout) {
  try {
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

async function runLint(binary, configPath, files, repoRoot, extraArgs) {
  const lintArgs = [
    'lint',
    '--quiet',
    '--reporter',
    'json',
    '--config',
    configPath,
    ...extraArgs,
    ...files,
  ];
  let stdout = '';
  let stderr = '';
  let exitCode = 0;
  try {
    const result = await execFileAsync(binary, lintArgs, {
      cwd: repoRoot,
      maxBuffer: 64 * 1024 * 1024,
    });
    stdout = result.stdout;
    stderr = result.stderr;
  } catch (error) {
    if (typeof error.code !== 'number') throw error;
    exitCode = error.code;
    stdout = error.stdout ?? '';
    stderr = error.stderr ?? '';
  }
  return { stdout, stderr, exitCode };
}

function reportViolations(violations) {
  for (const v of violations) {
    const file = v.file ?? '?';
    const line = v.line ?? 0;
    const character = v.character ?? 0;
    console.log(
      `${file}:${line}:${character}: ${String(v.severity).toLowerCase()}: ${v.reason} (${v.rule_id ?? ''})`,
    );
  }
}

export async function main(
  argv = process.argv.slice(2),
  repoRoot = defaultRepoRoot,
) {
  const args = [...argv];
  const fix = args.includes('--fix');
  const lintAll = args.includes('--all');
  const consume = (flag) => {
    const index = args.indexOf(flag);
    if (index !== -1) args.splice(index, 1);
  };
  consume('--fix');
  consume('--all');
  let baseRef = null;
  const baseIndex = args.indexOf('--base');
  if (baseIndex !== -1) {
    baseRef = args[baseIndex + 1];
    args.splice(baseIndex, 2);
  }

  const positional = args;

  let files;
  let mode;
  if (positional.length > 0) {
    files = validateExplicitSwiftFiles(positional, repoRoot);
    mode = 'explicit';
  } else if (lintAll) {
    files = trackedSwiftFiles(repoRoot);
    mode = 'all';
  } else {
    files = changedSwiftFiles(baseRef, repoRoot);
    mode = 'changed';
  }

  if (fix) {
    if (mode !== 'explicit') {
      throw new Error(
        '--fix requires explicitly named, tracked Swift files; it is refused with --all or implicit diff selection.',
      );
    }
    const tracked = new Set(gitLines(['ls-files'], repoRoot));
    for (const file of files) {
      if (!tracked.has(file)) {
        throw new Error(`--fix requires tracked files; not tracked: ${file}`);
      }
    }
  }

  if (files.length === 0) {
    console.log('No Swift files selected; nothing to lint.');
    return 0;
  }

  const binary = await ensureSwiftLint(repoRoot);
  const configPath = path.join(repoRoot, '.swiftlint.yml');
  if (fix) {
    const fixArgs = [
      '--fix',
      ...SAFE_FIX_RULES.flatMap((rule) => ['--only-rule', rule]),
    ];
    const fixRun = await runLint(binary, configPath, files, repoRoot, fixArgs);
    if (fixRun.exitCode !== 0 && !parseLintJson(fixRun.stdout)) {
      if (fixRun.stderr.trim()) console.error(fixRun.stderr.trim());
      console.error(
        `SwiftLint autocorrect failed with exit ${fixRun.exitCode}.`,
      );
      return fixRun.exitCode;
    }
    console.log(
      `Safe autocorrect (${SAFE_FIX_RULES.join(', ')}) applied; re-linting read-only for remaining violations.`,
    );
  }
  console.log(
    `Linting ${files.length} Swift file(s) read-only with SwiftLint ${SWIFTLINT_VERSION}`,
  );
  const { stdout, stderr, exitCode } = await runLint(
    binary,
    configPath,
    files,
    repoRoot,
    [],
  );
  if (stderr.trim()) console.error(stderr.trim());

  const violations = parseLintJson(stdout);
  if (violations && violations.length > 0) {
    reportViolations(violations);
    const errors = violations.filter((v) => v.severity === 'Error').length;
    const warnings = violations.length - errors;
    console.error(
      `SwiftLint: ${violations.length} violation(s) (${errors} error, ${warnings} warning) in the selected files.`,
    );
    return exitCode === 0 ? 2 : exitCode;
  }
  if (exitCode !== 0) {
    if (stdout.trim()) console.log(stdout.trim());
    console.error(`SwiftLint failed with exit ${exitCode}.`);
    return exitCode;
  }
  console.log('SwiftLint: no violations.');
  return 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}
