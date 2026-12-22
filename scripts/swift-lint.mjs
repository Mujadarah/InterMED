#!/usr/bin/env node
/**
 * Pinned, checksum-verified SwiftLint runner for the native iOS sources.
 *
 * The runner downloads exactly one upstream SwiftLint release artifact into
 * the gitignored `.tools/` cache, verifies its SHA-256 before every first
 * execution, and then lints Swift sources read-only. It never rewrites files
 * unless explicitly invoked with `--fix` by a developer, and even then only
 * the files selected for that run are touched.
 *
 * Usage:
 *   node scripts/swift-lint.mjs                 # lint files changed vs the base ref
 *   node scripts/swift-lint.mjs --base <sha|ref>  # explicit merge base / ref
 *   node scripts/swift-lint.mjs --all           # lint every tracked Swift file
 *   node scripts/swift-lint.mjs file.swift ...  # lint explicit files
 *   node scripts/swift-lint.mjs --fix ...       # developer-invoked safe autocorrect,
 *                                               # same file selection, diff-review after
 *
 * Provenance: SwiftLint is the free, open-source, community-maintained linter
 * (github.com/realm/SwiftLint, Apache-2.0). The pinned version and digest
 * below were captured when the artifact was first downloaded and verified
 * working against this repository; the pin makes every later download
 * immutable. Upgrade intentionally by editing both constants together.
 */

import { createHash } from 'node:crypto';
import { execFileSync, execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  chmodSync,
} from 'node:fs';
import { promisify } from 'node:util';
import path from 'node:path';

const SWIFTLINT_VERSION = '0.65.1';
const SWIFTLINT_ZIP_SHA256 =
  'c1e429b0599cf1b516f369a2d9ec04eaf0e436f3c12b637df8851fa52ff694d0';
const SWIFTLINT_URL = `https://github.com/realm/SwiftLint/releases/download/${SWIFTLINT_VERSION}/portable_swiftlint.zip`;

const execFileAsync = promisify(execFile);
const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], {
  encoding: 'utf8',
}).trim();
const cacheDir = path.join(repoRoot, '.tools', 'swiftlint', SWIFTLINT_VERSION);
const zipPath = path.join(cacheDir, 'portable_swiftlint.zip');
const binaryPath = path.join(cacheDir, 'swiftlint');
const configPath = path.join(repoRoot, '.swiftlint.yml');

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

async function ensureSwiftLint() {
  if (process.platform !== 'darwin') {
    throw new Error(
      'The pinned SwiftLint artifact is the macOS portable build; run on macOS.',
    );
  }
  if (existsSync(binaryPath)) {
    return binaryPath;
  }
  mkdirSync(cacheDir, { recursive: true });
  if (!existsSync(zipPath)) {
    console.log(
      `Downloading SwiftLint ${SWIFTLINT_VERSION} (pinned release artifact)...`,
    );
    const response = await fetch(SWIFTLINT_URL, { redirect: 'follow' });
    if (!response.ok) {
      throw new Error(`SwiftLint download failed: HTTP ${response.status}`);
    }
    writeFileSync(zipPath, Buffer.from(await response.arrayBuffer()));
  }
  const digest = sha256File(zipPath);
  if (digest !== SWIFTLINT_ZIP_SHA256) {
    throw new Error(
      `SwiftLint artifact checksum mismatch: got ${digest}, expected ${SWIFTLINT_ZIP_SHA256}. ` +
        'Refusing to execute; the pinned release bytes do not match.',
    );
  }
  execFileSync('tar', ['-xf', zipPath, '-C', cacheDir]);
  chmodSync(binaryPath, 0o755);
  return binaryPath;
}

function gitLines(args) {
  const out = execFileSync('git', args, { encoding: 'utf8', cwd: repoRoot });
  return out.split('\n').filter(Boolean);
}

function trackedSwiftFiles() {
  return gitLines(['ls-files', '*.swift']).filter((f) => f.endsWith('.swift'));
}

function changedSwiftFiles(baseRef) {
  let mergeBase = baseRef;
  if (!mergeBase) {
    let upstream = null;
    try {
      upstream =
        gitLines([
          'rev-parse',
          '--abbrev-ref',
          '--symbolic-full-name',
          '@{upstream}',
        ])[0] || null;
    } catch {
      upstream = null;
    }
    mergeBase = execFileSync(
      'git',
      ['merge-base', 'HEAD', upstream || 'origin/main'],
      {
        encoding: 'utf8',
        cwd: repoRoot,
      },
    ).trim();
  } else {
    try {
      mergeBase = execFileSync('git', ['merge-base', 'HEAD', baseRef], {
        encoding: 'utf8',
        cwd: repoRoot,
      }).trim();
    } catch {
      mergeBase = baseRef;
    }
  }
  const files = gitLines([
    'diff',
    '--name-only',
    '--diff-filter=ACMR',
    `${mergeBase}...HEAD`,
  ]);
  return files.filter((f) => f.endsWith('.swift'));
}

async function main() {
  const args = process.argv.slice(2);
  const fixIndex = args.indexOf('--fix');
  const fix = fixIndex !== -1;
  if (fix) args.splice(fixIndex, 1);
  const allIndex = args.indexOf('--all');
  const lintAll = allIndex !== -1;
  if (lintAll) args.splice(allIndex, 1);
  const baseIndex = args.indexOf('--base');
  let baseRef = null;
  if (baseIndex !== -1) {
    baseRef = args[baseIndex + 1];
    args.splice(baseIndex, 2);
  }

  let files;
  if (args.length > 0) {
    files = args;
  } else if (lintAll) {
    files = trackedSwiftFiles();
  } else {
    files = changedSwiftFiles(baseRef);
  }

  if (files.length === 0) {
    console.log('No Swift files selected; nothing to lint.');
    return;
  }

  const binary = await ensureSwiftLint();
  const lintArgs = ['lint', '--quiet', '--config', configPath, ...files];
  if (fix) lintArgs.push('--fix');
  console.log(
    `Linting ${files.length} Swift file(s) read${fix ? 'write (--fix)' : '-only'} with SwiftLint ${SWIFTLINT_VERSION}`,
  );
  try {
    const { stdout, stderr } = await execFileAsync(binary, lintArgs, {
      cwd: repoRoot,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (stdout.trim()) console.log(stdout.trim());
    if (stderr.trim()) console.error(stderr.trim());
    console.log('SwiftLint: no violations.');
  } catch (error) {
    if (error.stdout?.trim()) console.log(error.stdout.trim());
    if (error.stderr?.trim()) console.error(error.stderr.trim());
    if (typeof error.code === 'number') {
      console.error(`SwiftLint reported violations (exit ${error.code}).`);
      process.exit(error.code);
    }
    throw error;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
