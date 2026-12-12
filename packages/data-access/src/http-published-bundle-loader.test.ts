import { describe, expect, it, vi } from 'vitest';
import type { PublishedBundleDescriptor } from '@intermed/domain';
import {
  createHttpPublishedBundleLoader,
  type BundleFetchLike,
} from './http-published-bundle-loader';

const descriptor: PublishedBundleDescriptor = {
  id: 'bundle-1',
  datasetVersionId: 'dv\u001fsource.synthetic\u001fv1',
  fileName: 'bundle.json',
  contentType: 'application/json',
  byteSize: 128,
  checksum: `sha256:${'a'.repeat(64)}`,
  url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/published-datasets/files/file-1/view?project=intermed-dev',
};

function bytesResponse(
  bytes: Uint8Array,
  status = 200,
): Awaited<ReturnType<BundleFetchLike>> {
  const copy = new Uint8Array(bytes);
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () => copy.buffer,
  };
}

describe('createHttpPublishedBundleLoader', () => {
  it('decodes valid UTF-8 bytes losslessly, preserving BOM and Romanian diacritics', async () => {
    const text = '\uFEFF{"name":"Fictivol \u0219 \u021b \u0103 \u00e2 \u00ee"}';
    const encoder = new TextEncoder();
    const bytes = encoder.encode(text);
    const fetchLike = vi.fn<BundleFetchLike>(async () => bytesResponse(bytes));

    const loader = createHttpPublishedBundleLoader({
      fetchLike,
      projectId: 'intermed-dev',
    });
    const result = await loader.loadBundle(descriptor);

    expect(result).toEqual({ status: 'available', text });
    if (result.status === 'available') {
      expect(encoder.encode(result.text)).toEqual(bytes);
    }
    expect(fetchLike).toHaveBeenCalledWith(descriptor.url, {
      method: 'GET',
      headers: { 'X-Appwrite-Project': 'intermed-dev' },
    });
  });

  it('rejects malformed UTF-8 sequences as invalid-response instead of replacing bytes', async () => {
    const malformed = new Uint8Array([0x7b, 0xff, 0x7d]);
    const fetchLike = vi.fn<BundleFetchLike>(async () =>
      bytesResponse(malformed),
    );
    const loader = createHttpPublishedBundleLoader({ fetchLike });

    await expect(loader.loadBundle(descriptor)).resolves.toEqual({
      status: 'unavailable',
      reason: 'invalid-response',
    });
  });

  it.each([400, 401, 403, 404, 429])(
    'maps HTTP %i to denied',
    async (status) => {
      const fetchLike = vi.fn<BundleFetchLike>(async () =>
        bytesResponse(new Uint8Array(), status),
      );
      const loader = createHttpPublishedBundleLoader({ fetchLike });

      await expect(loader.loadBundle(descriptor)).resolves.toEqual({
        status: 'unavailable',
        reason: 'denied',
      });
    },
  );

  it.each([500, 502, 503, 504])(
    'maps HTTP %i to transport-error',
    async (status) => {
      const fetchLike = vi.fn<BundleFetchLike>(async () =>
        bytesResponse(new Uint8Array(), status),
      );
      const loader = createHttpPublishedBundleLoader({ fetchLike });

      await expect(loader.loadBundle(descriptor)).resolves.toEqual({
        status: 'unavailable',
        reason: 'transport-error',
      });
    },
  );

  it('maps network and body read errors to transport-error', async () => {
    const networkFailure = vi.fn<BundleFetchLike>(async () => {
      throw new Error('offline');
    });
    await expect(
      createHttpPublishedBundleLoader({ fetchLike: networkFailure }).loadBundle(
        descriptor,
      ),
    ).resolves.toEqual({
      status: 'unavailable',
      reason: 'transport-error',
    });

    const bodyFailure = vi.fn<BundleFetchLike>(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => {
        throw new Error('stream aborted');
      },
    }));
    await expect(
      createHttpPublishedBundleLoader({ fetchLike: bodyFailure }).loadBundle(
        descriptor,
      ),
    ).resolves.toEqual({
      status: 'unavailable',
      reason: 'transport-error',
    });
  });

  it('rejects non-HTTPS or credential-bearing bundle URLs without calling fetch', async () => {
    const fetchLike = vi.fn<BundleFetchLike>();
    const loader = createHttpPublishedBundleLoader({ fetchLike });

    for (const url of [
      'http://fra.cloud.appwrite.io/v1/file',
      'https://user:pass@fra.cloud.appwrite.io/v1/file',
      'not-a-url',
    ]) {
      await expect(loader.loadBundle({ ...descriptor, url })).resolves.toEqual({
        status: 'unavailable',
        reason: 'invalid-response',
      });
    }
    expect(fetchLike).not.toHaveBeenCalled();
  });
});
