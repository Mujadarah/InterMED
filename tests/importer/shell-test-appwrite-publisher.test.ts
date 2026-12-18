import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { deriveStableId } from '@intermed/domain';
import {
  createAppwriteStore,
  createPersonalShellTestAppwriteStore,
  SHELL_TEST_PROJECT_ID,
} from '../../infra/appwrite/functions/import-anmdmr/src/appwrite-store.js';
import { createPersonalShellTestPublishBridge } from '../../infra/appwrite/functions/import-anmdmr/src/storage-bridge.js';

const endpoint = 'https://fra.cloud.appwrite.io/v1';
const chunkSize = 5 * 1024 * 1024;
const hash = (bytes: Uint8Array | string) =>
  createHash('sha256').update(bytes).digest('hex');
const digest = (bytes: Uint8Array | string) => `sha256:${hash(bytes)}`;

describe('Shell Test publication transport', () => {
  it('sends and verifies the single private reader on both rows and every upload', async () => {
    const expected = 'read("user:intermed-personal-ios")';
    const total = chunkSize + 1;
    let seen = 0;
    let injectAnonymous = false;
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      const match = /tables\/([^/]+)\/rows$/.exec(url);
      const applied = [injectAnonymous ? 'read("any")' : expected];
      if (match) {
        const payload = JSON.parse(String(init.body));
        expect(payload.permissions).toEqual([expected]);
        return Response.json({
          $id: payload.rowId,
          $tableId: match[1],
          $permissions: applied,
        });
      }
      if (!(init.body instanceof FormData)) throw new Error('Expected file');
      expect(init.body.getAll('permissions[]')).toEqual([expected]);
      return Response.json({
        $id: 'private-test-file',
        bucketId: 'published-datasets',
        sizeOriginal: total,
        chunksTotal: 2,
        chunksUploaded: ++seen,
        $permissions: applied,
      });
    });
    const store = createPersonalShellTestAppwriteStore({
      fetch,
      serverKey: 'fixture',
      canPublish: () => true,
    });
    await store.publishFile(
      'published-datasets',
      'private-test-file',
      new Blob([new Uint8Array(total)]),
      'fictional.json',
    );
    await store.publishRow('dataset-bundles', 'private-test-descriptor', {});
    await store.publishRow('dataset-versions', 'private-test-manifest', {});
    expect(fetch).toHaveBeenCalledTimes(4);
    injectAnonymous = true;
    await expect(
      store.publishRow('dataset-versions', 'private-test-unsafe', {}),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('keeps Development walled off and uploads a full-scale bundle in verified chunks', async () => {
    const total = 31_636_643;
    const candidate = Buffer.alloc(total);
    candidate[total - 1] = 123;
    let offset = 0;
    let seen = 0;
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(`${endpoint}/storage/buckets/published-datasets/files`);
      expect(init.method).toBe('POST');
      expect(init.redirect).toBe('error');
      const headers = new Headers(init.headers);
      expect(headers.get('X-Appwrite-Project')).toBe(SHELL_TEST_PROJECT_ID);
      const end = Math.min(offset + chunkSize, total);
      expect(headers.get('Content-Range')).toBe(
        `bytes ${offset}-${end - 1}/${total}`,
      );
      expect(headers.get('X-Appwrite-ID')).toBe(
        seen === 0 ? null : 'synthetic-id',
      );
      if (!(init.body instanceof FormData)) throw new Error('Expected form');
      expect(init.body.get('fileId')).toBe('synthetic-id');
      expect(init.body.getAll('permissions[]')).toEqual([
        'read("user:intermed-personal-ios")',
      ]);
      const file = init.body.get('file');
      if (!(file instanceof Blob)) throw new Error('Expected part');
      const part = Buffer.from(await file.arrayBuffer());
      expect(part.equals(candidate.subarray(offset, end))).toBe(true);
      offset = end;
      seen++;
      return Response.json({
        $id: 'synthetic-id',
        bucketId: 'published-datasets',
        sizeOriginal: total,
        chunksTotal: Math.ceil(total / chunkSize),
        chunksUploaded: seen,
        $permissions: ['read("user:intermed-personal-ios")'],
      });
    });
    expect(() =>
      createAppwriteStore({
        fetch,
        endpoint,
        projectId: SHELL_TEST_PROJECT_ID,
        serverKey: 'fixture',
      }),
    ).toThrow('Untrusted project');
    const transport = createPersonalShellTestAppwriteStore({
      fetch,
      canPublish: () => true,
      serverKey: 'fixture',
    });
    await transport.publishFile(
      'published-datasets',
      'synthetic-id',
      new Blob([candidate]),
      'fixture.json',
    );
    expect(offset).toBe(total);
    expect(fetch).toHaveBeenCalledTimes(7);
  });

  it('reads back large Shell Test bundles and rejects unbounded bodies', async () => {
    const data = new Uint8Array(chunkSize + 1);
    data[chunkSize] = 123;
    const fetch = vi.fn(async () => new Response(data));
    const store = createPersonalShellTestAppwriteStore({
      fetch,
      serverKey: 'fixture',
      canPublish: () => true,
    });
    const blob = await store.downloadFile('published-datasets', 'synthetic-id');
    expect(
      Buffer.from(await blob.arrayBuffer()).equals(Buffer.from(data)),
    ).toBe(true);
    await expect(
      store.downloadFile('raw-sources', 'synthetic-id'),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    fetch.mockResolvedValueOnce(
      new Response(null, {
        headers: { 'Content-Length': String(64 * 1024 * 1024 + 1) },
      }),
    );
    await expect(
      store.downloadFile('published-datasets', 'synthetic-id'),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('requires an isolated private lease table with no inherited public ACL', async () => {
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(init.method).toBeUndefined();
      const id = url.split('/').at(-1);
      return Response.json({
        $id: id,
        rowSecurity: true,
        fileSecurity: true,
        $permissions:
          id === 'import-runs' ? ['read("user:intermed-personal-ios")'] : [],
      });
    });
    const store = createPersonalShellTestAppwriteStore({
      fetch,
      serverKey: 'fixture',
      canPublish: () => true,
    });
    await expect(store.checkPublicationBoundary()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('stops issuing chunks when the permission no longer authorizes publication', async () => {
    const total = chunkSize + 1;
    let valid = true;
    const fetch = vi.fn(async () => {
      valid = false;
      return Response.json({
        $id: 'synthetic-id',
        bucketId: 'published-datasets',
        sizeOriginal: total,
        chunksTotal: 2,
        chunksUploaded: 1,
        $permissions: ['read("user:intermed-personal-ios")'],
      });
    });
    const store = createPersonalShellTestAppwriteStore({
      fetch,
      serverKey: 'fixture',
      canPublish: () => valid,
    });
    await expect(
      store.publishFile(
        'published-datasets',
        'synthetic-id',
        new Blob([new Uint8Array(total)]),
        'fixture.json',
      ),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects incomplete chunk receipts and never retries a partially completed upload', async () => {
    const total = chunkSize + 1;
    const fetch = vi.fn(async () =>
      Response.json({
        $id: 'synthetic-id',
        bucketId: 'published-datasets',
        sizeOriginal: total,
        chunksTotal: 2,
        chunksUploaded: 1,
        $permissions: ['read("user:intermed-personal-ios")'],
      }),
    );
    const store = createPersonalShellTestAppwriteStore({
      fetch,
      serverKey: 'fixture',
      canPublish: () => true,
    });
    await expect(
      store.publishFile(
        'published-datasets',
        'synthetic-id',
        new Blob([new Uint8Array(total)]),
        'fixture.json',
      ),
    ).rejects.toMatchObject({ code: 'SERVER_ERROR' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('Shell Test baseline compatibility', () => {
  function fixture(
    badDigest = false,
    publishedAt = '2026-12-14T21:05:14.121+00:00',
  ) {
    const derived = deriveStableId(
      'DatasetVersion',
      'anmdmr.nomenclator',
      'fictional-baseline',
    );
    expect(derived.ok).toBe(true);
    if (!derived.ok) throw new Error('Fixture identity invalid');
    const id = derived.id;
    const json = Buffer.from(
      JSON.stringify({
        datasetVersions: [{ id, dataset: 'anmdmr' }],
        products: [{ id: 'fictional-product' }],
      }),
    );
    const gz = gzipSync(json);
    const manifest = {
      $id: 'legacy-row',
      dataset: 'anmdmr',
      datasetVersionId: id,
      checksum: digest(json),
      publishedAt,
      recordCounts: '{"products":1}',
    };
    const descriptor = {
      $id: 'legacy-descriptor',
      datasetVersionId: id,
      fileName: 'fictional.gz',
      fileId: 'legacy-file',
      checksum: digest(badDigest ? Buffer.from('different') : gz),
      contentType: 'application/gzip',
      byteSize: gz.length,
    };
    const downloadFile = vi.fn(async () => new Blob([Uint8Array.from(gz)]));
    const store = {
      listRows: vi.fn(async (table: string) => ({
        rows: table === 'dataset-versions' ? [manifest] : [descriptor],
      })),
      downloadFile,
      publishFile: vi.fn(),
    };
    const bridge = createPersonalShellTestPublishBridge({
      store,
      sha256: { hash },
      publicationTimestamp: '2026-12-18T00:00:00.000Z',
      deserializeCatalogue: (text: string) => ({
        ok: true,
        snapshot: JSON.parse(text),
      }),
    });
    return { bridge, digest: manifest.checksum, id, store };
  }

  it('checks both hashes and reads a compressed, exact canonical baseline without writing', async () => {
    const { bridge, digest: checksum, id, store } = fixture();
    await expect(
      bridge.ports.readBaseline({
        baselineVersionId: id,
        baselineFingerprint: checksum,
      }),
    ).resolves.toMatchObject({
      baselineVersionId: id,
      baselineFingerprint: checksum,
      recordCounts: { products: 1 },
    });
    expect(store.downloadFile).toHaveBeenCalledWith(
      'published-datasets',
      'legacy-file',
    );
    expect(store.publishFile).not.toHaveBeenCalled();
    expect(bridge.ports.resolvePublicUrl(id, 'test.json')).toContain(
      `?project=${SHELL_TEST_PROJECT_ID}`,
    );
  });

  it('fails closed on a compressed hash mismatch before any publication write', async () => {
    const { bridge, digest: checksum, id, store } = fixture(true);
    await expect(
      bridge.ports.readBaseline({
        baselineVersionId: id,
        baselineFingerprint: checksum,
      }),
    ).rejects.toMatchObject({ code: 'baseline-invalid' });
    expect(store.publishFile).not.toHaveBeenCalled();
  });
  it.each(['2026-12-14T22:05:14.121+01:00', '2026-11-31T21:05:14.121+00:00'])(
    'rejects malformed or non-UTC Appwrite timestamp %s before downloading',
    async (time) => {
      const { bridge, digest: checksum, id, store } = fixture(false, time);
      await expect(
        bridge.ports.readBaseline({
          baselineVersionId: id,
          baselineFingerprint: checksum,
        }),
      ).rejects.toMatchObject({ code: 'baseline-invalid' });
      expect(store.downloadFile).not.toHaveBeenCalled();
    },
  );
});
