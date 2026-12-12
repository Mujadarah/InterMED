import type { DatasetStateSource, DatasetUpdateState } from '@intermed/domain';
import { expect, it } from 'vitest';
import { mockBootstrapProvider } from '@intermed/data-access';
import { unavailablePreferencesService } from './preferences';
import {
  createServices,
  disabledDatasetUpdateActions,
  type DatasetUpdateActions,
} from './services';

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
  expect(services.datasetUpdates).toBe(disabledDatasetUpdateActions);
});

it('supports published mode with enabled DatasetUpdateActions', () => {
  const updates: DatasetUpdateActions = {
    enabled: true,
    checkForUpdate: async () => neverDownloaded,
    downloadAndActivate: async () => neverDownloaded,
  };
  const services = createServices(
    {
      mode: 'published',
      publishedDatasets: {
        endpoint: 'https://fra.cloud.appwrite.io/v1',
        projectId: 'intermed-dev',
        publishedBucketId: 'published-datasets',
        databaseId: 'intermed-public',
        versionsTableId: 'dataset-versions',
        bundlesTableId: 'dataset-bundles',
      },
    },
    mockBootstrapProvider,
    dataset,
    undefined,
    undefined,
    undefined,
    1,
    updates,
  );
  expect(services.runtimeMode).toBe('published');
  expect(services.datasetUpdates).toBe(updates);
});
