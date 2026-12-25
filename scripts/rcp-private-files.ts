import { chmod, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { failPilot } from './rcp-pilot-error.ts';

export async function ensurePrivateDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  await chmod(path, 0o700);
}

export async function preparePrivateOutputPath(path: string): Promise<void> {
  let stats;
  try {
    stats = await lstat(path);
  } catch {
    return;
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    failPilot(
      'invalid-output-target',
      'Refusing symlinked or non-file private output target',
    );
  }
  await unlink(path);
}

export async function writePrivateFile(
  path: string,
  contents: string | Uint8Array,
): Promise<void> {
  const parent = dirname(path);
  const parentStats = await lstat(parent).catch(() => null);
  if (!parentStats?.isDirectory() || parentStats.isSymbolicLink()) {
    failPilot(
      'invalid-output-target',
      'Private output parent must be a non-symlinked directory',
    );
  }
  await preparePrivateOutputPath(path);
  const handle = await open(path, 'wx', 0o600);
  try {
    await handle.writeFile(contents);
  } finally {
    await handle.close();
  }
}

async function physicalPathAllowingMissing(path: string): Promise<string> {
  const missingSegments: string[] = [];
  let current = path;
  for (;;) {
    try {
      const physicalExisting = await realpath(current);
      return join(physicalExisting, ...missingSegments);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      )
        throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      missingSegments.unshift(basename(current));
      current = parent;
    }
  }
}

export async function physicalPathOutsideDirectory(
  path: string,
  boundary: string,
): Promise<string> {
  const physicalPath = await physicalPathAllowingMissing(path);
  const physicalBoundary = await realpath(boundary);
  const relativePath = relative(physicalBoundary, physicalPath);
  if (
    relativePath === '' ||
    (!relativePath.startsWith('..') && !isAbsolute(relativePath))
  ) {
    failPilot(
      'invalid-output-directory',
      'Private pilot output directory must physically resolve outside the repository',
    );
  }
  return physicalPath;
}
