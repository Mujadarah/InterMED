import type {
  PublishedBundleLoader,
  PublishedBundleRead,
} from '@intermed/domain';
import type { FetchLikeOptions } from './appwrite-published-dataset-reader';

/** Minimal binary response surface required to decode bundle bytes strictly. */
export interface BundleFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Injected transport for raw bundle bytes. `globalThis.fetch` satisfies this shape. */
export type BundleFetchLike = (
  url: string,
  options?: FetchLikeOptions,
) => Promise<BundleFetchResponse>;

export interface HttpPublishedBundleLoaderOptions {
  /** Injected fetch implementation. */
  readonly fetchLike: BundleFetchLike;
  /** Optional public Appwrite project identifier sent via X-Appwrite-Project. */
  readonly projectId?: string;
}

/**
 * Shared strict UTF-8 decoder matching `decodeBundleBytes` in
 * `@intermed/local-store`: malformed byte sequences throw instead of being
 * replaced, and any leading BOM is preserved so re-encoding reproduces the
 * exact uploaded bytes for SHA-256 transport checksum verification.
 */
const STRICT_UTF8_DECODER = new TextDecoder('utf-8', {
  fatal: true,
  ignoreBOM: true,
});

function isHttpsBundleUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'https:' &&
    parsed.username === '' &&
    parsed.password === ''
  );
}

/**
 * Create an HTTPS GET `PublishedBundleLoader` that reads raw bytes via
 * `arrayBuffer()` and decodes them with strict, lossless UTF-8.
 * Never uses `response.text()`, which would strip BOMs or replace malformed
 * UTF-8 sequences and break `sha256TransportChecksum` verification.
 */
export function createHttpPublishedBundleLoader(
  options: HttpPublishedBundleLoaderOptions,
): PublishedBundleLoader {
  return {
    loadBundle: async (descriptor): Promise<PublishedBundleRead> => {
      if (!isHttpsBundleUrl(descriptor.url))
        return { status: 'unavailable', reason: 'invalid-response' };

      const requestOptions: FetchLikeOptions = options.projectId
        ? {
            method: 'GET',
            headers: { 'X-Appwrite-Project': options.projectId },
          }
        : { method: 'GET' };

      let response: BundleFetchResponse;
      try {
        response = await options.fetchLike(descriptor.url, requestOptions);
      } catch {
        return { status: 'unavailable', reason: 'transport-error' };
      }

      if (!response.ok) {
        return {
          status: 'unavailable',
          reason:
            response.status >= 400 && response.status < 500
              ? 'denied'
              : 'transport-error',
        };
      }

      let buffer: ArrayBuffer;
      try {
        buffer = await response.arrayBuffer();
      } catch {
        return { status: 'unavailable', reason: 'transport-error' };
      }

      try {
        const text = STRICT_UTF8_DECODER.decode(new Uint8Array(buffer));
        return { status: 'available', text };
      } catch {
        return { status: 'unavailable', reason: 'invalid-response' };
      }
    },
  };
}
