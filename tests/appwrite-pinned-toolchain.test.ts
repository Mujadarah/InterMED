import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LINUX_X64_MUSL_ARTIFACT,
  NODE_VERSION,
  NPM_VERSION,
  assertSafeArchiveEntries,
  bootstrapInstallSpec,
  bootstrapToolchain,
  downloadAndExtractLinuxMuslNode,
  resolvePinnedPaths,
  resolveToolchainPaths,
  validateBootstrapLockfile,
} from '../infra/appwrite/pinned-toolchain.mjs';

const fixtureNodePath = join(tmpdir(), 'intermed-toolchain', 'node');
const fixtureNpmCliPath = join(
  tmpdir(),
  'intermed-toolchain',
  'npm',
  'bin',
  'npm-cli.js',
);

describe('Appwrite pinned toolchain launcher', () => {
  it('accepts absolute injected node and npm paths', () => {
    expect(
      resolvePinnedPaths({
        APPWRITE_PINNED_NODE: fixtureNodePath,
        APPWRITE_PINNED_NPM_CLI: fixtureNpmCliPath,
      }),
    ).toEqual({
      nodePath: fixtureNodePath,
      npmCliPath: fixtureNpmCliPath,
    });
  });

  it('rejects a relative path so PATH cannot select the toolchain', () => {
    expect(() =>
      resolvePinnedPaths({
        APPWRITE_PINNED_NODE: 'node',
        APPWRITE_PINNED_NPM_CLI: fixtureNpmCliPath,
      }),
    ).toThrow(/absolute/i);
  });

  it('rejects a requested version that is not the declared engine', () => {
    expect(() =>
      resolvePinnedPaths({
        APPWRITE_PINNED_NODE: fixtureNodePath,
        APPWRITE_PINNED_NPM_CLI: fixtureNpmCliPath,
        APPWRITE_NODE_VERSION: '22.23.2',
      }),
    ).toThrow(/24\.21\.0/);
  });

  it('bootstraps the direct Windows Node binary package via lockfile-verified npm ci without lifecycle hooks', () => {
    const spec = bootstrapInstallSpec('win32', 'x64');
    expect(spec).toEqual({
      packages: [`node-win-x64@${NODE_VERSION}`, `npm@${NPM_VERSION}`],
      lockDirectory: expect.stringMatching(
        /infra[\\/]appwrite[\\/]toolchain-lock[\\/]win32-x64$/,
      ),
      npmArgs: [
        'ci',
        '--prefix',
        expect.any(String),
        '--ignore-scripts',
        '--no-fund',
        '--no-audit',
      ],
      nodePath: expect.stringMatching(
        /node_modules[\\/]node-win-x64[\\/]bin[\\/]node\.exe$/,
      ),
      npmCliPath: expect.stringMatching(
        /node_modules[\\/]npm[\\/]bin[\\/]npm-cli\.js$/,
      ),
    });
    expect(spec.npmArgs).not.toContain('--package-lock=false');
  });

  it('pins the official Node musl artifact and lockfile-verified npm ci for Linux x64', () => {
    expect(LINUX_X64_MUSL_ARTIFACT).toEqual({
      url: 'https://nodejs.org/dist/v24.21.0/node-v24.21.0-linux-x64-musl.tar.gz',
      sha256:
        '3d63405fc65a0d2d2976c1f0bc2fd27bb0bd07212469e705aac3f03ae5ab4c9c',
      topFolder: 'node-v24.21.0-linux-x64-musl',
    });
    const spec = bootstrapInstallSpec('linux', 'x64');
    expect(spec.packages).toEqual([`npm@${NPM_VERSION}`]);
    expect(spec.lockDirectory).toMatch(
      /infra[\\/]appwrite[\\/]toolchain-lock[\\/]linux-x64$/,
    );
    expect(spec.npmArgs).toEqual([
      'ci',
      '--prefix',
      expect.any(String),
      '--ignore-scripts',
      '--no-fund',
      '--no-audit',
    ]);
    expect(spec.npmArgs).not.toContain('--package-lock=false');
    expect(spec.nodePath).toMatch(
      /node-v24\.21\.0-linux-x64-musl[/\\]bin[/\\]node$/,
    );
  });

  it('validates committed linux-x64 and win32-x64 lockfiles with sha512 hashes under dependencies', () => {
    for (const [platform, arch, expectedDeps] of [
      ['linux', 'x64', { npm: NPM_VERSION }],
      ['win32', 'x64', { 'node-win-x64': NODE_VERSION, npm: NPM_VERSION }],
    ] as const) {
      const spec = bootstrapInstallSpec(platform, arch);
      const { manifest, lockfile } = validateBootstrapLockfile(
        spec.lockDirectory,
        platform,
        arch,
      );
      expect(manifest.dependencies).toEqual(expectedDeps);
      expect(manifest.optionalDependencies).toBeUndefined();
      expect(lockfile.lockfileVersion).toBe(3);
      for (const [entryPath, entry] of Object.entries(lockfile.packages)) {
        if (entryPath === '') continue;
        expect(
          (entry as { integrity?: string }).integrity,
          `${platform}/${arch} ${entryPath}`,
        ).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
        expect((entry as { optional?: boolean }).optional).toBeUndefined();
      }
    }
  });

  it('rejects a bootstrap lockfile with a missing integrity hash', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'intermed-lock-missing-'));
    try {
      const sourceDir = bootstrapInstallSpec('linux', 'x64').lockDirectory;
      copyFileSync(
        join(sourceDir, 'package.json'),
        join(tempDir, 'package.json'),
      );
      const lockfile = JSON.parse(
        readFileSync(join(sourceDir, 'package-lock.json'), 'utf8'),
      );
      delete lockfile.packages['node_modules/npm'].integrity;
      writeFileSync(
        join(tempDir, 'package-lock.json'),
        JSON.stringify(lockfile, null, 2),
      );

      expect(() => validateBootstrapLockfile(tempDir, 'linux', 'x64')).toThrow(
        /sha512 integrity hash/i,
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects a bootstrap lockfile with a tampered or non-sha512 integrity hash', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'intermed-lock-tampered-'));
    try {
      const sourceDir = bootstrapInstallSpec('win32', 'x64').lockDirectory;
      copyFileSync(
        join(sourceDir, 'package.json'),
        join(tempDir, 'package.json'),
      );
      const lockfile = JSON.parse(
        readFileSync(join(sourceDir, 'package-lock.json'), 'utf8'),
      );

      lockfile.packages['node_modules/node-win-x64'].integrity =
        'sha1-tamperedhash==';
      writeFileSync(
        join(tempDir, 'package-lock.json'),
        JSON.stringify(lockfile, null, 2),
      );
      expect(() => validateBootstrapLockfile(tempDir, 'win32', 'x64')).toThrow(
        /sha512 integrity hash/i,
      );

      lockfile.packages['node_modules/node-win-x64'].integrity =
        'sha512-tampered';
      writeFileSync(
        join(tempDir, 'package-lock.json'),
        JSON.stringify(lockfile, null, 2),
      );
      expect(() => validateBootstrapLockfile(tempDir, 'win32', 'x64')).toThrow(
        /sha512 integrity hash/i,
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects bootstrap lockfiles when NODE_VERSION or NPM_VERSION drifts', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'intermed-lock-drift-'));
    try {
      const sourceDir = bootstrapInstallSpec('win32', 'x64').lockDirectory;
      const manifest = JSON.parse(
        readFileSync(join(sourceDir, 'package.json'), 'utf8'),
      );
      const lockfile = JSON.parse(
        readFileSync(join(sourceDir, 'package-lock.json'), 'utf8'),
      );

      writeFileSync(
        join(tempDir, 'package.json'),
        JSON.stringify(manifest, null, 2),
      );
      lockfile.packages['node_modules/node-win-x64'].version = '24.20.0';
      writeFileSync(
        join(tempDir, 'package-lock.json'),
        JSON.stringify(lockfile, null, 2),
      );
      expect(() => validateBootstrapLockfile(tempDir, 'win32', 'x64')).toThrow(
        /version mismatch.*node-win-x64/i,
      );

      lockfile.packages['node_modules/node-win-x64'].version = NODE_VERSION;
      lockfile.packages['node_modules/npm'].version = '11.18.0';
      writeFileSync(
        join(tempDir, 'package-lock.json'),
        JSON.stringify(lockfile, null, 2),
      );
      expect(() => validateBootstrapLockfile(tempDir, 'win32', 'x64')).toThrow(
        /version mismatch.*npm/i,
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects bootstrap packages declared in optionalDependencies', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'intermed-lock-optional-'));
    try {
      const sourceDir = bootstrapInstallSpec('win32', 'x64').lockDirectory;
      const manifest = JSON.parse(
        readFileSync(join(sourceDir, 'package.json'), 'utf8'),
      );
      manifest.optionalDependencies = {
        'node-win-x64': manifest.dependencies['node-win-x64'],
      };
      delete manifest.dependencies['node-win-x64'];
      writeFileSync(
        join(tempDir, 'package.json'),
        JSON.stringify(manifest, null, 2),
      );
      copyFileSync(
        join(sourceDir, 'package-lock.json'),
        join(tempDir, 'package-lock.json'),
      );

      expect(() => validateBootstrapLockfile(tempDir, 'win32', 'x64')).toThrow(
        /optionalDependencies/i,
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('copies platform lockfiles into the temporary prefix and runs npm ci with cwd set to prefix', async () => {
    const tempPrefix = mkdtempSync(join(tmpdir(), 'intermed-bootstrap-exec-'));
    try {
      const spawnCalls: Array<{
        command: string;
        args: string[];
        options: { cwd?: string };
      }> = [];
      const result = await bootstrapToolchain({
        platform: 'win32',
        arch: 'x64',
        prefix: tempPrefix,
        hostNode: fixtureNodePath,
        hostNpm: fixtureNpmCliPath,
        spawn: (command: string, args: string[], options: { cwd?: string }) => {
          spawnCalls.push({ command, args, options });
          return { status: 0 };
        },
      });

      expect(existsSync(join(tempPrefix, 'package.json'))).toBe(true);
      expect(existsSync(join(tempPrefix, 'package-lock.json'))).toBe(true);
      expect(spawnCalls).toHaveLength(1);
      const [call] = spawnCalls;
      expect(call).toEqual({
        command: fixtureNodePath,
        args: [
          fixtureNpmCliPath,
          'ci',
          '--prefix',
          tempPrefix,
          '--ignore-scripts',
          '--no-fund',
          '--no-audit',
        ],
        options: expect.objectContaining({ cwd: tempPrefix }),
      });
      expect(result.npmCliPath).toMatch(
        /node_modules[\\/]npm[\\/]bin[\\/]npm-cli\.js$/,
      );
    } finally {
      rmSync(tempPrefix, { recursive: true, force: true });
    }
  });

  it('aborts bootstrap before invoking host npm when lockfile validation fails', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'intermed-bootstrap-badlock-'));
    const tempPrefix = mkdtempSync(
      join(tmpdir(), 'intermed-bootstrap-prefix-'),
    );
    try {
      const sourceDir = bootstrapInstallSpec('linux', 'x64').lockDirectory;
      copyFileSync(
        join(sourceDir, 'package.json'),
        join(tempDir, 'package.json'),
      );
      const lockfile = JSON.parse(
        readFileSync(join(sourceDir, 'package-lock.json'), 'utf8'),
      );
      delete lockfile.packages['node_modules/npm'].integrity;
      writeFileSync(
        join(tempDir, 'package-lock.json'),
        JSON.stringify(lockfile, null, 2),
      );

      let spawnCalled = false;
      let downloadCalled = false;
      await expect(
        bootstrapToolchain({
          platform: 'linux',
          arch: 'x64',
          prefix: tempPrefix,
          hostNode: fixtureNodePath,
          hostNpm: fixtureNpmCliPath,
          lockDirectory: tempDir,
          spawn: () => {
            spawnCalled = true;
            return { status: 0 };
          },
          downloadLinuxNode: async () => {
            downloadCalled = true;
            return join(tempPrefix, LINUX_X64_MUSL_ARTIFACT.topFolder);
          },
        }),
      ).rejects.toThrow(/sha512 integrity hash/i);
      expect(spawnCalled).toBe(false);
      expect(downloadCalled).toBe(false);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      rmSync(tempPrefix, { recursive: true, force: true });
    }
  });

  it('rejects a prefix in the repository whose relative path starts with two dots', () => {
    const originalPrefix = process.env.APPWRITE_TOOLCHAIN_PREFIX;
    process.env.APPWRITE_TOOLCHAIN_PREFIX = resolve(
      process.cwd(),
      '..m3-prefix-probe',
    );

    try {
      expect(() => bootstrapInstallSpec('win32', 'x64')).toThrow(
        /outside the repository/i,
      );
    } finally {
      if (originalPrefix === undefined) {
        delete process.env.APPWRITE_TOOLCHAIN_PREFIX;
      } else {
        process.env.APPWRITE_TOOLCHAIN_PREFIX = originalPrefix;
      }
    }
  });

  it('allows a prefix in an outside sibling directory and restores the environment', () => {
    const originalPrefix = process.env.APPWRITE_TOOLCHAIN_PREFIX;
    process.env.APPWRITE_TOOLCHAIN_PREFIX = resolve(
      process.cwd(),
      '..',
      'm3-prefix-probe',
    );

    try {
      expect(() => bootstrapInstallSpec('win32', 'x64')).not.toThrow();
    } finally {
      if (originalPrefix === undefined) {
        delete process.env.APPWRITE_TOOLCHAIN_PREFIX;
      } else {
        process.env.APPWRITE_TOOLCHAIN_PREFIX = originalPrefix;
      }
    }

    expect(process.env.APPWRITE_TOOLCHAIN_PREFIX).toBe(originalPrefix);
  });

  it('refuses Linux arm64 without an exact verified official musl artifact', () => {
    expect(() => bootstrapInstallSpec('linux', 'arm64')).toThrow(
      /linux\/arm64.*musl.*artifact/i,
    );
  });

  it('rejects unsafe archive entries before extraction', () => {
    expect(() =>
      assertSafeArchiveEntries(
        [
          'node-v24.21.0-linux-x64-musl/bin/node',
          'node-v24.21.0-linux-x64-musl/../../outside',
        ],
        LINUX_X64_MUSL_ARTIFACT.topFolder,
      ),
    ).toThrow(/unsafe archive entry/i);
  });

  it('verifies the downloaded checksum before listing or extracting', async () => {
    const events: unknown[][] = [];
    const archive = new TextEncoder().encode('verified archive');
    await expect(
      downloadAndExtractLinuxMuslNode({
        prefix: 'C:\\outside\\toolchain',
        fetchImpl: async () => new Response(archive),
        artifact: Object.assign({}, LINUX_X64_MUSL_ARTIFACT, {
          sha256: 'wrong',
        }),
        runTar: (...args) => {
          events.push(args);
          return [];
        },
      }),
    ).rejects.toThrow(/checksum mismatch/i);
    expect(events).toEqual([]);
  });

  it('refuses unsupported platform and architecture combinations explicitly', () => {
    expect(() => bootstrapInstallSpec('darwin', 'x64')).toThrow(
      /unsupported.*darwin\/x64/i,
    );
  });

  it('uses the pinned npm wrapper directory before the host PATH', () => {
    const paths = resolveToolchainPaths(
      'C:\\toolchain\\node_modules\\node-win-x64\\bin\\node.exe',
      'C:\\toolchain\\node_modules\\npm\\bin\\npm-cli.js',
      'C:\\host\\node_modules\\.bin;C:\\host',
      'win32',
    );
    expect(paths).toBe(
      'C:\\toolchain\\node_modules\\.bin;C:\\toolchain\\node_modules\\node-win-x64\\bin;C:\\host\\node_modules\\.bin;C:\\host',
    );
  });
});
