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
    VITE_APPWRITE_DATABASE_ID: 'intermed-public',
    VITE_APPWRITE_VERSIONS_TABLE_ID: 'dataset-versions',
    VITE_APPWRITE_BUNDLES_TABLE_ID: 'dataset-bundles',
  };

  it('accepts all six public identifiers together in mock mode', () => {
    expect(parseConfig(publicIdentifiers)).toEqual({
      mode: 'mock',
      publishedDatasets: {
        endpoint: 'https://fra.cloud.appwrite.io/v1',
        projectId: 'intermed-dev',
        publishedBucketId: 'published-datasets',
        databaseId: 'intermed-public',
        versionsTableId: 'dataset-versions',
        bundlesTableId: 'dataset-bundles',
      },
    });
  });

  it('accepts VITE_RUNTIME_MODE=published with all six public identifiers', () => {
    expect(
      parseConfig({
        ...publicIdentifiers,
        VITE_RUNTIME_MODE: 'published',
      }),
    ).toEqual({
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
  });

  it('rejects VITE_RUNTIME_MODE=published when identifiers are omitted or partial', () => {
    expect(() => parseConfig({ VITE_RUNTIME_MODE: 'published' })).toThrow(
      'Invalid public configuration',
    );
    for (const missingKey of Object.keys(publicIdentifiers)) {
      expect(
        () =>
          parseConfig({
            ...publicIdentifiers,
            VITE_RUNTIME_MODE: 'published',
            [missingKey]: undefined,
          }),
        `missing ${missingKey}`,
      ).toThrow('Invalid public configuration');
    }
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
    expect(() =>
      parseConfig({
        ...publicIdentifiers,
        VITE_APPWRITE_DATABASE_ID: undefined,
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
