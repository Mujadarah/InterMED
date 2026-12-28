import { chmod, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from 'node:path';
import { failPilot } from './rcp-pilot-error.ts';

export function assertPrivateFilePermissionsSupported(
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === 'win32') {
    failPilot(
      'unsupported-platform',
      'Windows ACL privacy is not supported by this local pilot; use macOS or Linux',
    );
  }
}

async function assertPrivateDirectoryTarget(path: string): Promise<void> {
  if (!isAbsolute(path)) {
    failPilot(
      'invalid-output-target',
      'Private output paths must be absolute before file access',
    );
  }
  const normalizedPath = resolve(path);
  const { root } = parse(normalizedPath);
  let current = root;
  const segments = normalizedPath.slice(root.length).split(sep).filter(Boolean);
  for (const segment of segments) {
    current = join(current, segment);
    const stats = await lstat(current).catch(() => null);
    if (!stats) return;
    if (stats.isSymbolicLink()) {
      failPilot(
        'invalid-output-target',
        'Refusing symlinked private output path before file access',
      );
    }
    if (!stats.isDirectory()) {
      failPilot(
        'invalid-output-target',
        'Private output path contains a non-directory component',
      );
    }
  }
}

export async function ensurePrivateDirectory(path: string): Promise<void> {
  await assertPrivateDirectoryTarget(path);
  assertPrivateFilePermissionsSupported();
  await mkdir(path, { recursive: true, mode: 0o700 });
  await assertPrivateDirectoryTarget(path);
  await chmod(path, 0o700);
}

// Validate without removing a previous result. Only ENOENT means absent.
export async function checkPrivateOutputPath(path: string): Promise<boolean> {
  await assertPrivateDirectoryTarget(dirname(path));
  let stats;
  try {
    stats = await lstat(path);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !('code' in error) ||
      error.code !== 'ENOENT'
    )
      throw error;
    assertPrivateFilePermissionsSupported();
    return false;
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    failPilot(
      'invalid-output-target',
      'Refusing symlinked or non-file private output target',
    );
  }
  assertPrivateFilePermissionsSupported();
  return true;
}

export async function preparePrivateOutputPath(path: string): Promise<void> {
  if (await checkPrivateOutputPath(path)) await unlink(path);
}

export async function writePrivateFile(
  path: string,
  contents: string | Uint8Array,
): Promise<void> {
  const parent = dirname(path);
  await assertPrivateDirectoryTarget(parent);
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
  const firstRelativeSegment = relativePath.split(sep)[0];
  if (
    relativePath === '' ||
    (firstRelativeSegment !== '..' && !isAbsolute(relativePath))
  ) {
    failPilot(
      'invalid-output-directory',
      'Private pilot output directory must physically resolve outside the repository',
    );
  }
  return physicalPath;
}
