import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  FIXTURE_PREFIX,
  SAFE_FIX_RULES,
  SWIFTLINT_BINARY_SHA256,
  SWIFTLINT_ZIP_SHA256,
  assertSafeCacheLayout,
  changedSwiftFiles,
  ensureSwiftLint,
  main,
  sha256File,
  summarizeLintRun,
  validateExplicitSwiftFiles,
} from '../scripts/swift-lint.mjs';

const repositoryRoot = resolve(import.meta.dirname, '..');

const cleanFixture = 'tests/fixtures/swiftlint/CleanLintFixture.swift';
const violatingFixture = 'tests/fixtures/swiftlint/ViolatingLintFixture.swift';
const onMac = process.platform === 'darwin';
const canSymlink = process.platform !== 'win32';

const tempDirs: string[] = [];
afterAll(async () => {
  for (const dir of tempDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

interface TempRepo {
  dir: string;
  git: (args: string[]) => void;
  write: (relative: string, content: string) => void;
}

/**
 * Hermetic git fixture: selection semantics are tested against an isolated
 * repository with explicit refs and history, never against the checkout the
 * test suite itself runs in (CI uses shallow detached checkouts without
 * origin/main, and the runner checkout must never be mutated).
 */
async function makeTempRepo(): Promise<TempRepo> {
  const dir = await makeTempDir('swiftlint-repo-');
  const git = (args: string[]) => {
    execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  };
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'fixture@example.invalid']);
  git(['config', 'user.name', 'Fixture']);
  git(['config', 'commit.gpgsign', 'false']);
  const write = (relative: string, content: string) => {
    const target = join(dir, relative);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content);
  };
  return { dir, git, write };
}

describe('explicit file argument validation', () => {
  it('accepts a real repo-relative Swift file', () => {
    expect(validateExplicitSwiftFiles([cleanFixture], repositoryRoot)).toEqual([
      cleanFixture,
    ]);
  });

  it('returns portable forward-slash repo-relative paths on every platform', () => {
    const [result] = validateExplicitSwiftFiles([cleanFixture], repositoryRoot);
    expect(result).not.toContain('\\');
    expect(result).toBe('tests/fixtures/swiftlint/CleanLintFixture.swift');
  });

  it('normalizes backslash separators on input to the portable contract', () => {
    expect(
      validateExplicitSwiftFiles(
        ['tests\\fixtures\\swiftlint\\CleanLintFixture.swift'],
        repositoryRoot,
      ),
    ).toEqual([cleanFixture]);
  });

  it('rejects option-like arguments', () => {
    expect(() =>
      validateExplicitSwiftFiles(['--strict'], repositoryRoot),
    ).toThrow(/option-like/);
  });

  it('rejects canonicalized paths that become option-like SwiftLint arguments', async () => {
    // `./--config=evil.swift` does not start with a dash, but its canonical
    // repo-relative form `--config=evil.swift` would be passed verbatim to
    // SwiftLint and parsed as a flag.
    const repo = await makeTempRepo();
    repo.write('--config=evil.swift', 'import Foundation\n');
    expect(() =>
      validateExplicitSwiftFiles(['./--config=evil.swift'], repo.dir),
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

  it.skipIf(!canSymlink)('rejects symlinked files', async () => {
    const dir = await makeTempDir('swiftlint-link-');
    const target = join(dir, 'real.swift');
    writeFileSync(target, 'import Foundation\n');
    const link = join(dir, 'repo', 'link.swift');
    mkdirSync(join(dir, 'repo'), { recursive: true });
    symlinkSync(target, link);
    expect(() =>
      validateExplicitSwiftFiles(['link.swift'], join(dir, 'repo')),
    ).toThrow(/symlink/);
  });

  it.skipIf(!canSymlink)(
    'rejects paths escaping through a symlinked parent directory',
    async () => {
      const outside = await makeTempDir('swiftlint-outside-');
      writeFileSync(join(outside, 'evil.swift'), 'import Foundation\n');
      const repo = join(outside, 'repo');
      mkdirSync(repo, { recursive: true });
      symlinkSync(outside, join(repo, 'parent-link'));
      expect(() =>
        validateExplicitSwiftFiles(['parent-link/evil.swift'], repo),
      ).toThrow(/symlinked parent/);
    },
  );
});

describe('implicit file selection in an isolated git fixture', () => {
  it('selects committed, staged, unstaged and untracked changes vs the merge base', async () => {
    const repo = await makeTempRepo();
    repo.write('src/Base.swift', 'import Foundation\n');
    repo.write('src/Unchanged.swift', 'import Foundation\n');
    repo.git(['add', '.']);
    repo.git(['commit', '-m', 'base']);
    repo.git(['checkout', '-b', 'feature']);

    repo.write('src/Committed.swift', 'import Foundation\n');
    repo.git(['add', 'src/Committed.swift']);
    repo.git(['commit', '-m', 'committed change']);

    repo.write('src/Staged.swift', 'import Foundation\n');
    repo.git(['add', 'src/Staged.swift']);

    repo.write('src/Base.swift', 'import Foundation\n// unstaged edit\n');

    repo.write('src/Untracked.swift', 'import Foundation\n');

    const files = changedSwiftFiles('main', repo.dir);
    expect(files).toContain('src/Committed.swift');
    expect(files).toContain('src/Staged.swift');
    expect(files).toContain('src/Base.swift');
    expect(files).toContain('src/Untracked.swift');
    expect(files).not.toContain('src/Unchanged.swift');
    for (const file of files) {
      expect(file).not.toContain('\\');
    }
  });

  it('accepts an explicit commit sha as the base ref', async () => {
    const repo = await makeTempRepo();
    repo.write('One.swift', 'import Foundation\n');
    repo.git(['add', '.']);
    repo.git(['commit', '-m', 'base']);
    const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repo.dir,
      encoding: 'utf8',
    }).trim();
    repo.write('Two.swift', 'import Foundation\n');
    repo.git(['add', '.']);
    repo.git(['commit', '-m', 'second']);
    expect(changedSwiftFiles(baseSha, repo.dir)).toEqual(['Two.swift']);
  });

  it('excludes synthetic lint fixtures even when changed or untracked', async () => {
    const repo = await makeTempRepo();
    repo.write('Real.swift', 'import Foundation\n');
    repo.git(['add', '.']);
    repo.git(['commit', '-m', 'base']);
    repo.git(['checkout', '-b', 'feature']);
    repo.write(`${FIXTURE_PREFIX}TrackedFixture.swift`, 'import Foundation\n');
    repo.git(['add', `${FIXTURE_PREFIX}TrackedFixture.swift`]);
    repo.git(['commit', '-m', 'fixture change']);
    repo.write(
      `${FIXTURE_PREFIX}UntrackedFixture.swift`,
      'import Foundation\n',
    );
    repo.write('Real.swift', 'import Foundation\n// edit\n');
    const files = changedSwiftFiles('main', repo.dir);
    expect(files).toEqual(['Real.swift']);
  });
});

describe('--fix guards', () => {
  it('refuses implicit diff selection before touching git', async () => {
    await expect(main(['--fix'], repositoryRoot)).rejects.toThrow(
      /explicitly named/,
    );
  });

  it('refuses --all without positional files', async () => {
    await expect(main(['--fix', '--all'], repositoryRoot)).rejects.toThrow(
      /explicitly named/,
    );
  });

  it('refuses the contradictory combination of --all with positional files', async () => {
    await expect(
      main(['--fix', '--all', cleanFixture], repositoryRoot),
    ).rejects.toThrow(/cannot be combined/);
    await expect(main(['--all', cleanFixture], repositoryRoot)).rejects.toThrow(
      /cannot be combined/,
    );
  });

  it('refuses untracked files in an isolated fixture', async () => {
    const repo = await makeTempRepo();
    repo.write('Seed.swift', 'import Foundation\n');
    repo.git(['add', '.']);
    repo.git(['commit', '-m', 'base']);
    repo.write('Untracked.swift', 'import Foundation\n');
    await expect(main(['--fix', 'Untracked.swift'], repo.dir)).rejects.toThrow(
      /not tracked/,
    );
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

describe('lint target screening', () => {
  it('refuses git-derived option-like filenames before tool execution', async () => {
    const repo = await makeTempRepo();
    repo.write('Real.swift', 'import Foundation\n');
    repo.git(['add', '.']);
    repo.git(['commit', '-m', 'base']);
    repo.git(['checkout', '-b', 'feature']);
    repo.write('--strict-evil.swift', 'import Foundation\n');
    repo.git(['add', './--strict-evil.swift']);
    repo.git(['commit', '-m', 'add dash-prefixed file']);
    await expect(main(['--base', 'main'], repo.dir)).rejects.toThrow(
      /option-like/,
    );
  });

  it.skipIf(!canSymlink)(
    'refuses a tracked symlink reached through implicit selection',
    async () => {
      const repo = await makeTempRepo();
      repo.write('Real.swift', 'import Foundation\n');
      repo.git(['add', '.']);
      repo.git(['commit', '-m', 'base']);
      repo.git(['checkout', '-b', 'feature']);
      const outside = await makeTempDir('swiftlint-target-');
      writeFileSync(join(outside, 'outside.swift'), 'import Foundation\n');
      symlinkSync(
        join(outside, 'outside.swift'),
        join(repo.dir, 'Linked.swift'),
      );
      repo.git(['add', 'Linked.swift']);
      repo.git(['commit', '-m', 'add symlink']);
      await expect(main(['--base', 'main'], repo.dir)).rejects.toThrow(
        /symlink/,
      );
    },
  );
});

describe('cache layout safety', () => {
  it('accepts the real repository cache layout', () => {
    expect(() => assertSafeCacheLayout(repositoryRoot)).not.toThrow();
  });

  it.skipIf(!canSymlink)('refuses symlinked cache ancestors', async () => {
    const dir = await makeTempDir('swiftlint-cache-');
    const elsewhere = join(dir, 'elsewhere');
    mkdirSync(elsewhere, { recursive: true });
    mkdirSync(join(dir, '.tools'), { recursive: true });
    symlinkSync(elsewhere, join(dir, '.tools', 'swiftlint'));
    expect(() => assertSafeCacheLayout(dir)).toThrow(/symlink/);
  });
});

describe('lint output interpretation', () => {
  it('never treats malformed output with exit code zero as clean', () => {
    expect(summarizeLintRun('not json at all', 0).kind).toBe('malformed');
    expect(summarizeLintRun('', 0).kind).toBe('malformed');
    expect(summarizeLintRun('{"not": "an array"}', 0).kind).toBe('malformed');
  });

  it('treats an empty violation array with exit zero as clean', () => {
    expect(summarizeLintRun('[]', 0).kind).toBe('clean');
  });

  it('counts violations even when the exit code is zero (warning severity)', () => {
    const warning = JSON.stringify([
      {
        rule_id: 'todo',
        severity: 'Warning',
        reason: 'TODOs should be resolved',
        file: 'A.swift',
        line: 1,
        character: 1,
      },
    ]);
    const summary = summarizeLintRun(warning, 0);
    expect(summary.kind).toBe('violations');
    expect(summary.violations).toHaveLength(1);
  });

  it('distinguishes a failed run with no violations from a clean one', () => {
    expect(summarizeLintRun('[]', 2).kind).toBe('failed');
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
    // Hermetic fixture: an isolated git repository seeded with the verified
    // cache, so the test neither mutates the real checkout nor re-downloads.
    const verifiedBinary = await ensureSwiftLint(repositoryRoot);
    expect(sha256File(verifiedBinary)).toBe(SWIFTLINT_BINARY_SHA256);
    const repo = await makeTempRepo();
    cpSync(join(repositoryRoot, '.tools'), join(repo.dir, '.tools'), {
      recursive: true,
    });
    cpSync(
      join(repositoryRoot, '.swiftlint.yml'),
      join(repo.dir, '.swiftlint.yml'),
    );

    const semanticLine =
      'func badCast(_ x: Any) -> Int {\n    return x as! Int\n}\n';
    repo.write(
      'FixTarget.swift',
      `import Foundation\n\nlet spaced = 1   \n${semanticLine}\n\n\n`,
    );
    repo.git(['add', 'FixTarget.swift']);
    repo.git(['commit', '-m', 'tracked target']);

    const code = await main(['--fix', 'FixTarget.swift'], repo.dir);
    expect(code).not.toBe(0); // the force cast remains a finding afterwards
    const fixed = readFileSync(join(repo.dir, 'FixTarget.swift'), 'utf8');
    expect(fixed).toContain('let spaced = 1\n');
    expect(fixed).not.toContain('let spaced = 1   \n');
    expect(fixed).toContain('return x as! Int');
    expect(fixed.endsWith('}\n')).toBe(true);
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
