import type {
  PublishedBundleLoader,
  PublishedBundleRead,
} from '@intermed/domain';

/** Minimal response surface needed to download published bundle bytes. */
export interface BundleFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Minimal request surface: bundle downloads only ever perform GET requests. */
export interface BundleFetchOptions {
  readonly method?: 'GET';
}

/** Injected transport. `globalThis.fetch` satisfies this shape. */
export type BundleFetchLike = (
  url: string,
  options?: BundleFetchOptions,
) => Promise<BundleFetchResponse>;

/** Strict UTF-8 decoder boundary matching `decodeBundleBytes` from `@intermed/local-store`. */
export type DecodeBundleBytes = (bytes: Uint8Array) => string | null;

export interface HttpsPublishedBundleLoaderOptions {
  readonly fetchLike: BundleFetchLike;
  /**
   * Strict, lossless UTF-8 byte decoder (`decodeBundleBytes` from
   * `@intermed/local-store`). Defaults to an equivalent fatal, BOM-preserving
   * UTF-8 decoder when omitted.
   */
  readonly decodeBytes?: DecodeBundleBytes;
}

const STRICT_UTF8_DECODER = new TextDecoder('utf-8', {
  fatal: true,
  ignoreBOM: true,
});

function defaultDecodeBundleBytes(bytes: Uint8Array): string | null {
  try {
    return STRICT_UTF8_DECODER.decode(bytes);
  } catch {
    return null;
  }
}

function isValidHttpsUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'https:' &&
    parsed.username === '' &&
    parsed.password === ''
  );
}

function failureForStatus(status: number): PublishedBundleRead {
  if (status === 404) return { status: 'absent', reason: 'not-found' };
  return {
    status: 'unavailable',
    reason: status >= 400 && status < 500 ? 'denied' : 'transport-error',
  };
}

/**
 * Create a concrete `PublishedBundleLoader` that downloads immutable published
 * bundle bytes over HTTPS and decodes them strictly without lossy replacement.
 */
export function createHttpsPublishedBundleLoader(
  options: HttpsPublishedBundleLoaderOptions,
): PublishedBundleLoader {
  const decodeBytes = options.decodeBytes ?? defaultDecodeBundleBytes;
  return {
    loadBundle: async (descriptor): Promise<PublishedBundleRead> => {
      if (!isValidHttpsUrl(descriptor.url))
        return { status: 'unavailable', reason: 'invalid-response' };

      let response: BundleFetchResponse;
      try {
        response = await options.fetchLike(descriptor.url, { method: 'GET' });
      } catch {
        return { status: 'unavailable', reason: 'transport-error' };
      }

      if (!response.ok) return failureForStatus(response.status);

      let buffer: ArrayBuffer;
      try {
        buffer = await response.arrayBuffer();
      } catch {
        return { status: 'unavailable', reason: 'transport-error' };
      }

      const text = decodeBytes(new Uint8Array(buffer));
      if (text === null)
        return { status: 'unavailable', reason: 'invalid-response' };

      return { status: 'available', text };
    },
  };
}
