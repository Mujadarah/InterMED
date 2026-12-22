import { execFileSync } from 'node:child_process';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  FIXTURE_PREFIX,
  SAFE_FIX_RULES,
  SWIFTLINT_BINARY_SHA256,
  SWIFTLINT_ZIP_SHA256,
  changedSwiftFiles,
  ensureSwiftLint,
  main,
  sha256File,
  trackedSwiftFiles,
  validateExplicitSwiftFiles,
} from '../scripts/swift-lint.mjs';

const repositoryRoot = resolve(import.meta.dirname, '..');

function execGit(args: string[]) {
  execFileSync('git', args, { cwd: repositoryRoot });
}

const cleanFixture = 'tests/fixtures/swiftlint/CleanLintFixture.swift';
const violatingFixture = 'tests/fixtures/swiftlint/ViolatingLintFixture.swift';
const onMac = process.platform === 'darwin';

const tempDirs: string[] = [];
afterAll(async () => {
  for (const dir of tempDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe('explicit file argument validation', () => {
  it('accepts a real repo-relative Swift file', () => {
    expect(validateExplicitSwiftFiles([cleanFixture], repositoryRoot)).toEqual([
      cleanFixture,
    ]);
  });

  it('rejects option-like arguments', () => {
    expect(() =>
      validateExplicitSwiftFiles(['--strict'], repositoryRoot),
    ).toThrow(/option-like/);
  });

  it('rejects non-Swift files', () => {
    expect(() =>
      validateExplicitSwiftFiles(['README.md'], repositoryRoot),
    ).toThrow(/non-Swift/);
  });

  it('rejects paths escaping the repository', () => {
    expect(() =>
      validateExplicitSwiftFiles(['../../outside.swift'], repositoryRoot),
    ).toThrow(/out-of-repository/);
    expect(() =>
      validateExplicitSwiftFiles(['/etc/passwd.swift'], repositoryRoot),
    ).toThrow(/out-of-repository/);
  });

  it('rejects missing files', () => {
    expect(() =>
      validateExplicitSwiftFiles(
        ['tests/fixtures/swiftlint/Missing.swift'],
        repositoryRoot,
      ),
    ).toThrow(/does not exist/);
  });

  it.skipIf(process.platform === 'win32')(
    'rejects symlinked files',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'swiftlint-link-'));
      tempDirs.push(dir);
      const target = join(dir, 'real.swift');
      writeFileSync(target, 'import Foundation\n');
      const link = join(
        repositoryRoot,
        'tests/fixtures/swiftlint/TempLink.swift',
      );
      try {
        symlinkSync(target, link);
        expect(() =>
          validateExplicitSwiftFiles(
            ['tests/fixtures/swiftlint/TempLink.swift'],
            repositoryRoot,
          ),
        ).toThrow(/symlink/);
      } finally {
        await rm(link, { force: true });
      }
    },
  );
});

describe('implicit file selection', () => {
  it('never selects synthetic lint fixtures', () => {
    for (const file of trackedSwiftFiles(repositoryRoot)) {
      expect(file.startsWith(FIXTURE_PREFIX)).toBe(false);
    }
  });

  it('changed-file selection uses the origin/main merge base and excludes fixtures', () => {
    const files = changedSwiftFiles('origin/main', repositoryRoot);
    for (const file of files) {
      expect(file.endsWith('.swift')).toBe(true);
      expect(file.startsWith(FIXTURE_PREFIX)).toBe(false);
    }
  });
});

describe('--fix guards', () => {
  it('refuses implicit diff selection', async () => {
    await expect(main(['--fix'], repositoryRoot)).rejects.toThrow(
      /explicitly named/,
    );
  });

  it('refuses --all', async () => {
    await expect(main(['--fix', '--all'], repositoryRoot)).rejects.toThrow(
      /explicitly named/,
    );
  });

  it('refuses untracked files', async () => {
    const dir = join(repositoryRoot, 'tests/fixtures/swiftlint');
    const untracked = join(dir, 'TempUntrackedGuard.swift');
    writeFileSync(untracked, 'import Foundation\n');
    try {
      await expect(
        main(
          ['--fix', 'tests/fixtures/swiftlint/TempUntrackedGuard.swift'],
          repositoryRoot,
        ),
      ).rejects.toThrow(/not tracked/);
    } finally {
      await rm(untracked, { force: true });
    }
  });

  it('only ever autocorrects whitespace-pure rules', () => {
    for (const rule of SAFE_FIX_RULES) {
      expect([
        'trailing_whitespace',
        'trailing_newline',
        'vertical_whitespace',
      ]).toContain(rule);
    }
  });
});

describe('pinned release digests', () => {
  it('pins the archive and executable digests together', () => {
    expect(SWIFTLINT_ZIP_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(SWIFTLINT_BINARY_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(SWIFTLINT_ZIP_SHA256).not.toEqual(SWIFTLINT_BINARY_SHA256);
  });
});

describe.skipIf(!onMac)('warnings and safe autocorrect on macOS', () => {
  it('counts warning-severity violations as findings with a non-zero exit', async () => {
    const code = await main(
      ['tests/fixtures/swiftlint/WarningLintFixture.swift'],
      repositoryRoot,
    );
    expect(code).not.toBe(0);
  }, 180_000);

  it('--fix rewrites only whitespace-pure rules on an explicitly named tracked file', async () => {
    const tempName = 'tests/fixtures/swiftlint/TempFixTarget.swift';
    const tempPath = join(repositoryRoot, tempName);
    const semanticLine =
      'func badCast(_ x: Any) -> Int {\n    return x as! Int\n}\n';
    writeFileSync(
      tempPath,
      `import Foundation\n\nlet spaced = 1   \n${semanticLine}\n\n\n`,
    );
    try {
      execGit(['add', tempName]);
      const code = await main(['--fix', tempName], repositoryRoot);
      expect(code).not.toBe(0); // the force cast remains a finding afterwards
      const fixed = readFileSync(tempPath, 'utf8');
      expect(fixed).toContain('let spaced = 1\n');
      expect(fixed).not.toContain('let spaced = 1   \n');
      expect(fixed).toContain('return x as! Int');
      expect(fixed.endsWith('}\n')).toBe(true);
    } finally {
      try {
        execGit(['rm', '--cached', '-f', tempName]);
      } catch {
        // already untracked
      }
      await rm(tempPath, { force: true });
    }
  }, 240_000);
});

describe.skipIf(!onMac)('fixture outcomes and integrity on macOS', () => {
  it('lints the clean fixture read-only with no violations and no modification', async () => {
    const before = sha256File(join(repositoryRoot, cleanFixture));
    const code = await main([cleanFixture], repositoryRoot);
    expect(code).toBe(0);
    expect(sha256File(join(repositoryRoot, cleanFixture))).toBe(before);
  }, 180_000);

  it('reports the violating fixture with a non-zero exit and no modification', async () => {
    const before = sha256File(join(repositoryRoot, violatingFixture));
    const code = await main([violatingFixture], repositoryRoot);
    expect(code).not.toBe(0);
    expect(sha256File(join(repositoryRoot, violatingFixture))).toBe(before);
  }, 180_000);

  it('verifies the cached executable digest on every invocation and replaces a tampered binary', async () => {
    const binary = await ensureSwiftLint(repositoryRoot);
    expect(sha256File(binary)).toBe(SWIFTLINT_BINARY_SHA256);
    writeFileSync(binary, 'tampered');
    const healed = await ensureSwiftLint(repositoryRoot);
    expect(sha256File(healed)).toBe(SWIFTLINT_BINARY_SHA256);
  }, 240_000);

  it('never executes a symlinked cached binary', async () => {
    const binary = await ensureSwiftLint(repositoryRoot);
    const { lstatSync } = await import('node:fs');
    expect(lstatSync(binary).isSymbolicLink()).toBe(false);
  }, 180_000);
});
