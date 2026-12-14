import { createHash, randomUUID } from 'node:crypto';
import { lstat, link, readFile, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { SourcePermissionRecord } from '@intermed/domain';
import { downloadAnmdmrWorkbook } from './anmdmr-workbook-transport';
import {
  isWorkbookSha256,
  readPrivateAnmdmrCatalogue,
  refreshAnmdmrCatalogue,
} from '../packages/importer/src/anmdmr-refresh';

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  );
}

function readAbsolutePath(value: string | undefined): string {
  if (!value || !isAbsolute(value))
    throw new Error('Prerequisite: absolute private path');
  return value;
}

async function main(): Promise<void> {
  if (process.env['INTERMED_ANMDMR_REFRESH_ENABLED'] !== 'true') {
    console.log(JSON.stringify({ status: 'blocked', reason: 'disabled' }));
    return;
  }
  const approvalPath = readAbsolutePath(
    process.env['INTERMED_ANMDMR_APPROVAL_FILE'],
  );
  const stagingDirectory = readAbsolutePath(
    process.env['INTERMED_ANMDMR_PRIVATE_STAGE_DIR'],
  );
  const [approvalStat, stageStat] = await Promise.all([
    lstat(approvalPath),
    lstat(stagingDirectory),
  ]);
  if (
    !approvalStat.isFile() ||
    (approvalStat.mode & 0o077) !== 0 ||
    approvalStat.size > 16384 ||
    !stageStat.isDirectory() ||
    (stageStat.mode & 0o077) !== 0
  ) {
    throw new Error(
      'Prerequisite: private local configuration and staging directory',
    );
  }
  // This is an operator-owned file. Never pass through approvals from a request
  // or workbook. Missing/invalid fields fail before any upstream read.
  const input = JSON.parse(await readFile(approvalPath, 'utf8')) as {
    readonly permission: SourcePermissionRecord;
    readonly workbookSha256: string;
    readonly comparisonWorkbookSha256?: string;
  };
  if (
    typeof input.workbookSha256 !== 'string' ||
    (input.comparisonWorkbookSha256 !== undefined &&
      !isWorkbookSha256(input.comparisonWorkbookSha256)) ||
    typeof input.permission?.sourceVersion !== 'string'
  ) {
    throw new Error('Invalid private approval file');
  }
  const stagePath = (sha256: string) =>
    join(stagingDirectory, `${sha256}.json`);
  const comparisonDigest = input.comparisonWorkbookSha256;
  async function readStage(sha256: string, version?: string) {
    const path = stagePath(sha256);
    const info = await lstat(path);
    if (
      !info.isFile() ||
      (info.mode & 0o077) !== 0 ||
      info.size === 0 ||
      info.size > 128 * 1024 * 1024
    )
      throw new Error('Invalid stage file');
    return readPrivateAnmdmrCatalogue(
      await readFile(path, 'utf8'),
      sha256,
      version,
    );
  }
  const result = await refreshAnmdmrCatalogue(
    {
      enabled: true,
      sourceVersion: input.permission.sourceVersion,
      workbookSha256: input.workbookSha256,
      permission: input.permission,
      now: () => new Date().toISOString(),
    },
    {
      downloadWorkbook: () => downloadAnmdmrWorkbook(fetch),
      sha256: (bytes) => createHash('sha256').update(bytes).digest('hex'),
      hasStagedWorkbook: async (sha256) => {
        try {
          await readStage(sha256, input.permission.sourceVersion);
          return true;
        } catch (error) {
          if (hasErrorCode(error, 'ENOENT')) return false;
          throw error;
        }
      },
      ...(comparisonDigest === undefined
        ? {}
        : { readComparisonBaseline: () => readStage(comparisonDigest) }),
      stagePrivately: async (candidate) => {
        const temporaryPath = join(stagingDirectory, `.${randomUUID()}.tmp`);
        await writeFile(temporaryPath, JSON.stringify(candidate), {
          flag: 'wx',
          mode: 0o600,
        });
        try {
          // A hard link is atomic and never replaces an existing staged file.
          await link(temporaryPath, stagePath(candidate.workbookSha256)).catch(
            async (error: unknown) => {
              if (!hasErrorCode(error, 'EEXIST')) throw error;
              await readStage(
                candidate.workbookSha256,
                candidate.sourceVersion,
              );
            },
          );
        } finally {
          await unlink(temporaryPath);
        }
      },
    },
  );
  console.log(JSON.stringify(result));
  if (result.status === 'failed' || result.status === 'blocked')
    process.exitCode = 1;
}

void main().catch(() => {
  // Do not surface configuration contents, paths or an exception from upstream.
  console.error(
    JSON.stringify({ status: 'failed', reason: 'private-config-or-runtime' }),
  );
  process.exitCode = 1;
});
