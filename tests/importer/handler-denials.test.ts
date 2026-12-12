/**
 * Handler denial gaps: raw-missing unknown, intent binding mismatch and
 * stale-baseline publish refusal. Each asserts the bounded status/code, that
 * no store write happened, and that logs leak no body, operation id,
 * credential or dataset text.
 */
import {
  buildSnapshotDocument,
  createHarness,
  DATASET,
  derivations,
  describe,
  envelope,
  expect,
  it,
  PUBLISH_OPERATION,
  publishIntentDocument,
  RAW_FILE_ID,
  SAFE_LOG_PATTERN,
  SENTINEL,
  sha256Hex,
  snapshotBytes,
  STAGE_OPERATION,
  stageIntentDocument,
} from './handler-fixtures';
import { bytesToText, utf8Bytes } from './fake-appwrite-rest.mjs';

const { intentFileId, intentFileName } = derivations;

type Harness = ReturnType<typeof createHarness>;
type HandlerResult = Awaited<ReturnType<Harness['call']>>;

interface ReviewDoc {
  purpose: string;
  stageOperationId: string;
  dataset: string;
  candidateVersionId: string;
  baselineVersionId: string | null;
  baselineFingerprint: string | null;
  configSha256: string;
  rawSnapshotSha256: string;
  candidateSha256: string;
  completeness: string;
  largeRemovalRequired: boolean;
}

function durableState({ rest }: Harness) {
  return { rows: rest.rows, files: rest.files };
}

function writeCallsSince(harness: Harness, callsBefore: number) {
  return harness.rest.calls
    .slice(callsBefore)
    .filter((call: { method: string }) => call.method !== 'GET');
}

function expectDenial(
  result: HandlerResult,
  status: number,
  code: string,
): void {
  expect(result.status).toBe(status);
  expect(result.body.code).toBe(code);
  expect(result.body.operationRef).toMatch(/^[0-9a-f]{12}$/);
  const rendered = `${JSON.stringify(result.body)}\n${result.logs.join('\n')}`;
  expect(rendered).not.toContain(SENTINEL);
  expect(rendered).not.toContain(STAGE_OPERATION);
  expect(rendered).not.toContain('op-stage-0002');
  expect(rendered).not.toContain(PUBLISH_OPERATION);
  expect(rendered).not.toContain('op-publish-0002');
  expect(rendered).not.toContain(DATASET);
  expect(rendered).not.toContain('synthetic-2026-10-06');
  expect(rendered).not.toContain('Fictivol');
  for (const line of result.logs) expect(line).toMatch(SAFE_LOG_PATTERN);
}

function writtenReviewFor(
  harness: Harness,
  stageOperationId: string,
): ReviewDoc {
  for (const stored of harness.rest.files.get('import-run-logs')?.values() ??
    []) {
    if (!stored.name.startsWith('stage-review-v1.')) continue;
    const parsed = JSON.parse(bytesToText(stored.bytes)) as ReviewDoc;
    if (parsed.stageOperationId === stageOperationId) return parsed;
  }
  throw new Error(`no staged review for ${stageOperationId}`);
}

function seedPublishFor(
  harness: Harness,
  operationId: string,
  review: ReviewDoc,
  overrides: Record<string, unknown> = {},
): void {
  const intent = publishIntentDocument(
    operationId,
    {
      candidateVersionId: review.candidateVersionId,
      candidateSha256: review.candidateSha256,
      rawSnapshotSha256: review.rawSnapshotSha256,
      baselineVersionId: review.baselineVersionId,
      baselineFingerprint: review.baselineFingerprint,
    },
    { stageOperationId: review.stageOperationId, ...overrides },
  );
  harness.seedFile(
    'import-run-logs',
    intentFileId(operationId),
    intentFileName(operationId),
    JSON.stringify(intent),
  );
}

describe('handler denial gaps', () => {
  it('reports a missing raw snapshot as operation-unknown with no writes', async () => {
    const harness = createHarness();
    try {
      harness.seedFile(
        'import-run-logs',
        intentFileId(STAGE_OPERATION),
        intentFileName(STAGE_OPERATION),
        JSON.stringify(stageIntentDocument()),
      );
      const stateBefore = structuredClone(durableState(harness));
      const callsBefore = harness.rest.calls.length;
      const result = await harness.call({
        bodyJson: envelope(STAGE_OPERATION),
      });
      expectDenial(result, 404, 'operation-unknown');
      expect(writeCallsSince(harness, callsBefore)).toEqual([]);
      expect(durableState(harness)).toEqual(stateBefore);
    } finally {
      harness.dispose();
    }
  });

  it('rejects an intent whose operation binding does not match with no writes', async () => {
    const harness = createHarness();
    try {
      const storedOperation = 'op-stage-0002';
      harness.seedFile(
        'import-run-logs',
        intentFileId(STAGE_OPERATION),
        intentFileName(STAGE_OPERATION),
        JSON.stringify(stageIntentDocument(storedOperation)),
      );
      const stateBefore = structuredClone(durableState(harness));
      const callsBefore = harness.rest.calls.length;
      const result = await harness.call({
        bodyJson: envelope(STAGE_OPERATION),
      });
      expectDenial(result, 403, 'operation-rejected');
      expect(writeCallsSince(harness, callsBefore)).toEqual([]);
      expect(durableState(harness)).toEqual(stateBefore);
    } finally {
      harness.dispose();
    }
  });

  it('rejects a publish whose baseline went stale with no further writes', async () => {
    const harness = createHarness({ publishEnabled: true });
    try {
      const bytesA = snapshotBytes();
      harness.seedFile('raw-sources', RAW_FILE_ID, 'raw-a.json', bytesA);
      harness.seedFile(
        'import-run-logs',
        intentFileId(STAGE_OPERATION),
        intentFileName(STAGE_OPERATION),
        JSON.stringify(
          stageIntentDocument(STAGE_OPERATION, {
            rawSnapshotSha256: sha256Hex(bytesA),
          }),
        ),
      );
      expect(
        (await harness.call({ bodyJson: envelope(STAGE_OPERATION) })).body.code,
      ).toBe('staged');

      const documentB = buildSnapshotDocument({
        commercialName: 'Fictivol Two',
      });
      const bytesB = utf8Bytes(JSON.stringify(documentB));
      const stageB = 'op-stage-0002';
      harness.seedFile('raw-sources', 'raw-src-0002', 'raw-b.json', bytesB);
      harness.seedFile(
        'import-run-logs',
        intentFileId(stageB),
        intentFileName(stageB),
        JSON.stringify(
          stageIntentDocument(stageB, {
            rawSnapshotFileId: 'raw-src-0002',
            rawSnapshotSha256: sha256Hex(bytesB),
          }),
        ),
      );
      expect(
        (await harness.call({ bodyJson: envelope(stageB) })).body.code,
      ).toBe('staged');

      const reviewA = writtenReviewFor(harness, STAGE_OPERATION);
      const reviewB = writtenReviewFor(harness, stageB);
      seedPublishFor(harness, PUBLISH_OPERATION, reviewA);
      expect(
        (await harness.call({ bodyJson: envelope(PUBLISH_OPERATION) })).body
          .code,
      ).toBe('published');

      const publishB = 'op-publish-0002';
      seedPublishFor(harness, publishB, reviewB);
      const stateBefore = structuredClone(durableState(harness));
      const callsBefore = harness.rest.calls.length;
      const result = await harness.call({ bodyJson: envelope(publishB) });
      expectDenial(result, 409, 'stale-baseline');
      for (const call of writeCallsSince(harness, callsBefore)) {
        expect((call as { path: string }).path).toMatch(
          /\/tables\/import-runs\/rows(?:\/lock)?$/,
        );
      }
      expect(durableState(harness)).toEqual(stateBefore);
      expect(harness.rest.rows.get('import-runs')?.has('lock')).toBe(false);
    } finally {
      harness.dispose();
    }
  });
});
