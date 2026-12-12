import { describe, expect, it, vi } from 'vitest';
import type { PublishedBundleDescriptor } from '@intermed/domain';
import { createHttpsPublishedBundleLoader } from './https-published-bundle-loader';

const descriptor: PublishedBundleDescriptor = {
  id: 'bundle-1',
  datasetVersionId: 'dv\u001fsource.synthetic\u001fsynthetic-v1',
  fileName: 'synthetic-bundle.json',
  contentType: 'application/json',
  byteSize: 18,
  checksum: 'sha256:' + '0'.repeat(64),
  url: 'https://published.example.test/v1/storage/buckets/published/files/file-1/view?project=intermed',
};

function responseFromBytes(
  bytes: Uint8Array,
  status = 200,
): {
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
} {
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () => new Uint8Array(bytes).buffer,
  };
}

describe('createHttpsPublishedBundleLoader', () => {
  it('fetches bundle bytes over HTTPS with GET and decodes them with decodeBytes', async () => {
    const payload = '{"synthetic":true}';
    const bytes = new TextEncoder().encode(payload);
    const fetchLike = vi.fn(async () => responseFromBytes(bytes));
    const decodeBytes = vi.fn((raw: Uint8Array) =>
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw),
    );
    const loader = createHttpsPublishedBundleLoader({ fetchLike, decodeBytes });

    const result = await loader.loadBundle(descriptor);

    expect(result).toEqual({ status: 'available', text: payload });
    expect(fetchLike).toHaveBeenCalledWith(descriptor.url, { method: 'GET' });
    expect(decodeBytes).toHaveBeenCalledOnce();
  });

  it('preserves a leading UTF-8 BOM losslessly by default', async () => {
    const payload = '\uFEFF{"synthetic":true}';
    const bytes = new TextEncoder().encode(payload);
    const loader = createHttpsPublishedBundleLoader({
      fetchLike: async () => responseFromBytes(bytes),
    });

    const result = await loader.loadBundle(descriptor);
    expect(result).toEqual({ status: 'available', text: payload });
  });

  it('returns invalid-response when bundle bytes fail strict UTF-8 decoding', async () => {
    const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0x80]);
    const loader = createHttpsPublishedBundleLoader({
      fetchLike: async () => responseFromBytes(invalidUtf8),
    });

    await expect(loader.loadBundle(descriptor)).resolves.toEqual({
      status: 'unavailable',
      reason: 'invalid-response',
    });
  });

  it('returns invalid-response when injected decodeBytes returns null', async () => {
    const loader = createHttpsPublishedBundleLoader({
      fetchLike: async () => responseFromBytes(new Uint8Array([123, 125])),
      decodeBytes: () => null,
    });

    await expect(loader.loadBundle(descriptor)).resolves.toEqual({
      status: 'unavailable',
      reason: 'invalid-response',
    });
  });

  it.each([
    'http://insecure.example.test/bundle.json',
    'https://user:pass@published.example.test/bundle.json',
    'not-a-url',
  ])(
    'rejects non-HTTPS or credentialed URL (%s) before fetching',
    async (url) => {
      const fetchLike = vi.fn(async () => responseFromBytes(new Uint8Array()));
      const loader = createHttpsPublishedBundleLoader({ fetchLike });

      await expect(loader.loadBundle({ ...descriptor, url })).resolves.toEqual({
        status: 'unavailable',
        reason: 'invalid-response',
      });
      expect(fetchLike).not.toHaveBeenCalled();
    },
  );

  it('maps HTTP 404 to absent, 403 to denied, 503 to transport-error, and throws to transport-error', async () => {
    const notFound = createHttpsPublishedBundleLoader({
      fetchLike: async () => responseFromBytes(new Uint8Array(), 404),
    });
    await expect(notFound.loadBundle(descriptor)).resolves.toEqual({
      status: 'absent',
      reason: 'not-found',
    });

    const denied = createHttpsPublishedBundleLoader({
      fetchLike: async () => responseFromBytes(new Uint8Array(), 403),
    });
    await expect(denied.loadBundle(descriptor)).resolves.toEqual({
      status: 'unavailable',
      reason: 'denied',
    });

    const serverError = createHttpsPublishedBundleLoader({
      fetchLike: async () => responseFromBytes(new Uint8Array(), 503),
    });
    await expect(serverError.loadBundle(descriptor)).resolves.toEqual({
      status: 'unavailable',
      reason: 'transport-error',
    });

    const networkError = createHttpsPublishedBundleLoader({
      fetchLike: async () => {
        throw new Error('offline');
      },
    });
    await expect(networkError.loadBundle(descriptor)).resolves.toEqual({
      status: 'unavailable',
      reason: 'transport-error',
    });
  });
});
