import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hostNpmCliPath,
  NODE_VERSION,
  NPM_VERSION,
  validateBootstrapLockfile,
} from '../infra/appwrite/pinned-toolchain.mjs';

if (process.version !== `v${NODE_VERSION}`) {
  throw new Error(`Expected Node v${NODE_VERSION}, got ${process.version}`);
}

// This lock contains only the platform-independent npm package and its
// registry integrity value. The bundled host CLI installs only that package.
const source = fileURLToPath(
  new URL('../infra/appwrite/toolchain-lock/linux-x64/', import.meta.url),
);
validateBootstrapLockfile(source, 'linux', 'x64');

const prefix = mkdtempSync(join(tmpdir(), 'intermed-npm-'));
try {
  for (const name of ['package.json', 'package-lock.json']) {
    copyFileSync(join(source, name), join(prefix, name));
  }
  execFileSync(
    process.execPath,
    [hostNpmCliPath(), 'ci', '--ignore-scripts', '--no-fund', '--no-audit'],
    { cwd: prefix, stdio: ['ignore', 2, 2] },
  );
  const cli = join(prefix, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const actual = execFileSync(process.execPath, [cli, '--version'], {
    encoding: 'utf8',
  }).trim();
  if (actual !== NPM_VERSION) {
    throw new Error(`Expected npm ${NPM_VERSION}, got ${actual}`);
  }
  console.log(join(prefix, 'node_modules', '.bin'));
} catch (error) {
  rmSync(prefix, { recursive: true, force: true });
  throw error;
}
