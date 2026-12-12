import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {
  dirname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  win32,
} from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const NODE_VERSION = '24.21.0';
export const NPM_VERSION = '11.19.0';
export const LINUX_X64_MUSL_ARTIFACT = Object.freeze({
  url: 'https://nodejs.org/dist/v24.21.0/node-v24.21.0-linux-x64-musl.tar.gz',
  sha256: '3d63405fc65a0d2d2976c1f0bc2fd27bb0bd07212469e705aac3f03ae5ab4c9c',
  topFolder: 'node-v24.21.0-linux-x64-musl',
});

const appwriteDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(appwriteDirectory, '../..');
const SHA512_INTEGRITY_PATTERN = /^sha512-[A-Za-z0-9+/]{86}==$/;

function requiredAbsolutePath(value, name) {
  if (!value || !isAbsolute(value)) {
    throw new Error(`${name} must be an absolute path`);
  }
  return value;
}

export function resolvePinnedPaths(env = process.env) {
  if (env.APPWRITE_NODE_VERSION && env.APPWRITE_NODE_VERSION !== NODE_VERSION) {
    throw new Error(
      `APPWRITE_NODE_VERSION must be ${NODE_VERSION}, not ${env.APPWRITE_NODE_VERSION}`,
    );
  }
  if (env.APPWRITE_NPM_VERSION && env.APPWRITE_NPM_VERSION !== NPM_VERSION) {
    throw new Error(
      `APPWRITE_NPM_VERSION must be ${NPM_VERSION}, not ${env.APPWRITE_NPM_VERSION}`,
    );
  }

  return {
    nodePath: requiredAbsolutePath(
      env.APPWRITE_PINNED_NODE,
      'APPWRITE_PINNED_NODE',
    ),
    npmCliPath: requiredAbsolutePath(
      env.APPWRITE_PINNED_NPM_CLI,
      'APPWRITE_PINNED_NPM_CLI',
    ),
  };
}

function platformDetails(platform, arch) {
  const details = {
    'win32/x64': {
      packageName: 'node-win-x64',
      binaryName: 'node.exe',
      lockDirectoryName: 'win32-x64',
    },
    'linux/x64': {
      binaryName: 'node',
      lockDirectoryName: 'linux-x64',
    },
  }[`${platform}/${arch}`];
  if (platform === 'linux' && arch === 'arm64') {
    throw new Error(
      'Unsupported Node bootstrap platform/architecture: linux/arm64 has no exact official musl artifact',
    );
  }
  if (!details) {
    throw new Error(
      `Unsupported Node bootstrap platform/architecture: ${platform}/${arch}`,
    );
  }
  return details;
}

function expectedBootstrapDependencies(platform, arch) {
  const { packageName } = platformDetails(platform, arch);
  return packageName
    ? { [packageName]: NODE_VERSION, npm: NPM_VERSION }
    : { npm: NPM_VERSION };
}

function assertExactDependencies(actual, expected, label) {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
    throw new Error(`${label} must declare dependencies`);
  }
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  if (
    actualKeys.length !== expectedKeys.length ||
    actualKeys.some((key, index) => key !== expectedKeys[index])
  ) {
    throw new Error(
      `${label} dependencies mismatch: expected ${expectedKeys.join(', ')}, got ${actualKeys.join(', ') || '(none)'}`,
    );
  }
  for (const [name, expectedVersion] of Object.entries(expected)) {
    if (actual[name] !== expectedVersion) {
      throw new Error(
        `${label} version mismatch for ${name}: expected ${expectedVersion}, got ${actual[name]}`,
      );
    }
  }
}

export function validateBootstrapLockfile(
  lockDirectory,
  platform = process.platform,
  arch = process.arch,
) {
  const expectedDependencies = expectedBootstrapDependencies(platform, arch);
  const manifest = JSON.parse(
    readFileSync(join(lockDirectory, 'package.json'), 'utf8'),
  );
  const lockfile = JSON.parse(
    readFileSync(join(lockDirectory, 'package-lock.json'), 'utf8'),
  );

  if (
    manifest.optionalDependencies &&
    Object.keys(manifest.optionalDependencies).length > 0
  ) {
    throw new Error(
      'Bootstrap package.json must declare packages under dependencies, not optionalDependencies',
    );
  }
  assertExactDependencies(
    manifest.dependencies,
    expectedDependencies,
    'Bootstrap package.json',
  );

  if (
    lockfile.lockfileVersion !== 3 ||
    !lockfile.packages ||
    typeof lockfile.packages !== 'object' ||
    Array.isArray(lockfile.packages)
  ) {
    throw new Error(
      'Bootstrap package-lock.json must be lockfileVersion 3 with a packages map',
    );
  }

  const rootEntry = lockfile.packages[''];
  if (!rootEntry || typeof rootEntry !== 'object') {
    throw new Error(
      'Bootstrap package-lock.json is missing the root package entry',
    );
  }
  if (
    rootEntry.optionalDependencies &&
    Object.keys(rootEntry.optionalDependencies).length > 0
  ) {
    throw new Error(
      'Bootstrap package-lock.json must declare packages under dependencies, not optionalDependencies',
    );
  }
  assertExactDependencies(
    rootEntry.dependencies,
    expectedDependencies,
    'Bootstrap package-lock.json root',
  );

  const packageEntries = Object.entries(lockfile.packages).filter(
    ([entryPath]) => entryPath !== '',
  );
  if (packageEntries.length === 0) {
    throw new Error('Bootstrap package-lock.json contains no package entries');
  }

  for (const [entryPath, entry] of packageEntries) {
    if (!entry || typeof entry !== 'object') {
      throw new Error(
        `Bootstrap package-lock.json entry ${entryPath} must be an object`,
      );
    }
    if (entry.optional) {
      throw new Error(
        `Bootstrap package-lock.json entry ${entryPath} must not be optional`,
      );
    }
    if (
      typeof entry.integrity !== 'string' ||
      !SHA512_INTEGRITY_PATTERN.test(entry.integrity)
    ) {
      throw new Error(
        `Bootstrap package-lock.json entry ${entryPath} is missing a valid sha512 integrity hash`,
      );
    }
  }

  for (const [name, expectedVersion] of Object.entries(expectedDependencies)) {
    const entryPath = `node_modules/${name}`;
    const entry = lockfile.packages[entryPath];
    if (!entry) {
      throw new Error(
        `Bootstrap package-lock.json is missing package entry ${entryPath}`,
      );
    }
    if (entry.version !== expectedVersion) {
      throw new Error(
        `Bootstrap package-lock.json version mismatch for ${name}: expected ${expectedVersion}, got ${entry.version}`,
      );
    }
  }

  return { manifest, lockfile };
}

export function resolveToolchainPaths(
  nodePath,
  npmCliPath,
  pathValue,
  platform,
) {
  const pathApi = platform === 'win32' ? win32 : posix;
  const npmPackageDirectory = pathApi.dirname(
    pathApi.dirname(pathApi.dirname(npmCliPath)),
  );
  const npmWrapperDirectory = pathApi.join(npmPackageDirectory, '.bin');
  const nodeBinDirectory = pathApi.dirname(nodePath);
  return [npmWrapperDirectory, nodeBinDirectory, pathValue ?? '']
    .filter(Boolean)
    .join(platform === 'win32' ? ';' : ':');
}

export function bootstrapInstallSpec(
  platform = process.platform,
  arch = process.arch,
  prefix = toolchainPrefix(),
) {
  const { packageName, binaryName, lockDirectoryName } = platformDetails(
    platform,
    arch,
  );
  const pathApi = platform === 'win32' ? win32 : posix;
  const nodeDirectory = packageName
    ? pathApi.join(prefix, 'node_modules', packageName, 'bin')
    : pathApi.join(prefix, LINUX_X64_MUSL_ARTIFACT.topFolder, 'bin');
  return {
    packages: [
      ...(packageName ? [`${packageName}@${NODE_VERSION}`] : []),
      `npm@${NPM_VERSION}`,
    ],
    lockDirectory: resolve(
      appwriteDirectory,
      'toolchain-lock',
      lockDirectoryName,
    ),
    npmArgs: [
      'ci',
      '--prefix',
      prefix,
      '--ignore-scripts',
      '--no-fund',
      '--no-audit',
    ],
    nodePath: pathApi.join(nodeDirectory, binaryName),
    npmCliPath: pathApi.join(
      prefix,
      'node_modules',
      'npm',
      'bin',
      'npm-cli.js',
    ),
  };
}

function runTarArchive(phase, archivePath, prefix) {
  if (phase === 'list') {
    return execFileSync('tar', ['-tzf', archivePath], { encoding: 'utf8' })
      .split(/\r?\n/)
      .filter(Boolean);
  }
  execFileSync('tar', ['-xzf', archivePath, '-C', prefix], {
    stdio: 'ignore',
  });
}

export function assertSafeArchiveEntries(entries, topFolder) {
  const expectedPrefix = `${topFolder}/`;
  for (const entry of entries) {
    const normalized = entry.replaceAll('\\', '/');
    if (
      normalized.startsWith('/') ||
      normalized.includes('\0') ||
      !normalized.startsWith(expectedPrefix) ||
      normalized.split('/').includes('..')
    ) {
      throw new Error(`Unsafe archive entry: ${entry}`);
    }
  }
}

/**
 * @param {{
 *   prefix: string,
 *   fetchImpl?: typeof fetch,
 *   artifact?: { url: string, sha256: string, topFolder: string },
 *   runTar?: (phase: string, archivePath: string, prefix: string) => string[] | undefined,
 * }} options
 */
export async function downloadAndExtractLinuxMuslNode({
  prefix,
  fetchImpl = fetch,
  artifact = LINUX_X64_MUSL_ARTIFACT,
  runTar = runTarArchive,
}) {
  const response = await fetchImpl(artifact.url);
  if (!response.ok) {
    throw new Error(
      `Failed to download pinned Node artifact: ${response.status}`,
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const actualHash = createHash('sha256').update(bytes).digest('hex');
  if (actualHash !== artifact.sha256) {
    throw new Error(
      `Node artifact checksum mismatch: expected ${artifact.sha256}, got ${actualHash}`,
    );
  }

  mkdirSync(prefix, { recursive: true });
  const archivePath = join(prefix, `${artifact.topFolder}.tar.gz`);
  writeFileSync(archivePath, bytes);
  const entries = runTar('list', archivePath, prefix);
  assertSafeArchiveEntries(entries, artifact.topFolder);
  runTar('extract', archivePath, prefix);
  return join(prefix, artifact.topFolder);
}

function hostNpmCliPath() {
  const configured = process.env.npm_execpath;
  if (configured && isAbsolute(configured)) return configured;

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
  if (!candidate) {
    throw new Error(
      'Could not locate the host npm CLI; set APPWRITE_HOST_NPM to an absolute npm-cli.js path',
    );
  }
  return resolve(candidate);
}

function toolchainPrefix() {
  const prefix = resolve(
    process.env.APPWRITE_TOOLCHAIN_PREFIX ??
      join(tmpdir(), `intermed-node-${NODE_VERSION}-npm-${NPM_VERSION}`),
  );
  const relativePrefix = relative(repositoryRoot, prefix);
  const parentPrefix = `..${process.platform === 'win32' ? '\\' : '/'}`;
  const isOutsideRepository =
    relativePrefix === '..' ||
    relativePrefix.startsWith(parentPrefix) ||
    isAbsolute(relativePrefix);
  if (!isOutsideRepository) {
    throw new Error('APPWRITE_TOOLCHAIN_PREFIX must be outside the repository');
  }
  return prefix;
}

/**
 * @param {{
 *   platform?: NodeJS.Platform,
 *   arch?: string,
 *   prefix?: string,
 *   hostNode?: string,
 *   hostNpm?: string,
 *   lockDirectory?: string,
 *   spawn?: (
 *     command: string,
 *     args: string[],
 *     options: { cwd: string, env: NodeJS.ProcessEnv, stdio: 'inherit' },
 *   ) => { status: number | null },
 *   downloadLinuxNode?: (options: { prefix: string }) => Promise<string>,
 * }} [options]
 */
export async function bootstrapToolchain({
  platform = process.platform,
  arch = process.arch,
  prefix = toolchainPrefix(),
  hostNode = process.execPath,
  hostNpm = process.env.APPWRITE_HOST_NPM
    ? requiredAbsolutePath(process.env.APPWRITE_HOST_NPM, 'APPWRITE_HOST_NPM')
    : hostNpmCliPath(),
  lockDirectory,
  spawn = spawnSync,
  downloadLinuxNode = downloadAndExtractLinuxMuslNode,
} = {}) {
  const spec = bootstrapInstallSpec(platform, arch, prefix);
  const resolvedLockDirectory = lockDirectory ?? spec.lockDirectory;
  validateBootstrapLockfile(resolvedLockDirectory, platform, arch);

  mkdirSync(prefix, { recursive: true });
  copyFileSync(
    join(resolvedLockDirectory, 'package.json'),
    join(prefix, 'package.json'),
  );
  copyFileSync(
    join(resolvedLockDirectory, 'package-lock.json'),
    join(prefix, 'package-lock.json'),
  );

  let nodePath = spec.nodePath;
  if (platform === 'linux') {
    const extractedDirectory = await downloadLinuxNode({
      prefix,
    });
    nodePath = join(extractedDirectory, 'bin', 'node');
  }
  const result = spawn(hostNode, [hostNpm, ...spec.npmArgs], {
    cwd: prefix,
    env: {
      ...process.env,
      NPM_CONFIG_FUND: 'false',
      NPM_CONFIG_AUDIT: 'false',
    },
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(
      `Host npm failed to install the pinned toolchain (${result.status})`,
    );
  }

  return { nodePath, npmCliPath: spec.npmCliPath };
}

async function resolveToolchain() {
  const injected =
    process.env.APPWRITE_PINNED_NODE || process.env.APPWRITE_PINNED_NPM_CLI;
  return injected ? resolvePinnedPaths() : bootstrapToolchain();
}

function verifyVersions(nodePath, npmCliPath) {
  const nodeVersion = execFileSync(nodePath, ['--version'], {
    encoding: 'utf8',
  }).trim();
  const npmVersion = execFileSync(nodePath, [npmCliPath, '--version'], {
    encoding: 'utf8',
  }).trim();
  if (nodeVersion !== `v${NODE_VERSION}` || npmVersion !== NPM_VERSION) {
    throw new Error(
      `Pinned toolchain mismatch: node ${nodeVersion}, npm ${npmVersion}; expected node v${NODE_VERSION}, npm ${NPM_VERSION}`,
    );
  }
  return { nodeVersion, npmVersion };
}

async function run() {
  const command = process.argv[2];
  if (command !== 'install' && command !== 'build') {
    throw new Error(
      'Usage: node infra/appwrite/pinned-toolchain.mjs <install|build>',
    );
  }

  const { nodePath, npmCliPath } = await resolveToolchain();
  const versions = verifyVersions(nodePath, npmCliPath);
  const args =
    command === 'install'
      ? [npmCliPath, 'ci', '--no-fund']
      : [npmCliPath, 'run', 'build', '--workspace', '@intermed/web'];
  const result = spawnSync(nodePath, args, {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      PATH: resolveToolchainPaths(
        nodePath,
        npmCliPath,
        process.env.PATH,
        process.platform,
      ),
      NPM_CONFIG_FUND: 'false',
    },
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`Pinned ${command} command failed (${result.status})`);
  }
  console.log(
    `Pinned ${command} succeeded with Node ${versions.nodeVersion} and npm ${versions.npmVersion}`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
