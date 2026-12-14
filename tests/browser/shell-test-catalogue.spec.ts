import { expect, test } from '@playwright/test';
import {
  buildAppwriteContractState,
  prepareAppwriteCatalogueVersion,
} from '../../apps/web/src/dev/shell-test-catalogue-files';
import { productionServer } from './production-server';

function appwritePaths(requests: readonly string[]): string[] {
  return requests
    .map((url) => new URL(url, 'http://localhost').pathname)
    .filter((pathname) => pathname.startsWith('/appwrite/v1/'));
}

test('first online open activates v1 via Appwrite TablesDB + Storage, subsequent online run detects and activates v2, and offline reopen retains search and detail', async ({
  page,
  context,
}) => {
  const server = await productionServer();
  server.revision('shell-test-catalogue');
  const v1 = await prepareAppwriteCatalogueVersion({
    label: 'shell-test-v1',
    publishedAt: '2026-01-01T00:00:00Z',
  });
  const v2 = await prepareAppwriteCatalogueVersion({
    label: 'shell-test-v2',
    publishedAt: '2026-01-02T00:00:00Z',
  });
  server.catalogue({
    kind: 'custom',
    state: buildAppwriteContractState([v1]),
  });

  try {
    // 1. First online open: clean profile downloads once via Appwrite TablesDB + Storage
    //    and activates automatically without any manual picker or import click.
    await page.goto(`${server.url}/`);
    await expect(
      page
        .getByRole('complementary', { name: 'Application shell' })
        .getByText('Shell available offline', { exact: true }),
    ).toBeVisible();
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );

    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Development status' })
      .click();
    const datasetSection = page.getByTestId('dataset-section');
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');
    await expect(
      page.getByText('Synthetic development data — not for clinical use.'),
    ).toBeVisible();
    await expect(datasetSection).toContainText('synthetic-shell-test-v1');

    expect(appwritePaths(server.requests)).toEqual([
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-bundles/rows',
      `/appwrite/v1/storage/buckets/published-datasets/files/${v1.fileId}/view`,
    ]);

    // Verify online search works with v1.
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Medication search' })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Local medication search' }),
    ).toBeVisible();
    await page.getByRole('searchbox').fill('fictivol');
    await expect(
      page.getByRole('link', {
        name: 'Open Fictivol shell-test-v1',
        exact: true,
      }),
    ).toBeVisible();

    // Online reload with no new version checks TablesDB versions only (no bundle re-download).
    const requestsBeforeSameVersionReload = server.requests.length;
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Local medication search' }),
    ).toBeVisible();
    await expect
      .poll(() =>
        appwritePaths(server.requests.slice(requestsBeforeSameVersionReload)),
      )
      .toEqual([
        '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
      ]);

    // 2. Subsequent online run with a newer version published: automatically detects v2
    //    via TablesDB, verifies manifest + bundle, and activates v2 without any manual click.
    server.catalogue({
      kind: 'custom',
      state: buildAppwriteContractState([v1, v2]),
    });
    const requestsBeforeV2Run = server.requests.length;
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Local medication search' }),
    ).toBeVisible();
    await page.getByRole('searchbox').fill('fictivol');
    await expect(
      page.getByRole('link', {
        name: 'Open Fictivol shell-test-v2',
        exact: true,
      }),
    ).toBeVisible();
    expect(appwritePaths(server.requests.slice(requestsBeforeV2Run))).toEqual([
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-bundles/rows',
      `/appwrite/v1/storage/buckets/published-datasets/files/${v2.fileId}/view`,
    ]);

    // 3. Offline reopen: retains search and medication detail with zero catalogue network.
    server.failure('offline');
    await context.setOffline(true);
    const requestsAfterOffline = server.requests.length;

    await page.close();
    const reopened = await context.newPage();
    try {
      await reopened.goto(`${server.url}/`);
      await expect(
        reopened.getByRole('heading', {
          name: 'A foundation for InterMED',
          level: 1,
        }),
      ).toBeVisible();

      await reopened
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: 'Medication search' })
        .click();
      await expect(
        reopened.getByRole('heading', { name: 'Local medication search' }),
      ).toBeVisible();

      const searchbox = reopened.getByRole('searchbox');
      await searchbox.fill('placebexium');
      await expect(
        reopened.getByRole('link', {
          name: 'Open Placebex shell-test-v2',
          exact: true,
        }),
      ).toBeVisible();

      await searchbox.fill('fictivol');
      const fictivolLink = reopened.getByRole('link', {
        name: 'Open Fictivol shell-test-v2',
        exact: true,
      });
      await expect(fictivolLink).toBeVisible();

      await fictivolLink.click();
      await expect(
        reopened.getByRole('heading', {
          name: 'Fictivol shell-test-v2',
          level: 1,
        }),
      ).toBeVisible();
      for (const expectedText of [
        'Synthetic dataset',
        'Fictivolinum shell-test-v2',
        '500 mg',
        'fictional tablet shell-test-v2',
        'FICT-CIM-0001',
        'Synthetic development catalogue',
        'This document link needs an internet connection. It is unavailable while offline.',
      ]) {
        await expect(reopened.getByRole('main')).toContainText(expectedText);
      }

      // Reloading the detail route while offline still renders from IndexedDB + shell cache.
      await reopened.reload();
      await expect(
        reopened.getByRole('heading', {
          name: 'Fictivol shell-test-v2',
          level: 1,
        }),
      ).toBeVisible();

      // Zero catalogue or app requests reached the server while offline.
      expect(
        server.requests
          .slice(requestsAfterOffline)
          .filter((path) => path !== '/sw.js'),
      ).toEqual([]);
    } finally {
      await reopened.close();
    }
  } finally {
    await server.close();
  }
});

test('ordinary initial Appwrite outage fails honestly and recovers once the endpoint is healthy', async ({
  page,
}) => {
  const server = await productionServer();
  server.revision('shell-test-catalogue');
  server.catalogue({ kind: 'http-503' });
  try {
    await page.goto(`${server.url}/status`);
    const datasetSection = page.getByTestId('dataset-section');
    await expect(datasetSection).toHaveAttribute(
      'data-dataset-state',
      'update-failed',
    );
    await expect(datasetSection.getByRole('alert')).toContainText(
      'No medication dataset is downloaded yet.',
    );

    // Restore the Appwrite fixture endpoint and retry download.
    server.catalogue({ kind: 'default' });
    await page.getByRole('button', { name: 'Retry download' }).click();
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');
    await expect(
      page.getByText('Synthetic development data — not for clinical use.'),
    ).toBeVisible();

    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Medication search' })
      .click();
    await page.getByRole('searchbox').fill('fictivol');
    await expect(
      page.getByRole('link', {
        name: 'Open Fictivol shell-test-v1',
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    await server.close();
  }
});

test('corrupt or unreachable new version leaves the last valid local catalogue live, and recovery activates the valid update', async ({
  page,
}) => {
  const server = await productionServer();
  server.revision('shell-test-catalogue');
  const v1 = await prepareAppwriteCatalogueVersion({
    label: 'shell-test-v1',
    publishedAt: '2026-01-01T00:00:00Z',
  });
  const validV2 = await prepareAppwriteCatalogueVersion({
    label: 'shell-test-v2',
    publishedAt: '2026-01-02T00:00:00Z',
  });
  // Tamper one character of the v2 Storage payload while preserving byte length
  // so SHA-256 transport checksum verification rejects it before activation.
  const tamperedBundleText = validV2.bundleText.replace(
    'Fictivol shell-test-v2',
    'Fictivol shell-test-XX',
  );
  expect(tamperedBundleText).not.toBe(validV2.bundleText);
  expect(new TextEncoder().encode(tamperedBundleText).byteLength).toBe(
    new TextEncoder().encode(validV2.bundleText).byteLength,
  );
  const corruptV2 = {
    ...validV2,
    bundleText: tamperedBundleText,
  };

  server.catalogue({
    kind: 'custom',
    state: buildAppwriteContractState([v1]),
  });

  try {
    // 1. Clean profile automatically downloads and activates v1.
    await page.goto(`${server.url}/status`);
    const datasetSection = page.getByTestId('dataset-section');
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');
    await expect(datasetSection).toContainText('synthetic-shell-test-v1');

    // 2. Publish a corrupt v2 Storage payload: subsequent online run detects v2,
    //    rejects it during verification, and keeps v1 live.
    server.catalogue({
      kind: 'custom',
      state: buildAppwriteContractState([v1, corruptV2]),
    });
    await page.reload();
    await expect(datasetSection).toHaveAttribute(
      'data-dataset-state',
      'update-failed',
    );
    await expect(datasetSection.getByRole('alert')).toContainText(
      'the download was corrupted',
    );
    await expect(datasetSection.getByRole('alert')).toContainText(
      'The previously downloaded dataset is kept.',
    );

    // Search must still serve v1 cleanly.
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Medication search' })
      .click();
    await page.getByRole('searchbox').fill('fictivol');
    await expect(
      page.getByRole('link', {
        name: 'Open Fictivol shell-test-v1',
        exact: true,
      }),
    ).toBeVisible();

    // 3. Unreachable Appwrite endpoint (HTTP 503) on subsequent online run also preserves v1.
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Development status' })
      .click();
    server.catalogue({ kind: 'http-503' });
    await page.reload();
    await expect(datasetSection).toHaveAttribute(
      'data-dataset-state',
      'update-failed',
    );
    await expect(datasetSection.getByRole('alert')).toContainText(
      'The previously downloaded dataset is kept.',
    );

    // 4. Recover with the valid v2 Appwrite publication: subsequent online run activates v2.
    server.catalogue({
      kind: 'custom',
      state: buildAppwriteContractState([v1, validV2]),
    });
    await page.reload();
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');
    await expect(datasetSection).toContainText('synthetic-shell-test-v2');

    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Medication search' })
      .click();
    await page.getByRole('searchbox').fill('fictivol');
    await expect(
      page.getByRole('link', {
        name: 'Open Fictivol shell-test-v2',
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    await server.close();
  }
});
