import { describe, expect, it } from 'vitest';
import { looksLikeCredential, parseConfig } from './config';

/**
 * Synthetic credential fixtures, assembled at runtime so no key-shaped literal
 * exists in this file for a secrets scanner to flag. Every value is fake and
 * only carries the shape under test.
 */
const syntheticStandardKey = ['standard', '_', 'f'.repeat(32)].join('');
const syntheticShortStandardKey = ['standard', '_', 'synthetic01'].join('');
const syntheticHexSecret = '01'.repeat(20);
const syntheticSlashBase64Secret = [
  'G'.repeat(30),
  '/',
  'H'.repeat(32),
  '=',
].join('');
const syntheticPlusSlashBase64Secret = [
  'G'.repeat(20),
  '+',
  'H'.repeat(20),
  '/',
  'J'.repeat(21),
  '=',
].join('');

describe('public configuration', () => {
  it('defaults to credential-free mock mode', () => {
    expect(parseConfig({})).toEqual({ mode: 'mock' });
  });
  it('rejects a live mode before it can enable external services', () => {
    expect(() => parseConfig({ VITE_RUNTIME_MODE: 'live' })).toThrow(
      'Invalid public configuration',
    );
  });
  it('rejects unknown public variables without echoing their values', () => {
    expect.assertions(2);
    try {
      parseConfig({ VITE_UNSUPPORTED_OPTION: 'unexpected-config-value' });
    } catch (error) {
      expect(String(error)).toContain('Invalid public configuration');
      expect(String(error)).not.toContain('unexpected-config-value');
    }
  });
  it('ignores unrelated host variables and accepts explicit mock mode', () => {
    expect(parseConfig({ PATH: 'host', VITE_RUNTIME_MODE: 'mock' })).toEqual({
      mode: 'mock',
    });
  });
});

describe('optional public reader identifiers', () => {
  const publicIdentifiers = {
    VITE_PUBLISHED_DATASETS_ENDPOINT: 'https://fra.cloud.appwrite.io/v1',
    VITE_APPWRITE_PROJECT_ID: 'intermed-dev',
    VITE_APPWRITE_PUBLISHED_BUCKET_ID: 'published-datasets',
  };

  it('accepts the public endpoint, project ID and bucket ID together', () => {
    expect(parseConfig(publicIdentifiers)).toEqual({
      mode: 'mock',
      publishedDatasets: {
        endpoint: 'https://fra.cloud.appwrite.io/v1',
        projectId: 'intermed-dev',
        publishedBucketId: 'published-datasets',
      },
    });
  });

  it('keeps credential-free mock mode when identifiers are set', () => {
    const config = parseConfig({
      ...publicIdentifiers,
      VITE_RUNTIME_MODE: 'mock',
    });
    expect(config.mode).toBe('mock');
  });

  it('rejects a partial reader configuration', () => {
    expect(() =>
      parseConfig({ VITE_APPWRITE_PROJECT_ID: 'intermed-dev' }),
    ).toThrow('Invalid public configuration');
    expect(() =>
      parseConfig({
        ...publicIdentifiers,
        VITE_APPWRITE_PUBLISHED_BUCKET_ID: undefined,
      }),
    ).toThrow('Invalid public configuration');
  });

  it('rejects non-https and credential-carrying endpoints', () => {
    for (const endpoint of [
      'http://fra.cloud.appwrite.io/v1',
      'https://user:pass@fra.cloud.appwrite.io/v1',
      'https://fra.cloud.appwrite.io/v1?key=value',
    ])
      expect(
        () =>
          parseConfig({
            ...publicIdentifiers,
            VITE_PUBLISHED_DATASETS_ENDPOINT: endpoint,
          }),
        endpoint,
      ).toThrow('Invalid public configuration');
  });

  it('rejects malformed identifiers', () => {
    for (const projectId of ['intermed dev', '-intermed', 'a'.repeat(40)])
      expect(
        () =>
          parseConfig({
            ...publicIdentifiers,
            VITE_APPWRITE_PROJECT_ID: projectId,
          }),
        projectId,
      ).toThrow('Invalid public configuration');
  });

  it('rejects credential-shaped values without echoing them', () => {
    expect.assertions(2);
    try {
      parseConfig({
        ...publicIdentifiers,
        VITE_APPWRITE_PROJECT_ID: syntheticShortStandardKey,
      });
    } catch (error) {
      expect(String(error)).toContain('Invalid public configuration');
      expect(String(error)).not.toContain(syntheticShortStandardKey);
    }
  });

  it('rejects slash-containing base64 credentials without echoing them', () => {
    for (const fixture of [
      syntheticSlashBase64Secret,
      syntheticPlusSlashBase64Secret,
    ]) {
      let caught: unknown;
      try {
        parseConfig({
          ...publicIdentifiers,
          VITE_PUBLISHED_DATASETS_ENDPOINT: `https://fra.cloud.appwrite.io/${fixture}`,
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeDefined();
      expect(String(caught)).toContain('Invalid public configuration');
      expect(String(caught)).not.toContain(fixture);
    }
  });

  it('recognises credential shapes and ignores public identifiers', () => {
    for (const value of [
      syntheticStandardKey,
      syntheticHexSecret,
      'a1B2'.repeat(15),
      syntheticSlashBase64Secret,
      syntheticPlusSlashBase64Secret,
    ])
      expect(looksLikeCredential(value), value).toBe(true);
    for (const value of [
      'intermed-dev',
      'published-datasets',
      'https://fra.cloud.appwrite.io/v1',
    ])
      expect(looksLikeCredential(value), value).toBe(false);
  });
});

describe('production runtime mode configuration', () => {
  const productionEnv = {
    VITE_RUNTIME_MODE: 'production',
    VITE_PUBLISHED_DATASETS_ENDPOINT: 'https://fra.cloud.appwrite.io/v1',
    VITE_APPWRITE_PROJECT_ID: 'intermed-prod',
    VITE_APPWRITE_PUBLISHED_BUCKET_ID: 'published-datasets',
  };

  it('accepts production mode with public published-dataset reader identifiers', () => {
    expect(parseConfig(productionEnv)).toEqual({
      mode: 'production',
      publishedDatasets: {
        endpoint: 'https://fra.cloud.appwrite.io/v1',
        projectId: 'intermed-prod',
        publishedBucketId: 'published-datasets',
      },
    });
  });

  it('rejects production mode without published-dataset reader identifiers', () => {
    expect(() => parseConfig({ VITE_RUNTIME_MODE: 'production' })).toThrow(
      'Invalid public configuration',
    );
  });

  it('accepts optional public table identifiers and HTTPS interaction proxy endpoint', () => {
    expect(
      parseConfig({
        ...productionEnv,
        VITE_PUBLISHED_DATASETS_DATABASE_ID: 'published-db',
        VITE_PUBLISHED_VERSIONS_TABLE_ID: 'versions',
        VITE_PUBLISHED_BUNDLES_TABLE_ID: 'bundles',
        VITE_INTERACTION_PROXY_ENDPOINT:
          'https://proxy.intermed.ro/v1/interactions',
      }),
    ).toEqual({
      mode: 'production',
      publishedDatasets: {
        endpoint: 'https://fra.cloud.appwrite.io/v1',
        projectId: 'intermed-prod',
        publishedBucketId: 'published-datasets',
        databaseId: 'published-db',
        versionsTableId: 'versions',
        bundlesTableId: 'bundles',
      },
      interactionProxyEndpoint: 'https://proxy.intermed.ro/v1/interactions',
    });
  });

  it('rejects non-HTTPS interaction proxy endpoints', () => {
    expect(() =>
      parseConfig({
        ...productionEnv,
        VITE_INTERACTION_PROXY_ENDPOINT:
          'http://proxy.intermed.ro/v1/interactions',
      }),
    ).toThrow('Invalid public configuration');
  });
});
