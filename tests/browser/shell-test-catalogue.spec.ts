import { expect, test } from '@playwright/test';
import { prepareShellTestCatalogueFiles } from '../../apps/web/src/dev/shell-test-catalogue-files';
import { productionServer } from './production-server';

function catalogueRequests(requests: readonly string[]): string[] {
  return requests.filter((path) => path.startsWith('/shell-test-catalogue/'));
}

test('shell-test-catalogue automatically downloads and activates once over same-origin HTTP and persists offline across reopen', async ({
  page,
  context,
}) => {
  const server = await productionServer();
  server.revision('shell-test-catalogue');
  try {
    // 1. Open the standard app online with a clean profile: no manual picker or click.
    await page.goto(`${server.url}/`);
    await expect(
      page
        .getByRole('complementary', { name: 'Application shell' })
        .getByText('Shell available offline', { exact: true }),
    ).toBeVisible();
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );

    // Navigate to /status and confirm automatic activation without any manual click.
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Development status' })
      .click();
    const datasetSection = page.getByTestId('dataset-section');
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');
    await expect(
      page.getByText('Synthetic development data — not for clinical use.'),
    ).toBeVisible();

    // Actual same-origin HTTP requests occurred once for manifest, descriptor, and bundle.
    expect(catalogueRequests(server.requests)).toEqual([
      '/shell-test-catalogue/manifest.json',
      '/shell-test-catalogue/descriptor.json',
      '/shell-test-catalogue/bundle.json',
    ]);

    // 2. Verify online search works with the automatically activated fictional catalogue.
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

    // 3. Reload online once: must NOT re-download the catalogue when already active.
    const requestsBeforeOnlineReload = server.requests.length;
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Local medication search' }),
    ).toBeVisible();
    expect(
      catalogueRequests(server.requests.slice(requestsBeforeOnlineReload)),
    ).toEqual([]);

    // 4. Close and reopen offline: search and medication detail work with zero catalogue network.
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
          name: 'Open Placebex shell-test-v1',
          exact: true,
        }),
      ).toBeVisible();

      await searchbox.fill('fictivol');
      const fictivolLink = reopened.getByRole('link', {
        name: 'Open Fictivol shell-test-v1',
        exact: true,
      });
      await expect(fictivolLink).toBeVisible();

      await fictivolLink.click();
      await expect(
        reopened.getByRole('heading', {
          name: 'Fictivol shell-test-v1',
          level: 1,
        }),
      ).toBeVisible();
      for (const expectedText of [
        'Synthetic dataset',
        'Fictivolinum shell-test-v1',
        '500 mg',
        'fictional tablet shell-test-v1',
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
          name: 'Fictivol shell-test-v1',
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

test('ordinary initial network failure fails honestly and recovers once the catalogue route is healthy', async ({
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

    // Recover the same-origin catalogue route and retry download.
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

test('invalid and failed downloads never replace a usable local catalogue, and recovery activates the valid update', async ({
  page,
}) => {
  const server = await productionServer();
  server.revision('shell-test-catalogue');
  const v2Files = await prepareShellTestCatalogueFiles('shell-test-v2');
  // Tamper one character of the v2 bundle while preserving byte length so
  // SHA-256 transport checksum verification rejects it.
  const tamperedV2Bundle = v2Files.bundleJson.replace(
    'Fictivol shell-test-v2',
    'Fictivol shell-test-XX',
  );
  expect(tamperedV2Bundle).not.toBe(v2Files.bundleJson);
  expect(new TextEncoder().encode(tamperedV2Bundle).byteLength).toBe(
    new TextEncoder().encode(v2Files.bundleJson).byteLength,
  );

  try {
    // 1. Clean profile automatically downloads and activates v1.
    await page.goto(`${server.url}/status`);
    const datasetSection = page.getByTestId('dataset-section');
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');

    // 2. Serve a tampered v2 bundle (checksum mismatch): must fail and keep v1 usable.
    server.catalogue({
      kind: 'custom',
      manifestJson: v2Files.manifestJson,
      descriptorJson: v2Files.descriptorJson,
      bundleJson: tamperedV2Bundle,
    });
    await page.getByRole('button', { name: 'Check for updates' }).click();
    await expect(datasetSection).toHaveAttribute(
      'data-dataset-state',
      'update-available',
    );
    await page.getByRole('button', { name: 'Update dataset' }).click();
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

    // Search and detail must still serve v1 cleanly.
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

    // 3. Ordinary network failure during update retry must also preserve v1.
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Development status' })
      .click();
    server.catalogue({ kind: 'http-503' });
    await page.getByRole('button', { name: 'Retry download' }).click();
    await expect(datasetSection).toHaveAttribute(
      'data-dataset-state',
      'update-failed',
    );
    await expect(datasetSection.getByRole('alert')).toContainText(
      'The previously downloaded dataset is kept.',
    );

    // 4. Recover with the valid server-prepared v2 catalogue: retry activates v2.
    server.catalogue({
      kind: 'custom',
      manifestJson: v2Files.manifestJson,
      descriptorJson: v2Files.descriptorJson,
      bundleJson: v2Files.bundleJson,
    });
    await page.getByRole('button', { name: 'Retry download' }).click();
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');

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
