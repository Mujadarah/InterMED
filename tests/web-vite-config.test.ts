import { describe, expect, it } from 'vitest';
import {
  clientReleaseVersion,
  localStoreHarnessPlugin,
  productionShellCsp,
  publishedConnectOrigin,
} from '../apps/web/vite.config';

describe('published-mode Vite CSP and client version helpers', () => {
  it('exposes the semver from apps/web/package.json', () => {
    expect(clientReleaseVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('keeps connect-src self-only in mock mode and adds only the endpoint origin in published mode', () => {
    expect(publishedConnectOrigin({ mode: 'mock' })).toBeUndefined();
    const publishedOrigin = publishedConnectOrigin({
      mode: 'published',
      publishedDatasets: {
        endpoint: 'https://fra.cloud.appwrite.io/v1',
        projectId: 'intermed-dev',
        publishedBucketId: 'published-datasets',
        databaseId: 'intermed-public',
        versionsTableId: 'dataset-versions',
        bundlesTableId: 'dataset-bundles',
      },
    });
    expect(publishedOrigin).toBe('https://fra.cloud.appwrite.io');

    const mockPlugin = productionShellCsp();
    const mockTransform = mockPlugin.transformIndexHtml;
    if (!mockTransform || typeof mockTransform !== 'object')
      throw new Error('Expected an index HTML transform plugin');
    const mockTags = mockTransform.handler.call(
      {} as ThisParameterType<typeof mockTransform.handler>,
      '<html></html>',
      {} as Parameters<typeof mockTransform.handler>[1],
    );
    expect(mockTags).toEqual([
      expect.objectContaining({
        tag: 'meta',
        attrs: expect.objectContaining({
          'http-equiv': 'Content-Security-Policy',
          content: expect.stringContaining("connect-src 'self';"),
        }),
      }),
    ]);

    const publishedPlugin = productionShellCsp({
      connectOrigin: publishedOrigin,
    });
    const publishedTransform = publishedPlugin.transformIndexHtml;
    if (!publishedTransform || typeof publishedTransform !== 'object')
      throw new Error('Expected an index HTML transform plugin');
    const publishedTags = publishedTransform.handler.call(
      {} as ThisParameterType<typeof publishedTransform.handler>,
      '<html></html>',
      {} as Parameters<typeof publishedTransform.handler>[1],
    );
    expect(publishedTags).toEqual([
      expect.objectContaining({
        tag: 'meta',
        attrs: expect.objectContaining({
          'http-equiv': 'Content-Security-Policy',
          content: expect.stringContaining(
            "connect-src 'self' https://fra.cloud.appwrite.io;",
          ),
        }),
      }),
    ]);
  });
});

describe('local-store harness Vite plugin', () => {
  it('does not include the harness in a production build even when the flag is inherited', () => {
    const plugin = localStoreHarnessPlugin('production', {
      INTERMED_LOCAL_STORE_HARNESS: '1',
    });
    const transform = plugin.transformIndexHtml;

    if (!transform || typeof transform !== 'object') {
      throw new Error('Expected an index HTML transform plugin');
    }

    expect(
      transform.handler.call(
        {} as ThisParameterType<typeof transform.handler>,
        '<html></html>',
        {} as Parameters<typeof transform.handler>[1],
      ),
    ).toEqual([]);
  });

  it('includes the harness only for the explicit harness mode', () => {
    const plugin = localStoreHarnessPlugin('harness', {
      INTERMED_LOCAL_STORE_HARNESS: '1',
    });
    const transform = plugin.transformIndexHtml;

    if (!transform || typeof transform !== 'object') {
      throw new Error('Expected an index HTML transform plugin');
    }

    expect(
      transform.handler.call(
        {} as ThisParameterType<typeof transform.handler>,
        '<html></html>',
        {} as Parameters<typeof transform.handler>[1],
      ),
    ).toEqual([
      {
        tag: 'script',
        attrs: {
          type: 'module',
          src: '/src/dev/local-store-harness.ts',
        },
        injectTo: 'head-prepend',
      },
    ]);
  });
});
