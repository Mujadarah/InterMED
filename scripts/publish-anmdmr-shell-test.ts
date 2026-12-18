import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import {
  deserializeCatalogue,
  evaluateSourcePermission,
} from '@intermed/domain';
import { createShellTestAppwriteStore } from '../infra/appwrite/functions/import-anmdmr/src/appwrite-store.js';
import { createShellTestPublishBridge } from '../infra/appwrite/functions/import-anmdmr/src/storage-bridge.js';
import {
  AmbiguousWriteError,
  PublicationConflictError,
  PublicationLeaseError,
} from '../packages/importer/src/core';
import type {
  CanonicalImporterConfig,
  PublishPorts,
} from '../packages/importer/src/core';
import { publishReviewedAnmdmrCatalogue } from '../packages/importer/src/anmdmr-publication';
import type { AnmdmrReleaseApproval } from '../packages/importer/src/anmdmr-publication';
import { isWorkbookSha256 } from '../packages/importer/src/anmdmr-refresh';

interface OperatorApproval {
  readonly approval: AnmdmrReleaseApproval;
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

async function main(): Promise<void> {
  if (process.env['INTERMED_ANMDMR_SHELL_TEST_PUBLISH_ENABLED'] !== 'true') {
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
  const serverKey = process.env['INTERMED_ANMDMR_SHELL_TEST_SERVER_KEY'];
  if (!serverKey) throw new Error('Missing publication credential');
  const now = () => new Date().toISOString();
  const uses = [
    'retrieval',
    'server-storage',
    'transformation',
    'display',
    'redistribution',
    'offline-cache',
  ] as const;
  const store = createShellTestAppwriteStore({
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
  const bridge = createShellTestPublishBridge({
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
  const result = await publishReviewedAnmdmrCatalogue({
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
