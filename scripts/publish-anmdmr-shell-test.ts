import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { isAbsolute, join } from 'node:path';
import {
  deserializeCatalogue,
  evaluateSourcePermission,
} from '@intermed/domain';
import { createPersonalShellTestAppwriteStore } from '../infra/appwrite/functions/import-anmdmr/src/appwrite-store.js';
import { createPersonalShellTestPublishBridge } from '../infra/appwrite/functions/import-anmdmr/src/storage-bridge.js';
import {
  AmbiguousWriteError,
  PublicationConflictError,
  PublicationLeaseError,
} from '../packages/importer/src/core';
import type {
  CanonicalImporterConfig,
  PublishPorts,
} from '../packages/importer/src/core';
import {
  ANMDMR_PERSONAL_APPWRITE_USER,
  publishReviewedPersonalAnmdmrCatalogue,
} from '../packages/importer/src/anmdmr-publication';
import type { AnmdmrPersonalReleaseApproval } from '../packages/importer/src/anmdmr-publication';
import { isWorkbookSha256 } from '../packages/importer/src/anmdmr-refresh';

interface OperatorApproval {
  readonly approval: AnmdmrPersonalReleaseApproval;
  readonly config: CanonicalImporterConfig;
}

async function readPrivateFile(
  value: string | undefined,
  limit: number,
): Promise<Buffer> {
  if (!value || !isAbsolute(value) || typeof constants.O_NOFOLLOW !== 'number')
    throw new Error(
      'Prerequisite: private file on a trusted Unix operator host',
    );
  const file = await open(
    value,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      (stat.mode & 0o077) !== 0 ||
      stat.size === 0 ||
      stat.size > limit
    )
      throw new Error('Invalid private input');
    const data = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(
        data,
        offset,
        data.length - offset,
        offset,
      );
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== stat.size)
      throw new Error('Private input changed during read');
    return data.subarray(0, offset);
  } finally {
    await file.close();
  }
}

const personalPermission = `read("user:${ANMDMR_PERSONAL_APPWRITE_USER}")`;
type Row = Record<string, unknown> & { $id: string };

async function prepareConnectorPlan(
  input: OperatorApproval,
  stagedBytes: Buffer,
  publicationTime: string,
): Promise<void> {
  const metadata = JSON.parse(
    (
      await readPrivateFile(
        process.env['INTERMED_ANMDMR_SHELL_TEST_BASELINE_METADATA_FILE'],
        64 * 1024,
      )
    ).toString('utf8'),
  ) as { manifest: Row; descriptor: Row };
  const oldBytes = await readPrivateFile(
    process.env['INTERMED_ANMDMR_SHELL_TEST_BASELINE_BUNDLE_FILE'],
    64 * 1024 * 1024,
  );
  const output = process.env['INTERMED_ANMDMR_SHELL_TEST_PREVIEW_DIR'];
  if (!output || !isAbsolute(output))
    throw new Error('Prerequisite: absolute private preview directory');
  const outputInfo = await lstat(output);
  if (!outputInfo.isDirectory() || (outputInfo.mode & 0o077) !== 0)
    throw new Error('Prerequisite: private preview directory');
  if (
    !metadata.manifest.$id ||
    !metadata.descriptor.$id ||
    !metadata.descriptor.fileId ||
    metadata.manifest.dataset !== 'anmdmr' ||
    metadata.manifest.status !== 'published' ||
    metadata.manifest.datasetVersionId !== input.approval.baselineVersionId ||
    metadata.manifest.checksum !== input.approval.baselineFingerprint ||
    metadata.descriptor.datasetVersionId !== metadata.manifest.datasetVersionId
  )
    throw new Error('Missing exact connector records');
  const sha256 = {
    hash: (data: Uint8Array | string) =>
      createHash('sha256').update(data).digest('hex'),
  };
  const asDigest = (data: Uint8Array) => `sha256:${sha256.hash(data)}`;
  const operations: {
    file?: { id: string; name: string; bytes: Buffer };
    descriptor?: Row;
    manifest?: Row;
  } = {};
  // This is a local prospective plan, not an Appwrite write or a remote lease.
  // The actual connector operator revalidates the live baseline and takes the
  // shared lease before using these non-resumable create-only instructions.
  const missing = () =>
    Object.assign(new Error('Missing fixture object'), {
      name: 'StoreError',
      code: 'NOT_FOUND',
    });
  let leaseHeld = false;
  const store = {
    async acquireLock() {
      if (leaseHeld) return false;
      leaseHeld = true;
      return true;
    },
    async releaseLock() {
      leaseHeld = false;
    },
    async getRow(_table: string, id: string) {
      if (operations.manifest?.$id === id) return operations.manifest;
      throw missing();
    },
    async listRows(table: string, filters: string[]) {
      const match = filters
        .map(
          (value) =>
            JSON.parse(value) as { attribute?: string; values?: unknown[] },
        )
        .find((filter) => filter.attribute === 'datasetVersionId')?.values?.[0];
      if (table === 'dataset-versions')
        return { rows: [operations.manifest ?? metadata.manifest] };
      if (match === metadata.descriptor.datasetVersionId)
        return { rows: [metadata.descriptor] };
      if (operations.descriptor?.datasetVersionId === match)
        return { rows: [operations.descriptor] };
      return { rows: [] };
    },
    async getFileMetadata(_bucket: string, id: string) {
      if (operations.file?.id === id)
        return { $permissions: [personalPermission] };
      throw missing();
    },
    async downloadFile(_bucket: string, id: string) {
      if (id === metadata.descriptor.fileId)
        return new Blob([Uint8Array.from(oldBytes)]);
      if (operations.file?.id === id)
        return new Blob([Uint8Array.from(operations.file.bytes)]);
      throw missing();
    },
    async publishFile(_bucket: string, id: string, blob: Blob, name: string) {
      if (!leaseHeld || operations.file)
        throw new Error('Invalid preview order');
      operations.file = {
        id,
        name,
        bytes: Buffer.from(await blob.arrayBuffer()),
      };
    },
    async publishRow(table: string, id: string, data: Record<string, unknown>) {
      if (!leaseHeld || !operations.file)
        throw new Error('Invalid preview order');
      const row = { ...data, $id: id, $permissions: [personalPermission] };
      if (table === 'dataset-bundles' && !operations.descriptor)
        operations.descriptor = row;
      else if (
        table === 'dataset-versions' &&
        operations.descriptor &&
        !operations.manifest
      )
        operations.manifest = row;
      else throw new Error('Invalid preview order');
    },
  };
  const bridge = createPersonalShellTestPublishBridge({
    store,
    sha256,
    randomToken: randomUUID,
    log: () => undefined,
    deserializeCatalogue,
    publicationTimestamp: publicationTime,
    newPublicationConflict: () => new PublicationConflictError(),
    newAmbiguousWrite: () => new AmbiguousWriteError(),
    newPublicationLease: () => new PublicationLeaseError(),
  });
  const result = await publishReviewedPersonalAnmdmrCatalogue({
    stagedBytes,
    config: input.config,
    approval: input.approval,
    ports: bridge.ports,
    now: () => new Date().toISOString(),
  });
  if (
    result.status !== 'published' ||
    !operations.file ||
    !operations.descriptor ||
    !operations.manifest ||
    operations.descriptor.fileId !== operations.file.id ||
    operations.manifest.checksum !== asDigest(operations.file.bytes)
  )
    throw new Error('Preview rejected or incompletely bound');
  const compressed = gzipSync(operations.file.bytes);
  if (compressed.byteLength > 4 * 1024 * 1024)
    throw new Error('Connector preview exceeds local transfer bound');
  const filename = operations.file.name + '.gz';
  const descriptor = {
    ...operations.descriptor,
    fileName: filename,
    contentType: 'application/gzip',
    byteSize: compressed.byteLength,
    checksum: asDigest(compressed),
  };
  const plan = {
    status: 'prepared-not-published',
    scope: 'personal-shell-test',
    accountId: ANMDMR_PERSONAL_APPWRITE_USER,
    validUntil: input.approval.permission.expiresAt,
    prior: {
      physicalRowId: metadata.manifest.$id,
      canonicalId: input.approval.baselineVersionId,
      decodedChecksum: input.approval.baselineFingerprint,
    },
    file: {
      bucketId: 'published-datasets',
      id: operations.file.id,
      filename,
      permissions: [personalPermission],
      compressedChecksum: descriptor.checksum,
      bytes: compressed.byteLength,
    },
    descriptor,
    manifest: operations.manifest,
  };
  await writeFile(join(output, filename), compressed, {
    flag: 'wx',
    mode: 0o600,
  });
  await writeFile(
    join(output, 'connector-plan.json'),
    JSON.stringify(plan, null, 2),
    { flag: 'wx', mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      status: plan.status,
      generationID: result.datasetVersionId,
      fileId: operations.file.id,
      compressedSize: compressed.byteLength,
      decodedSHA256: operations.manifest.checksum,
    }),
  );
}

async function main(): Promise<void> {
  const prepareOnly =
    process.env['INTERMED_ANMDMR_SHELL_TEST_PREPARE_ONLY'] === 'true';
  if (
    !prepareOnly &&
    process.env['INTERMED_ANMDMR_SHELL_TEST_PUBLISH_ENABLED'] !== 'true'
  ) {
    console.log(JSON.stringify({ status: 'blocked', reason: 'disabled' }));
    return;
  }
  const bytes = await readPrivateFile(
    process.env['INTERMED_ANMDMR_SHELL_TEST_APPROVAL_FILE'],
    16_384,
  );
  const input = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes),
  ) as OperatorApproval;
  if (
    !input.approval ||
    !input.config ||
    !isWorkbookSha256(input.approval.workbookSha256) ||
    !isWorkbookSha256(input.approval.stagedFileSha256) ||
    typeof input.approval.approvedAt !== 'string'
  )
    throw new Error('Invalid release approval');
  const publicationTime = new Date(input.approval.approvedAt).toISOString();
  if (publicationTime !== input.approval.approvedAt)
    throw new Error('Use canonical millisecond UTC approval time');
  const stagedBytes = await readPrivateFile(
    process.env['INTERMED_ANMDMR_SHELL_TEST_STAGE_FILE'],
    128 * 1024 * 1024,
  );
  if (prepareOnly) {
    await prepareConnectorPlan(input, stagedBytes, publicationTime);
    return;
  }
  const serverKey = process.env['INTERMED_ANMDMR_SHELL_TEST_SERVER_KEY'];
  if (!serverKey) throw new Error('Missing publication credential');
  const now = () => new Date().toISOString();
  const uses = [
    'retrieval',
    'server-storage',
    'transformation',
    'display',
    'offline-cache',
  ] as const;
  const store = createPersonalShellTestAppwriteStore({
    fetch,
    serverKey,
    canPublish: () => {
      const instant = now();
      return uses.every(
        (use) =>
          evaluateSourcePermission(
            input.approval.permission,
            {
              sourceKey: input.config.sourceKey,
              sourceVersion: input.config.sourceVersion,
              use,
            },
            instant,
          ) === 'permitted',
      );
    },
  });
  const sha256 = {
    hash: (data: Uint8Array | string) =>
      createHash('sha256').update(data).digest('hex'),
  };
  const bridge = createPersonalShellTestPublishBridge({
    store,
    sha256,
    randomToken: randomUUID,
    log: () => undefined,
    deserializeCatalogue,
    publicationTimestamp: publicationTime,
    newPublicationConflict: () => new PublicationConflictError(),
    newAmbiguousWrite: () => new AmbiguousWriteError(),
    newPublicationLease: () => new PublicationLeaseError(),
  });
  const ports: PublishPorts = {
    ...bridge.ports,
    acquirePublicationLock: async () => {
      await store.checkPublicationBoundary();
      return bridge.ports.acquirePublicationLock();
    },
  };
  const result = await publishReviewedPersonalAnmdmrCatalogue({
    stagedBytes,
    config: input.config,
    approval: input.approval,
    ports,
    now,
  });
  if (result.status !== 'published' && result.status !== 'already-published') {
    console.log(
      JSON.stringify({ status: result.status, reason: result.reason }),
    );
    process.exitCode = 1;
    return;
  }
  // The publisher has verified the commit point; expose only exact native-grant
  // inputs, never bundle data, credentials, or the private approval document.
  const manifest = await ports.readPublishedManifest(result.datasetVersionId);
  if (!manifest || manifest.datasetVersionId !== result.datasetVersionId)
    throw new Error('Completed publication manifest inspection failed');
  console.log(
    JSON.stringify({
      status: result.status,
      generationID: manifest.datasetVersionId,
      decodedSHA256: manifest.checksum,
      rightsReference: manifest.rightsApprovalReference,
      clinicalReviewReference: manifest.clinicalReviewReference,
      validUntil: input.approval.permission.expiresAt,
    }),
  );
}

void main().catch(() => {
  console.error(
    JSON.stringify({
      status: 'failed',
      reason: 'operator-or-publication-error',
    }),
  );
  process.exitCode = 1;
});
