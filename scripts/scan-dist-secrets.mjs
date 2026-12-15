#!/usr/bin/env node
/**
 * Required post-build credential-shape scan of the frontend build output.
 *
 * `npm run test` runs before `npm run build`, so on a fresh checkout its
 * opportunistic scan of `apps/web/dist` is skipped. This script closes that gap:
 * `npm run check` runs it right after the build and it fails when the build
 * output is missing instead of silently skipping. It reuses the detector of
 * `tests/support/secret-scan.ts` and reports file names and pattern labels
 * only — never the matched text.
 *
 * Usage: `node scripts/scan-dist-secrets.mjs [directory]`. The optional
 * directory exists for the offline tests and defaults to `apps/web/dist`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCredentialShape } from '../tests/support/secret-scan.ts';

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));

/** Recursively list every file under a directory, as absolute paths. */
function listFiles(directory) {
  const entries = readdirSync(directory, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/**
 * Scan every file of a directory and return one `path: pattern label` finding
 * per credential-shaped file. Values are never included.
 *
 * `npmLockfile: true` is enabled only for `package-lock.json` entries so npm
 * registry SHA-512 integrity fields are accepted without weakening scanning of
 * any other file.
 *
 * @param {string} directory
 * @returns {{ count: number, findings: string[] }}
 */
export function scanDirectory(directory) {
  const resolvedDir = resolve(directory);
  const files = listFiles(resolvedDir);
  const findings = [];
  for (const file of files) {
    const label = findCredentialShape(readFileSync(file, 'utf8'), {
      npmLockfile: basename(file) === 'package-lock.json',
    });
    if (label) {
      findings.push(
        `${relative(resolvedDir, file).replaceAll('\\', '/')}: ${label}`,
      );
    }
  }
  return { count: files.length, findings };
}

function runCli() {
  const target = resolve(
    process.argv[2] ?? join(repositoryRoot, 'apps/web/dist'),
  );
  let isDirectory = false;
  try {
    isDirectory = statSync(target).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) {
    console.error(
      `scan-dist-secrets: required build output is missing: ${target}\n` +
        'This scan runs after `npm run build` and fails instead of skipping.',
    );
    process.exit(1);
  }

  const { count, findings } = scanDirectory(target);
  if (findings.length) {
    console.error(
      `scan-dist-secrets: ${findings.length} credential-shaped file(s) in ${target} (values not shown):`,
    );
    for (const finding of findings) console.error(`  ${finding}`);
    process.exit(1);
  }
  console.log(
    `scan-dist-secrets: ${count} file(s) scanned in ${target}, no credential-shaped strings.`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
) {
  runCli();
}
