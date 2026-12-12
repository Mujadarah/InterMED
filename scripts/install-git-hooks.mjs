#!/usr/bin/env node
/**
 * Configures Git's local `core.hooksPath` to `.githooks` for contributor clones.
 *
 * Exits 0 without modifying Git configuration when running in CI (`CI` env var
 * set) or when `.git` is not present (for example, unpacked archives).
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = fileURLToPath(new URL('..', import.meta.url));
const HOOKS_PATH = '.githooks';

/**
 * Return true when the environment indicates a CI runner.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isCiEnvironment(env = process.env) {
  const raw = env.CI;
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized !== '' && normalized !== '0' && normalized !== 'false';
}

/**
 * Configure `core.hooksPath` to `.githooks` when `.git` exists and not in CI.
 *
 * @param {{
 *   repoRoot?: string;
 *   env?: Record<string, string | undefined>;
 *   runGit?: (args: string[], cwd: string) => void;
 * }} [options]
 * @returns {{ installed: true; hooksPath: string } | { installed: false; reason: 'ci' | 'no-git' }}
 */
export function installGitHooks(options = {}) {
  const repoRoot = options.repoRoot ?? defaultRepoRoot;
  const env = options.env ?? process.env;
  const runGit =
    options.runGit ??
    ((args, cwd) => {
      execFileSync('git', args, { cwd, stdio: 'inherit' });
    });

  if (isCiEnvironment(env)) {
    return { installed: false, reason: 'ci' };
  }

  if (!existsSync(resolve(repoRoot, '.git'))) {
    return { installed: false, reason: 'no-git' };
  }

  runGit(['config', 'core.hooksPath', HOOKS_PATH], repoRoot);
  return { installed: true, hooksPath: HOOKS_PATH };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const result = installGitHooks();
    if (result.installed) {
      console.log(
        `install-git-hooks: configured git core.hooksPath=${result.hooksPath}`,
      );
    } else if (result.reason === 'ci') {
      console.log('install-git-hooks: skipping in CI environment.');
    } else {
      console.log('install-git-hooks: skipping (.git not found).');
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `install-git-hooks: failed to configure core.hooksPath: ${message}`,
    );
    process.exitCode = 1;
  }
}
