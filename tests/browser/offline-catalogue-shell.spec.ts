import { expect, test } from '@playwright/test';
import { productionServer } from './production-server';

test('opt-in fictional catalogue installs online in the standard shell and supports search and detail offline after reopen', async ({
  page,
  context,
}) => {
  const server = await productionServer();
  server.revision('dataset-preview');
  try {
    // 1. Load the standard app shell online and wait for precache + controller.
    await page.goto(`${server.url}/status`);
    await expect(
      page
        .getByRole('complementary', { name: 'Application shell' })
        .getByText('Shell available offline', { exact: true }),
    ).toBeVisible();
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );

    // The fictional catalogue is opt-in: nothing is preloaded before user action.
    const datasetSection = page.getByTestId('dataset-section');
    await expect(datasetSection).toHaveAttribute(
      'data-dataset-state',
      'never-downloaded',
    );
    await expect(
      page.getByText('Synthetic development data — not for clinical use.'),
    ).toHaveCount(0);

    // 2. Explicitly install/bootstrap the fictional catalogue online.
    await page.getByRole('button', { name: 'Download dataset' }).click();
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');
    await expect(
      page.getByText('Synthetic development data — not for clinical use.'),
    ).toBeVisible();

    // 3. Verify online search in the standard shell.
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
        name: 'Open Fictivol dataset-controls-preview',
        exact: true,
      }),
    ).toBeVisible();

    // 4. Go offline, close the original tab, and reopen the app in a fresh page.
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

      // Reload while offline to confirm the cached shell survives offline reload.
      await reopened.reload();
      await expect(
        reopened.getByRole('heading', {
          name: 'A foundation for InterMED',
          level: 1,
        }),
      ).toBeVisible();

      // 5. Perform cached local search offline (commercial name + active ingredient).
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
          name: 'Open Placebex dataset-controls-preview',
          exact: true,
        }),
      ).toBeVisible();

      await searchbox.fill('fictivol');
      const fictivolLink = reopened.getByRole('link', {
        name: 'Open Fictivol dataset-controls-preview',
        exact: true,
      });
      await expect(fictivolLink).toBeVisible();

      // 6. Open the medication detail view offline and verify its cached content.
      await fictivolLink.click();
      await expect(
        reopened.getByRole('heading', {
          name: 'Fictivol dataset-controls-preview',
          level: 1,
        }),
      ).toBeVisible();
      await expect(
        reopened.getByRole('heading', { name: 'Identification', level: 2 }),
      ).toBeVisible();
      await expect(
        reopened.getByRole('heading', { name: 'Composition', level: 2 }),
      ).toBeVisible();
      for (const expectedText of [
        'Synthetic dataset',
        'Fictivolinum dataset-controls-preview',
        '500 mg',
        'fictional tablet dataset-controls-preview',
        'FICT-CIM-0001',
        'Synthetic development catalogue',
        'This document link needs an internet connection. It is unavailable while offline.',
      ]) {
        await expect(reopened.getByRole('main')).toContainText(expectedText);
      }

      // Reloading the detail route while offline must still render from cache.
      await reopened.reload();
      await expect(
        reopened.getByRole('heading', {
          name: 'Fictivol dataset-controls-preview',
          level: 1,
        }),
      ).toBeVisible();
      await expect(
        reopened.getByRole('link', { name: 'Back to results for fictivol' }),
      ).toBeVisible();

      // No app route or asset request reached the origin while offline.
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
