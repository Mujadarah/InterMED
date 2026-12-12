import type { DatasetStateSource, DatasetUpdateState } from '@intermed/domain';
import { expect, it } from 'vitest';
import {
  mockBootstrapProvider,
  productionBootstrapProvider,
} from '@intermed/data-access';
import { unavailablePreferencesService } from './preferences';
import { createServices } from './services';

const neverDownloaded: DatasetUpdateState = { status: 'never-downloaded' };
const dataset: DatasetStateSource = {
  getState: () => neverDownloaded,
  subscribe: () => () => {},
};

it('uses a substituted provider through the public contract', () => {
  const provider = {
    getInfo: () => ({
      label: 'Synthetic injected provider',
      referenceData: 'unavailable' as const,
    }),
  };
  expect(createServices({ mode: 'mock' }, provider, dataset).info.label).toBe(
    'Synthetic injected provider',
  );
});

it('starts with a mock provider without credentials or clinical data', () => {
  expect(
    createServices({ mode: 'mock' }, mockBootstrapProvider, dataset).info,
  ).toEqual({
    label: 'Contributor mock mode',
    referenceData: 'unavailable',
  });
});

it('exposes the injected local dataset state source unchanged', () => {
  const services = createServices(
    { mode: 'mock' },
    mockBootstrapProvider,
    dataset,
  );
  expect(services.dataset).toBe(dataset);
  expect(services.dataset.getState()).toEqual({ status: 'never-downloaded' });
});

it('exposes the injected local preferences service unchanged', () => {
  const services = createServices(
    { mode: 'mock' },
    mockBootstrapProvider,
    dataset,
    undefined,
    undefined,
    unavailablePreferencesService,
  );
  expect(services.preferences).toBe(unavailablePreferencesService);
});

it('supports production mode with published-catalogue metadata and honest unavailable interactions by default', () => {
  const services = createServices(
    {
      mode: 'production',
      publishedDatasets: {
        endpoint: 'https://fra.cloud.appwrite.io/v1',
        projectId: 'intermed-prod',
        publishedBucketId: 'published-datasets',
      },
    },
    productionBootstrapProvider,
    dataset,
  );
  expect(services.runtimeMode).toBe('production');
  expect(services.info).toEqual({
    label: 'Production published-catalogue mode',
    referenceData: 'published-catalogue',
  });
  expect(services.interactions?.describeProvider().rightsStatus).toBe(
    'not-permitted',
  );
});
