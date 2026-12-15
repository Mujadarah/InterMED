#!/usr/bin/env node
/**
 * Deterministic release packager for InterMED web PWA (`apps/web/dist`) and
 * the `import-anmdmr` Appwrite Function artifact.
 *
 * Produces byte-for-byte reproducible `.tar.gz` archives (POSIX ustar with PAX
 * fallback for long paths, zeroed timestamps/ownership, byte-sorted entries,
 * normalized modes, and zeroed gzip mtime/Unix OS header) plus a GNU
 * `sha256sum`-compatible `SHA256SUMS.txt` manifest.
 *
 * Usage:
 *   node scripts/package-release-artifacts.mjs \
 *     [--out-dir artifacts/release] \
 *     [--label <release-label>] \
 *     [--web-dist apps/web/dist]
 */
import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { buildImporterFunctionArtifact } from './build-importer-function.mjs';
import { scanDirectory } from './scan-dist-secrets.mjs';

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
const TAR_BLOCK_SIZE = 512;
const LABEL_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * Validate a release label used inside archive filenames.
 * Rejects empty values, path separators, traversal sequences, and whitespace.
 *
 * @param {string} rawLabel
 * @returns {string}
 */
export function sanitizeReleaseLabel(rawLabel) {
  if (typeof rawLabel !== 'string') {
    throw new Error('Release label must be a non-empty string.');
  }
  const trimmed = rawLabel.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 128 ||
    !LABEL_PATTERN.test(trimmed) ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('..')
  ) {
    throw new Error(
      `Invalid release label "${rawLabel}": must match ${LABEL_PATTERN} without path traversal.`,
    );
  }
  return trimmed;
}

/**
 * Compare two strings strictly by UTF-16 code unit order (locale-independent).
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareDeterministic(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Recursively collect directories and regular files under `rootDir` in
 * deterministic sorted order. Symlinks and special files are rejected.
 *
 * @param {string} rootDir
 * @returns {Array<{ relPath: string, fullPath: string, type: 'dir' | 'file', size: number }>}
 */
function collectEntries(rootDir) {
  /** @type {Array<{ relPath: string, fullPath: string, type: 'dir' | 'file', size: number }>} */
  const entries = [];

  /** @param {string} currentDir */
  function walk(currentDir) {
    const names = readdirSync(currentDir).sort(compareDeterministic);
    for (const name of names) {
      const fullPath = join(currentDir, name);
      const stat = lstatSync(fullPath);
      const relPath = relative(rootDir, fullPath).replaceAll('\\', '/');
      if (stat.isSymbolicLink()) {
        throw new Error(`Refusing to archive symbolic link: ${relPath}`);
      }
      if (stat.isDirectory()) {
        entries.push({ relPath, fullPath, type: 'dir', size: 0 });
        walk(fullPath);
      } else if (stat.isFile()) {
        entries.push({ relPath, fullPath, type: 'file', size: stat.size });
      } else {
        throw new Error(`Refusing to archive non-regular entry: ${relPath}`);
      }
    }
  }

  walk(rootDir);
  entries.sort((a, b) => compareDeterministic(a.relPath, b.relPath));
  return entries;
}

/**
 * Format an integer as a NUL-terminated octal string of fixed width.
 *
 * @param {number} value
 * @param {number} width
 * @returns {string}
 */
function toOctal(value, width) {
  const digits = value.toString(8);
  if (digits.length > width - 1) {
    throw new Error(`Value ${value} overflows ${width}-byte octal field.`);
  }
  return `${digits.padStart(width - 1, '0')}\0`;
}

/**
 * Split a POSIX path into ustar `prefix` (<= 155 bytes) and `name` (<= 100 bytes),
 * or return `null` when a PAX extended header is required.
 *
 * @param {string} entryPath
 * @returns {{ name: string, prefix: string } | null}
 */
function splitUstarPath(entryPath) {
  if (Buffer.byteLength(entryPath, 'utf8') <= 100) {
    return { name: entryPath, prefix: '' };
  }
  let splitIndex = entryPath.indexOf('/');
  while (splitIndex !== -1) {
    const prefix = entryPath.slice(0, splitIndex);
    const name = entryPath.slice(splitIndex + 1);
    if (
      name.length > 0 &&
      Buffer.byteLength(prefix, 'utf8') <= 155 &&
      Buffer.byteLength(name, 'utf8') <= 100
    ) {
      return { name, prefix };
    }
    splitIndex = entryPath.indexOf('/', splitIndex + 1);
  }
  return null;
}

/**
 * Build a single 512-byte POSIX ustar tar header block.
 *
 * @param {{
 *   name: string,
 *   prefix?: string,
 *   mode: number,
 *   size: number,
 *   typeflag: '0' | '5' | 'x',
 * }} header
 * @returns {Buffer}
 */
function createTarHeader({ name, prefix = '', mode, size, typeflag }) {
  const block = Buffer.alloc(TAR_BLOCK_SIZE, 0);
  block.write(name, 0, 100, 'utf8');
  block.write(toOctal(mode, 8), 100, 8, 'ascii');
  block.write(toOctal(0, 8), 108, 8, 'ascii'); // uid = 0
  block.write(toOctal(0, 8), 116, 8, 'ascii'); // gid = 0
  block.write(toOctal(size, 12), 124, 12, 'ascii');
  block.write(toOctal(0, 12), 136, 12, 'ascii'); // mtime = 0
  block.fill(0x20, 148, 156); // checksum placeholder (spaces)
  block.write(typeflag, 156, 1, 'ascii');
  block.write('ustar\0', 257, 6, 'ascii');
  block.write('00', 263, 2, 'ascii');
  // uname (265..296) and gname (297..328) stay zeroed for determinism.
  block.write(toOctal(0, 8), 329, 8, 'ascii'); // devmajor
  block.write(toOctal(0, 8), 337, 8, 'ascii'); // devminor
  if (prefix) {
    block.write(prefix, 345, 155, 'utf8');
  }

  let checksum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
    checksum += block[i];
  }
  const checksumStr = `${checksum.toString(8).padStart(6, '0')}\0 `;
  block.write(checksumStr, 148, 8, 'ascii');
  return block;
}

/**
 * Pad a byte buffer up to the next 512-byte tar block boundary.
 *
 * @param {Buffer} data
 * @returns {Buffer}
 */
function padToTarBlock(data) {
  const remainder = data.length % TAR_BLOCK_SIZE;
  if (remainder === 0) return data;
  return Buffer.concat([data, Buffer.alloc(TAR_BLOCK_SIZE - remainder, 0)]);
}

/**
 * Encode a PAX extended header record (`<len> <key>=<value>\n`).
 *
 * @param {string} key
 * @param {string} value
 * @returns {Buffer}
 */
function createPaxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let totalLength = Buffer.byteLength(body, 'utf8') + 1;
  while (true) {
    const candidate = `${totalLength}${body}`;
    const actualLength = Buffer.byteLength(candidate, 'utf8');
    if (actualLength === totalLength) {
      return Buffer.from(candidate, 'utf8');
    }
    totalLength = actualLength;
  }
}

/**
 * Create a deterministic `.tar.gz` archive of all files and subdirectories
 * inside `sourceDir` and write it to `destinationFile`.
 *
 * @param {string} sourceDir
 * @param {string} destinationFile
 * @returns {{ entryCount: number, fileCount: number, bytes: number }}
 */
export function createDeterministicTarGz(sourceDir, destinationFile) {
  const resolvedSource = resolve(sourceDir);
  let sourceStat;
  try {
    sourceStat = lstatSync(resolvedSource);
  } catch {
    throw new Error(
      `Archive source directory does not exist: ${resolvedSource}`,
    );
  }
  if (!sourceStat.isDirectory()) {
    throw new Error(`Archive source is not a directory: ${resolvedSource}`);
  }

  const entries = collectEntries(resolvedSource);
  const fileCount = entries.filter((entry) => entry.type === 'file').length;
  if (fileCount === 0) {
    throw new Error(
      `Archive source directory contains no files: ${resolvedSource}`,
    );
  }

  /** @type {Buffer[]} */
  const chunks = [];
  for (const entry of entries) {
    const tarPath = entry.type === 'dir' ? `${entry.relPath}/` : entry.relPath;
    const mode = entry.type === 'dir' ? 0o755 : 0o644;
    const typeflag = entry.type === 'dir' ? '5' : '0';
    const content =
      entry.type === 'file' ? readFileSync(entry.fullPath) : Buffer.alloc(0);

    const split = splitUstarPath(tarPath);
    if (split) {
      chunks.push(
        createTarHeader({
          name: split.name,
          prefix: split.prefix,
          mode,
          size: content.length,
          typeflag,
        }),
      );
    } else {
      const paxPayload = createPaxRecord('path', tarPath);
      const fallbackName = basename(entry.relPath).slice(0, 90) || 'entry';
      chunks.push(
        createTarHeader({
          name: `PaxHeader/${fallbackName}`,
          mode: 0o644,
          size: paxPayload.length,
          typeflag: 'x',
        }),
      );
      chunks.push(padToTarBlock(paxPayload));
      chunks.push(
        createTarHeader({
          name: fallbackName,
          mode,
          size: content.length,
          typeflag,
        }),
      );
    }

    if (content.length > 0) {
      chunks.push(padToTarBlock(content));
    }
  }

  // Two 512-byte NUL blocks mark end-of-archive.
  chunks.push(Buffer.alloc(TAR_BLOCK_SIZE * 2, 0));

  const tarBuffer = Buffer.concat(chunks);
  const gzBuffer = Buffer.from(gzipSync(tarBuffer, { level: 9 }));
  // Normalize gzip header for cross-platform determinism:
  // bytes 4..7 = MTIME (0), byte 9 = OS (3 = Unix).
  gzBuffer.writeUInt32LE(0, 4);
  gzBuffer[9] = 3;

  writeFileSync(destinationFile, gzBuffer);
  return {
    entryCount: entries.length,
    fileCount,
    bytes: gzBuffer.length,
  };
}

/**
 * Compute lowercase hex SHA-256 digest of a file.
 *
 * @param {string} filePath
 * @returns {string}
 */
export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

/**
 * Package `apps/web/dist` and the staged `import-anmdmr` Appwrite Function into
 * deterministic `.tar.gz` archives and write `SHA256SUMS.txt`.
 *
 * @param {{
 *   webDistDir?: string,
 *   outputDir?: string,
 *   label?: string,
 *   buildImporterArtifact?: (options?: { outputParent?: string }) => string,
 * }} [options]
 */
export function packageReleaseArtifacts(options = {}) {
  const label = sanitizeReleaseLabel(
    options.label ?? process.env.RELEASE_LABEL ?? 'local',
  );
  const webDistDir = resolve(
    options.webDistDir ?? join(repositoryRoot, 'apps/web/dist'),
  );
  const outputDir = resolve(
    options.outputDir ?? join(repositoryRoot, 'artifacts/release'),
  );
  const buildImporterArtifact =
    options.buildImporterArtifact ?? buildImporterFunctionArtifact;

  mkdirSync(outputDir, { recursive: true });

  const webArchiveName = `intermed-web-${label}.tar.gz`;
  const importerArchiveName = `intermed-import-anmdmr-${label}.tar.gz`;
  const webArchivePath = join(outputDir, webArchiveName);
  const importerArchivePath = join(outputDir, importerArchiveName);
  const checksumsPath = join(outputDir, 'SHA256SUMS.txt');

  const stagingParent = mkdtempSync(join(tmpdir(), 'intermed-release-stage-'));
  try {
    const importerStagingDir = buildImporterArtifact({
      outputParent: stagingParent,
    });
    const importerScan = scanDirectory(importerStagingDir);
    if (importerScan.findings.length > 0) {
      throw new Error(
        `Refusing to archive import-anmdmr: detected ${importerScan.findings.length} credential-shaped file(s) (values not shown): ${importerScan.findings.join(', ')}`,
      );
    }
    createDeterministicTarGz(webDistDir, webArchivePath);
    createDeterministicTarGz(importerStagingDir, importerArchivePath);
  } finally {
    rmSync(stagingParent, { recursive: true, force: true });
  }

  const archiveEntries = [
    { filename: importerArchiveName, path: importerArchivePath },
    { filename: webArchiveName, path: webArchivePath },
  ]
    .sort((a, b) => compareDeterministic(a.filename, b.filename))
    .map((item) => ({
      filename: item.filename,
      path: item.path,
      sha256: sha256File(item.path),
    }));

  const manifestContent = `${archiveEntries
    .map((entry) => `${entry.sha256}  ${entry.filename}`)
    .join('\n')}\n`;
  writeFileSync(checksumsPath, manifestContent, 'utf8');

  return {
    label,
    outputDir,
    webArchive: webArchiveName,
    webArchivePath,
    importerArchive: importerArchiveName,
    importerArchivePath,
    checksumsFile: 'SHA256SUMS.txt',
    checksumsPath,
    entries: archiveEntries,
  };
}

/**
 * Parse CLI flags (`--out-dir`, `--label`, `--web-dist`).
 *
 * @param {string[]} argv
 */
function parseCliArgs(argv) {
  /** @type {{ outputDir?: string, label?: string, webDistDir?: string }} */
  const parsed = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--out-dir') {
      if (!next) throw new Error('--out-dir requires a value.');
      parsed.outputDir = next;
      i += 1;
    } else if (arg === '--label') {
      if (!next) throw new Error('--label requires a value.');
      parsed.label = next;
      i += 1;
    } else if (arg === '--web-dist') {
      if (!next) throw new Error('--web-dist requires a value.');
      parsed.webDistDir = next;
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
) {
  const args = parseCliArgs(process.argv.slice(2));
  const result = packageReleaseArtifacts(args);
  console.log(`Packaged release artifacts in ${result.outputDir}:`);
  for (const entry of result.entries) {
    console.log(`  ${entry.sha256}  ${entry.filename}`);
  }
  console.log(`  manifest: ${result.checksumsPath}`);
}
