import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  discoverLockfileDirectories,
  normalizeDependabotDirectory,
  parseAuditArgs,
  parseDependabotNpmDirectories,
  verifyDependabotCoverage,
} from '../scripts/audit-lockfiles.mjs';
import { readTextFile, repositoryRoot } from './support/appwrite-config';

const auditScript = resolve(repositoryRoot, 'scripts/audit-lockfiles.mjs');
const temporaryDirectories: string[] = [];

async function createTempRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'intermed-lockfile-audit-'));
  temporaryDirectories.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('dynamic lockfile discovery and Dependabot coverage', () => {
  it('discovers the root lockfile, importer package lockfile, and Appwrite toolchain-lock directories', () => {
    const discovered = discoverLockfileDirectories(repositoryRoot);
    expect(discovered).toEqual([
      '/',
      '/infra/appwrite/functions/import-anmdmr',
      '/infra/appwrite/toolchain-lock/linux-x64',
      '/infra/appwrite/toolchain-lock/win32-x64',
    ]);
  });

  it('verifies .github/dependabot.yml monitors every discovered npm lockfile directory', () => {
    const coverage = verifyDependabotCoverage(repositoryRoot);
    expect(coverage.missing).toEqual([]);
    expect(coverage.monitored).toEqual(
      expect.arrayContaining(coverage.discovered),
    );
  });

  it('fails with the unmonitored directory path when a fixture package-lock.json is outside dependabot.yml', async () => {
    const repo = await createTempRepo();
    await mkdir(join(repo, '.github'), { recursive: true });
    await mkdir(join(repo, 'scripts', 'unmonitored-tool'), { recursive: true });
    await mkdir(join(repo, 'node_modules', 'ignored-pkg'), { recursive: true });

    await writeFile(join(repo, 'package-lock.json'), '{}\n');
    await writeFile(
      join(repo, 'scripts', 'unmonitored-tool', 'package-lock.json'),
      '{}\n',
    );
    await writeFile(
      join(repo, 'node_modules', 'ignored-pkg', 'package-lock.json'),
      '{}\n',
    );
    await writeFile(
      join(repo, '.github', 'dependabot.yml'),
      [
        'version: 2',
        'updates:',
        '  - package-ecosystem: npm',
        '    directory: /',
        '    schedule:',
        '      interval: weekly',
        '  - package-ecosystem: github-actions',
        '    directory: /scripts/unmonitored-tool',
        '    schedule:',
        '      interval: weekly',
        '',
      ].join('\n'),
    );

    const coverage = verifyDependabotCoverage(repo);
    expect(coverage.discovered).toEqual(['/', '/scripts/unmonitored-tool']);
    expect(coverage.monitored).toEqual(['/']);
    expect(coverage.missing).toEqual(['/scripts/unmonitored-tool']);

    const cli = spawnSync(
      process.execPath,
      [auditScript, '--check-dependabot-only', `--root=${repo}`],
      { encoding: 'utf8' },
    );
    expect(cli.status).toBe(1);
    expect(cli.stderr).toContain('/scripts/unmonitored-tool');
  });

  it('warns when a bootstrap lock omits bundled npm dependencies without masking audit failures', async () => {
    const repo = await createTempRepo();
    const linux = 'infra/appwrite/toolchain-lock/linux-x64';
    const windows = 'infra/appwrite/toolchain-lock/win32-x64';
    await mkdir(join(repo, '.github'), { recursive: true });
    await writeFile(
      join(repo, '.github', 'dependabot.yml'),
      [
        'version: 2',
        'updates:',
        '  - package-ecosystem: npm',
        '    directories:',
        `      - /${linux}`,
        `      - /${windows}`,
      ].join('\n'),
    );
    for (const dir of [linux, windows]) {
      await mkdir(join(repo, dir), { recursive: true });
      await writeFile(
        join(repo, dir, 'package-lock.json'),
        JSON.stringify({
          packages: {
            '': { dependencies: { npm: '11.19.0' } },
            'node_modules/npm': {
              version: '11.19.0',
              bundleDependencies: ['tar', 'glob'],
            },
            'node_modules/npm/node_modules/tar': {
              version: '1.0.0',
              inBundle: true,
            },
            ...(dir === windows
              ? {
                  'node_modules/npm/node_modules/glob': {
                    version: '1.0.0',
                    inBundle: true,
                  },
                }
              : {}),
          },
        }),
      );
    }
    const stub = join(repo, 'npm-audit-stub.mjs');
    await writeFile(
      stub,
      [
        "if (process.argv.slice(2).join(' ') !== 'audit --audit-level=high') process.exit(20);",
        "if (process.cwd().endsWith('win32-x64') && process.env.FIXTURE_AUDIT_FAIL === 'true') process.exit(21);",
        "console.log('fixture npm audit ran');",
      ].join('\n'),
    );
    const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
    const run = (fail: boolean) =>
      spawnSync(
        process.execPath,
        [auditScript, `--root=${repo}`, '--audit-level=high'],
        {
          encoding: 'utf8',
          env: {
            // Windows resolves environment keys case-insensitively. Do not
            // inherit a runner's npm executable or user/registry configuration.
            ...(systemRoot ? { SystemRoot: systemRoot } : {}),
            GITHUB_ACTIONS: 'true',
            npm_execpath: stub,
            FIXTURE_AUDIT_FAIL: String(fail),
          },
        },
      );
    const pass = run(false);
    expect(pass.status, pass.error?.message ?? pass.stderr).toBe(0);
    expect(pass.stdout).toContain(
      `::warning title=Incomplete npm audit coverage::/${linux}`,
    );
    expect(pass.stdout).not.toContain(
      `::warning title=Incomplete npm audit coverage::/${windows}`,
    );
    expect(pass.stdout.match(/fixture npm audit ran/g)).toHaveLength(2);

    const fail = run(true);
    expect(fail.status).toBe(1);
    expect(fail.stderr).toContain(
      `npm audit failed for 1 directory(s): /${windows}`,
    );
  });

  it('parses directory and directories forms while ignoring non-npm ecosystems', () => {
    const yaml = [
      'version: 2',
      'updates:',
      '  - package-ecosystem: "npm"',
      '    directory: "/"',
      '  - package-ecosystem: npm',
      '    directories:',
      "      - '/infra/tool-a/'",
      '      - infra/tool-b',
      '  - package-ecosystem: github-actions',
      '    directory: /ignored-actions',
      '',
    ].join('\n');

    expect(parseDependabotNpmDirectories(yaml)).toEqual([
      '/',
      '/infra/tool-a',
      '/infra/tool-b',
    ]);
    expect(
      normalizeDependabotDirectory('infra\\appwrite\\toolchain-lock\\'),
    ).toBe('/infra/appwrite/toolchain-lock');
  });

  it('validates CLI audit-level arguments', () => {
    expect(parseAuditArgs(['--audit-level=high']).auditLevel).toBe('high');
    expect(parseAuditArgs(['--audit-level', 'low']).auditLevel).toBe('low');
    expect(() => parseAuditArgs(['--audit-level=invalid'])).toThrow(
      /Unsupported --audit-level/i,
    );
  });

  it('wires audit:lockfiles into package.json and data-checks.yml', async () => {
    const manifest = JSON.parse(await readTextFile('package.json')) as {
      scripts: Record<string, string>;
    };
    expect(manifest.scripts['audit:lockfiles']).toBe(
      'node scripts/audit-lockfiles.mjs',
    );
    expect(manifest.scripts['check:fast']).toContain(
      'npm run audit:lockfiles -- --audit-level=low',
    );

    const workflow = await readTextFile('.github/workflows/data-checks.yml');
    expect(workflow).toContain(
      'run: npm run audit:lockfiles -- --audit-level=high',
    );
    expect(workflow).toContain(
      'run: npm run audit:lockfiles -- --audit-level=low',
    );
    expect(workflow).not.toMatch(/run:\s*npm audit\b/);
  });
});
