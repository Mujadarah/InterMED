import { describe, expect, it, vi } from 'vitest';
import type {
  PublishedBundleDescriptor,
  PublishedDatasetManifest,
} from '@intermed/domain';
import {
  createSameOriginCatalogueSource,
  SHELL_TEST_CATALOGUE_BASE_PATH,
} from './same-origin-catalogue-source';

const strictDecode = (bytes: Uint8Array): string | null => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return null;
  }
};

const sampleManifest: PublishedDatasetManifest = {
  dataset: 'synthetic-medication-catalogue',
  datasetVersionId: 'dv-synthetic-1',
  version: 'synthetic-shell-test-v1',
  sourceIds: ['src-synthetic'],
  upstreamVersion: 'SYNTHETIC-UPSTREAM-SHELL-TEST-V1',
  upstreamPublishedAt: null,
  publishedAt: '2026-01-01T00:00:00Z',
  importedAt: '2026-01-01T00:00:00Z',
  checksum: 'sha256:' + 'a'.repeat(64),
  schemaVersion: 'medication-catalogue-1',
  minimumClientVersion: '0.0.0',
  recordCounts: { products: 2 },
  coverage: 'Synthetic development fixture. Not for clinical use.',
  rightsApprovalReference: 'not-approved',
  clinicalReviewReference: 'not-reviewed',
  previousVersionId: null,
};

const sampleDescriptor: PublishedBundleDescriptor = {
  id: 'synthetic-bundle-shell-test-v1',
  datasetVersionId: 'dv-synthetic-1',
  fileName: 'synthetic-bundle-shell-test-v1.json',
  contentType: 'application/json',
  byteSize: 12,
  checksum: sampleManifest.checksum,
  url: `${SHELL_TEST_CATALOGUE_BASE_PATH}/bundle.json`,
};

describe('createSameOriginCatalogueSource', () => {
  it('fetches manifest, descriptor, and bundle over same-origin HTTP with no-store and omit credentials', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === '/shell-test-catalogue/manifest.json') {
        return new Response(JSON.stringify(sampleManifest), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/shell-test-catalogue/descriptor.json') {
        return new Response(JSON.stringify(sampleDescriptor), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/shell-test-catalogue/bundle.json') {
        return new Response('{"ok":true}', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const { reader, loader } = createSameOriginCatalogueSource({
      expectedDataset: 'synthetic-medication-catalogue',
      decodeBundleBytes: strictDecode,
      fetchImpl: fetchMock,
    });

    const manifest = await reader.getManifest('synthetic-medication-catalogue');
    expect(manifest).toEqual({ status: 'available', value: sampleManifest });

    const descriptor = await reader.getBundleDescriptor('dv-synthetic-1');
    expect(descriptor).toEqual({
      status: 'available',
      value: sampleDescriptor,
    });

    const bundle = await loader.loadBundle(sampleDescriptor);
    expect(bundle).toEqual({ status: 'available', text: '{"ok":true}' });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      });
    }
  });

  it('returns absent for an unknown dataset without calling fetch', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { reader } = createSameOriginCatalogueSource({
      expectedDataset: 'synthetic-medication-catalogue',
      decodeBundleBytes: strictDecode,
      fetchImpl: fetchMock,
    });

    expect(await reader.getManifest('other-dataset')).toEqual({
      status: 'absent',
      reason: 'not-published',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps network errors, HTTP 503, HTTP 404, and invalid JSON cleanly', async () => {
    const networkFail = createSameOriginCatalogueSource({
      expectedDataset: 'synthetic-medication-catalogue',
      decodeBundleBytes: strictDecode,
      fetchImpl: vi.fn(async () => {
        throw new TypeError('NetworkError');
      }),
    });
    expect(
      await networkFail.reader.getManifest('synthetic-medication-catalogue'),
    ).toEqual({ status: 'unavailable', reason: 'transport-error' });
    expect(await networkFail.loader.loadBundle(sampleDescriptor)).toEqual({
      status: 'unavailable',
      reason: 'transport-error',
    });

    const serverError = createSameOriginCatalogueSource({
      expectedDataset: 'synthetic-medication-catalogue',
      decodeBundleBytes: strictDecode,
      fetchImpl: vi.fn(
        async () => new Response('Unavailable', { status: 503 }),
      ),
    });
    expect(
      await serverError.reader.getManifest('synthetic-medication-catalogue'),
    ).toEqual({ status: 'unavailable', reason: 'transport-error' });

    const notFound = createSameOriginCatalogueSource({
      expectedDataset: 'synthetic-medication-catalogue',
      decodeBundleBytes: strictDecode,
      fetchImpl: vi.fn(async () => new Response('Missing', { status: 404 })),
    });
    expect(
      await notFound.reader.getManifest('synthetic-medication-catalogue'),
    ).toEqual({ status: 'absent', reason: 'not-found' });

    const badJson = createSameOriginCatalogueSource({
      expectedDataset: 'synthetic-medication-catalogue',
      decodeBundleBytes: strictDecode,
      fetchImpl: vi.fn(async () => new Response('not-json', { status: 200 })),
    });
    expect(
      await badJson.reader.getManifest('synthetic-medication-catalogue'),
    ).toEqual({ status: 'unavailable', reason: 'invalid-response' });
  });

  it('rejects cross-origin or path-traversal descriptor URLs without calling fetch', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { loader } = createSameOriginCatalogueSource({
      expectedDataset: 'synthetic-medication-catalogue',
      decodeBundleBytes: strictDecode,
      fetchImpl: fetchMock,
    });

    for (const unsafeUrl of [
      'https://example.invalid/bundle.json',
      '//example.invalid/bundle.json',
      '/shell-test-catalogue/../secrets.json',
      '/shell-test-catalogue/bundle.json?token=1',
      '/other-route/bundle.json',
    ]) {
      expect(
        await loader.loadBundle({ ...sampleDescriptor, url: unsafeUrl }),
      ).toEqual({ status: 'unavailable', reason: 'invalid-response' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports invalid-response when strict UTF-8 decoding rejects malformed bundle bytes', async () => {
    const malformed = new Uint8Array([0xff, 0xfe, 0xfd]);
    const { loader } = createSameOriginCatalogueSource({
      expectedDataset: 'synthetic-medication-catalogue',
      decodeBundleBytes: strictDecode,
      fetchImpl: vi.fn(async () => new Response(malformed, { status: 200 })),
    });

    expect(await loader.loadBundle(sampleDescriptor)).toEqual({
      status: 'unavailable',
      reason: 'invalid-response',
    });
  });
});
