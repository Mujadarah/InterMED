#!/usr/bin/env node
/**
 * Discover all committed `package-lock.json` files in the repository, verify
 * that `.github/dependabot.yml` monitors every discovered directory under
 * `package-ecosystem: npm`, and run `npm audit` in each directory.
 *
 * Usage:
 *   node scripts/audit-lockfiles.mjs [--audit-level=<level>] [--check-dependabot-only] [--root=<dir>]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRepositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
);

const ALLOWED_AUDIT_LEVELS = new Set([
  'info',
  'low',
  'moderate',
  'high',
  'critical',
  'none',
]);

const IGNORED_DIRECTORY_NAMES = new Set([
  '.git',
  '.tools',
  '.venv',
  '.worktrees',
  '__pycache__',
  'artifacts',
  'coverage',
  'dist',
  'dist-clinical-preview',
  'dist-reference',
  'node_modules',
  'playwright-report',
  'test-results',
]);

/**
 * Normalize a repository-relative directory path to Dependabot's POSIX format
 * (`/` for root, `/path/to/dir` without a trailing slash for subdirectories).
 *
 * @param {string} rawPath
 * @returns {string}
 */
export function normalizeDependabotDirectory(rawPath) {
  let value = rawPath.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  value = value.replaceAll('\\', '/');
  if (!value || value === '.' || value === './') return '/';
  if (!value.startsWith('/')) value = `/${value}`;
  while (value.length > 1 && value.endsWith('/')) {
    value = value.slice(0, -1);
  }
  return value;
}

/**
 * Recursively discover all directories containing a `package-lock.json` file,
 * excluding `node_modules` and ignored build/tooling directories.
 *
 * @param {string} [rootDir]
 * @returns {string[]}
 */
export function discoverLockfileDirectories(rootDir = defaultRepositoryRoot) {
  const resolvedRoot = resolve(rootDir);
  /** @type {string[]} */
  const directories = [];

  /** @param {string} currentDir */
  function walk(currentDir) {
    const entries = readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORY_NAMES.has(entry.name)) {
          walk(join(currentDir, entry.name));
        }
      } else if (entry.isFile() && entry.name === 'package-lock.json') {
        const rel = relative(resolvedRoot, currentDir);
        directories.push(normalizeDependabotDirectory(rel));
      }
    }
  }

  walk(resolvedRoot);
  return directories.sort();
}

/**
 * Strip an inline YAML comment outside quotes.
 *
 * @param {string} line
 * @returns {string}
 */
function stripYamlComment(line) {
  let quote = '';
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return line.slice(0, index).trimEnd();
    }
  }
  return line.trimEnd();
}

/**
 * Parse `.github/dependabot.yml` and return all normalized directories
 * monitored under `package-ecosystem: npm`.
 *
 * @param {string} yamlContent
 * @returns {string[]}
 */
export function parseDependabotNpmDirectories(yamlContent) {
  const lines = yamlContent.split(/\r?\n/);
  /** @type {Array<{ ecosystem: string, directories: string[] }>} */
  const entries = [];
  let inUpdates = false;
  let updatesItemIndent = -1;
  let inDirectoriesList = false;
  let directoriesKeyIndent = -1;
  /** @type {{ ecosystem: string, directories: string[] } | null} */
  let current = null;

  for (const rawLine of lines) {
    const cleaned = stripYamlComment(rawLine);
    const trimmed = cleaned.trim();
    if (!trimmed) continue;

    const indent = cleaned.length - cleaned.trimStart().length;
    if (indent === 0) {
      if (trimmed === 'updates:') {
        inUpdates = true;
        continue;
      }
      if (inUpdates) break;
      continue;
    }
    if (!inUpdates) continue;

    if (
      inDirectoriesList &&
      current &&
      indent > directoriesKeyIndent &&
      trimmed.startsWith('- ')
    ) {
      current.directories.push(normalizeDependabotDirectory(trimmed.slice(2)));
      continue;
    }
    inDirectoriesList = false;

    if (
      trimmed.startsWith('- ') &&
      (updatesItemIndent === -1 || indent === updatesItemIndent)
    ) {
      updatesItemIndent = indent;
      current = { ecosystem: '', directories: [] };
      entries.push(current);
      const rest = trimmed.slice(2).trim();
      if (rest) applyDependabotField(current, rest);
      continue;
    }

    if (!current) continue;
    if (trimmed === 'directories:') {
      inDirectoriesList = true;
      directoriesKeyIndent = indent;
      continue;
    }
    applyDependabotField(current, trimmed);
  }

  /** @type {Set<string>} */
  const monitored = new Set();
  for (const entry of entries) {
    if (entry.ecosystem === 'npm') {
      for (const dir of entry.directories) {
        monitored.add(dir);
      }
    }
  }
  return [...monitored].sort();
}

/**
 * Apply a single `key: value` field from a Dependabot update entry.
 *
 * @param {{ ecosystem: string, directories: string[] }} entry
 * @param {string} line
 */
function applyDependabotField(entry, line) {
  const colonIndex = line.indexOf(':');
  if (colonIndex === -1) return;
  const key = line.slice(0, colonIndex).trim();
  const rawValue = line.slice(colonIndex + 1).trim();
  const unquoted =
    (rawValue.startsWith('"') && rawValue.endsWith('"')) ||
    (rawValue.startsWith("'") && rawValue.endsWith("'"))
      ? rawValue.slice(1, -1).trim()
      : rawValue;

  if (key === 'package-ecosystem') {
    entry.ecosystem = unquoted;
  } else if (key === 'directory' && unquoted) {
    entry.directories.push(normalizeDependabotDirectory(unquoted));
  } else if (
    key === 'directories' &&
    rawValue.startsWith('[') &&
    rawValue.endsWith(']')
  ) {
    const items = rawValue
      .slice(1, -1)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    for (const item of items) {
      entry.directories.push(normalizeDependabotDirectory(item));
    }
  }
}

/**
 * Verify that every discovered `package-lock.json` directory is monitored by
 * `.github/dependabot.yml` under `package-ecosystem: npm`.
 *
 * @param {string} [rootDir]
 * @returns {{ discovered: string[], monitored: string[], missing: string[] }}
 */
export function verifyDependabotCoverage(rootDir = defaultRepositoryRoot) {
  const resolvedRoot = resolve(rootDir);
  const dependabotPath = join(resolvedRoot, '.github', 'dependabot.yml');
  if (!existsSync(dependabotPath)) {
    throw new Error(`Missing Dependabot configuration at ${dependabotPath}`);
  }
  const yamlContent = readFileSync(dependabotPath, 'utf8');
  const discovered = discoverLockfileDirectories(resolvedRoot);
  const monitored = parseDependabotNpmDirectories(yamlContent);
  const monitoredSet = new Set(monitored);
  const missing = discovered.filter((dir) => !monitoredSet.has(dir));
  return { discovered, monitored, missing };
}

/**
 * Parse CLI arguments for `scripts/audit-lockfiles.mjs`.
 *
 * @param {string[]} argv
 * @returns {{ auditLevel: string, checkDependabotOnly: boolean, rootDir: string }}
 */
export function parseAuditArgs(argv) {
  let auditLevel = 'low';
  let checkDependabotOnly = false;
  let rootDir = defaultRepositoryRoot;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--check-dependabot-only') {
      checkDependabotOnly = true;
    } else if (arg.startsWith('--audit-level=')) {
      auditLevel = arg.slice('--audit-level='.length);
    } else if (arg === '--audit-level' && index + 1 < argv.length) {
      auditLevel = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--root=')) {
      rootDir = resolve(arg.slice('--root='.length));
    } else if (arg === '--root' && index + 1 < argv.length) {
      rootDir = resolve(argv[index + 1]);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!ALLOWED_AUDIT_LEVELS.has(auditLevel)) {
    throw new Error(
      `Unsupported --audit-level value "${auditLevel}". Expected one of: ${[...ALLOWED_AUDIT_LEVELS].join(', ')}`,
    );
  }

  return { auditLevel, checkDependabotOnly, rootDir };
}

/**
 * Resolve an OS-portable npm invocation that works on both Ubuntu and Windows
 * without requiring a shell.
 *
 * @returns {{ command: string, prefixArgs: string[] }}
 */
function resolveNpmInvocation() {
  const configured = process.env.npm_execpath;
  if (configured && isAbsolute(configured) && existsSync(configured)) {
    return { command: process.execPath, prefixArgs: [configured] };
  }

  const nodeDirectory = dirname(process.execPath);
  const candidates = [
    join(nodeDirectory, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(
      nodeDirectory,
      '..',
      'lib',
      'node_modules',
      'npm',
      'bin',
      'npm-cli.js',
    ),
  ];
  const candidate = candidates.find((path) => existsSync(path));
  if (candidate) {
    return { command: process.execPath, prefixArgs: [resolve(candidate)] };
  }

  return {
    command: process.platform === 'win32' ? 'npm.cmd' : 'npm',
    prefixArgs: [],
  };
}

/**
 * Convert a normalized Dependabot directory path (`/` or `/a/b`) into an
 * absolute filesystem path under `rootDir`.
 *
 * @param {string} rootDir
 * @param {string} normalizedDir
 * @returns {string}
 */
function toAbsoluteDirectory(rootDir, normalizedDir) {
  if (normalizedDir === '/') return resolve(rootDir);
  return resolve(rootDir, normalizedDir.slice(1));
}

const APPWRITE_BOOTSTRAP_LOCKS = new Set([
  '/infra/appwrite/toolchain-lock/linux-x64',
  '/infra/appwrite/toolchain-lock/win32-x64',
]);

/**
 * Make partial visibility explicit without changing the registered audit
 * command, severity threshold, or exit status. Presence here is not a
 * statement that the complete tree is clean or even fully captured.
 * @param {string} dir Normalized, repository-relative directory.
 * @param {string} cwd Absolute directory of the checked-in lockfile.
 */
function warnOnIncompleteBootstrapAudit(dir, cwd) {
  try {
    const { packages } = JSON.parse(
      readFileSync(join(cwd, 'package-lock.json'), 'utf8'),
    );
    const npmPath = 'node_modules/npm';
    const npm = packages?.[npmPath];
    const bundled = npm?.bundleDependencies ?? npm?.bundledDependencies;
    if (
      Array.isArray(bundled) &&
      bundled.length > 0 &&
      bundled.every(
        (name) =>
          typeof name === 'string' &&
          packages[`${npmPath}/node_modules/${name}`]?.inBundle === true,
      )
    ) {
      return;
    }
  } catch {
    // npm audit still runs and determines whether the lockfile is usable.
  }
  const message =
    `${dir}: the lockfile does not record npm's declared bundled dependencies. ` +
    'This audit covers the recorded graph only; audit a fresh bootstrap lockfile before changing runtime pins.';
  if (process.env.GITHUB_ACTIONS === 'true') {
    console.log(`::warning title=Incomplete npm audit coverage::${message}`);
  } else {
    console.warn(`audit-lockfiles: warning: ${message}`);
  }
}

function main() {
  const { auditLevel, checkDependabotOnly, rootDir } = parseAuditArgs(
    process.argv.slice(2),
  );
  const { discovered, missing } = verifyDependabotCoverage(rootDir);

  if (discovered.length === 0) {
    console.error(
      `audit-lockfiles: no package-lock.json found under ${rootDir}`,
    );
    process.exitCode = 1;
    return;
  }

  if (missing.length > 0) {
    console.error(
      'audit-lockfiles: the following package-lock.json directories are missing from .github/dependabot.yml (package-ecosystem: npm):',
    );
    for (const dir of missing) {
      console.error(`  - ${dir}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `audit-lockfiles: Dependabot covers all ${discovered.length} discovered lockfile directory(s): ${discovered.join(', ')}`,
  );

  if (checkDependabotOnly) return;

  const { command, prefixArgs } = resolveNpmInvocation();
  const failures = [];

  for (const dir of discovered) {
    const cwd = toAbsoluteDirectory(rootDir, dir);
    if (APPWRITE_BOOTSTRAP_LOCKS.has(dir)) {
      warnOnIncompleteBootstrapAudit(dir, cwd);
    }
    console.log(
      `audit-lockfiles: auditing ${dir} (--audit-level=${auditLevel})`,
    );
    const result = spawnSync(
      command,
      [...prefixArgs, 'audit', `--audit-level=${auditLevel}`],
      {
        cwd,
        stdio: 'inherit',
      },
    );
    if (result.error) {
      console.error(
        `audit-lockfiles: failed to invoke npm audit in ${dir}: ${result.error.message}`,
      );
      failures.push(dir);
    } else if (result.status !== 0) {
      failures.push(dir);
    }
  }

  if (failures.length > 0) {
    console.error(
      `audit-lockfiles: npm audit failed for ${failures.length} directory(s): ${failures.join(', ')}`,
    );
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    console.error(
      `audit-lockfiles: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
