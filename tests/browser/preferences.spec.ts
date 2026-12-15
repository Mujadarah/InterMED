import { appendFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { medicationPath } from '../../apps/web/src/presentation/medication-path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { LocalStoreHarness } from '../../apps/web/src/dev/local-store-harness';
import { productionServer } from './production-server';

type HarnessWindow = Window & {
  __intermedLocalStoreHarness: LocalStoreHarness;
};

const HARNESS_TIMEOUT = { timeout: 5_000 };

async function harnessReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      Boolean(
        (window as unknown as Partial<HarnessWindow>)
          .__intermedLocalStoreHarness,
      ),
    undefined,
    HARNESS_TIMEOUT,
  );
}

async function startWithAlpha(page: Page, serverUrl: string) {
  await page.goto(`${serverUrl}/status`);
  await expect(
    page
      .getByRole('complementary', { name: 'Application shell' })
      .getByText('Shell available offline', { exact: true }),
  ).toBeVisible();
  await harnessReady(page);
  const alpha = await page.evaluate(async () => {
    const harness = (window as unknown as HarnessWindow)
      .__intermedLocalStoreHarness;
    return harness.stageAndActivate('alpha');
  });
  await expect(page.getByTestId('dataset-section')).toHaveAttribute(
    'data-dataset-state',
    'ready',
  );
  return alpha;
}

async function addFavoriteFromSearch(
  page: Page,
  serverUrl: string,
  query: string,
  resultName: string,
) {
  await page.goto(`${serverUrl}/search`);
  const input = page.getByRole('searchbox');
  await expect(input).toBeEnabled();
  await input.fill(query);
  const result = page.getByRole('link', {
    name: `Open ${resultName}`,
    exact: false,
  });
  await expect(result).toBeVisible();
  await result.click();
  await expect(
    page.getByRole('heading', { name: resultName, level: 1 }),
  ).toBeVisible();
  const toggle = page.getByRole('button', { name: 'Favorite' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
}

async function readExportUiSnapshot(page: Page) {
  try {
    return await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('button')];
      const downloadBtn = buttons.find(
        (btn) => btn.textContent?.trim() === 'Download preferences',
      );
      const actions = document.querySelector('.preferences-actions');
      const dataset = document.querySelector('[data-testid="dataset-section"]');
      return {
        ts: Date.now(),
        url: location.href,
        buttonDisabled: downloadBtn?.disabled ?? null,
        buttonAriaBusy: downloadBtn?.getAttribute('aria-busy') ?? null,
        actionsAriaBusy: actions?.getAttribute('aria-busy') ?? null,
        datasetState: dataset?.getAttribute('data-dataset-state') ?? null,
        statusText:
          document.querySelector('.preferences-status')?.textContent ?? null,
        alertText:
          document.querySelector('[role="alert"]')?.textContent ?? null,
      };
    });
  } catch (caught) {
    return {
      ts: Date.now(),
      snapshotError: caught instanceof Error ? caught.message : String(caught),
    };
  }
}

function startPreferencesExportDiag(page: Page, testInfo: TestInfo) {
  const startedAt = Date.now();
  const consoleEvents: Array<{ ts: number; type: string; text: string }> = [];
  const pageErrors: Array<{ ts: number; message: string }> = [];
  const downloadEvents: Array<{ ts: number; suggestedFilename: string }> = [];
  let beforeClick: Record<string, unknown> | null = null;

  const onConsole = (msg: { type(): string; text(): string }) => {
    consoleEvents.push({ ts: Date.now(), type: msg.type(), text: msg.text() });
  };
  const onPageError = (err: Error) => {
    pageErrors.push({ ts: Date.now(), message: err.message });
  };
  const onDownload = (dl: { suggestedFilename(): string }) => {
    downloadEvents.push({
      ts: Date.now(),
      suggestedFilename: dl.suggestedFilename(),
    });
  };
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  page.on('download', onDownload);

  return {
    async markBeforeClick() {
      beforeClick = await readExportUiSnapshot(page);
    },
    async flush(outcome: string) {
      const afterSnapshot = await readExportUiSnapshot(page);
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('download', onDownload);
      const summary = {
        project: testInfo.project.name,
        repeatEachIndex: testInfo.repeatEachIndex,
        startedAt,
        finishedAt: Date.now(),
        outcome,
        beforeClick,
        afterSnapshot,
        downloadEvents,
        pageErrors,
        consoleEvents,
      };
      const serialized = `${JSON.stringify(summary)}\n`;
      console.info('[diag:preferences-webkit-phone]', serialized.trim());
      try {
        await mkdir(resolve('test-results'), { recursive: true });
        await appendFile(
          resolve('test-results', 'diag-preferences-webkit-phone.log'),
          serialized,
          'utf8',
        );
      } catch {
        /* Diagnostic file write is best-effort. */
      }
      try {
        await testInfo.attach('diag-preferences-webkit-phone.log', {
          body: Buffer.from(serialized, 'utf8'),
          contentType: 'application/json',
        });
      } catch {
        /* Test attachment is best-effort on teardown. */
      }
    },
  };
}

test.describe.serial('local favorites and recent searches', () => {
  test('keeps a favorite across reload and opens it while offline', async ({
    page,
  }) => {
    const server = await productionServer();
    server.revision('harness');
    const dataRequests: string[] = [];
    page.on('request', (request) => {
      if (
        request.resourceType() === 'fetch' ||
        request.resourceType() === 'xhr'
      )
        if (new URL(request.url()).pathname !== '/sw.js')
          dataRequests.push(request.url());
    });
    try {
      const alpha = await startWithAlpha(page, server.url);
      await addFavoriteFromSearch(
        page,
        server.url,
        'fictivol',
        'Fictivol alpha',
      );
      await addFavoriteFromSearch(
        page,
        server.url,
        'placebex',
        'Placebex alpha',
      );

      await page.reload();
      await expect(
        page.getByRole('button', { name: 'Favorite' }),
      ).toHaveAttribute('aria-pressed', 'true');

      await page.context().setOffline(true);
      await page.getByRole('link', { name: 'Favorites' }).click();
      const fictivolFavorite = page.getByRole('link', {
        name: 'Fictivol alpha',
      });
      const placebexFavorite = page.getByRole('link', {
        name: 'Placebex alpha',
      });
      await expect(fictivolFavorite).toBeVisible();
      await expect(placebexFavorite).toBeVisible();
      expect(
        (await fictivolFavorite.boundingBox())?.height ?? 0,
      ).toBeGreaterThanOrEqual(44);
      await fictivolFavorite.click();
      await expect(
        page.getByRole('heading', { name: 'Fictivol alpha', level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Favorite' }),
      ).toHaveAttribute('aria-pressed', 'true');

      const beta = await page.evaluate(async () => {
        const harness = (window as unknown as HarnessWindow)
          .__intermedLocalStoreHarness;
        return harness.stageAndActivate('beta', {
          omitProductKeys: ['SP-FICTIVOL'],
        });
      });
      expect(beta.productIds['SP-PLACEBEX']).toBe(
        alpha.productIds['SP-PLACEBEX'],
      );
      await page.getByRole('link', { name: 'Favorites' }).click();
      await expect(
        page.getByText('No longer in the active dataset.'),
      ).toBeVisible();
      await expect(
        page.getByText(/Removed on \d{4}-\d{2}-\d{2}\./),
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Fictivol alpha' }),
      ).toHaveCount(0);
      await expect(
        page.getByRole('link', { name: 'Placebex beta' }),
      ).toHaveAttribute(
        'href',
        medicationPath(beta.productIds['SP-PLACEBEX'] ?? ''),
      );
      await expect(page.getByText(/similar product/i)).toHaveCount(0);
      expect(dataRequests).toEqual([]);
    } finally {
      await server.close();
    }
  });

  test('reconciles a removed synthetic product without remapping a present favorite', async ({
    page,
  }) => {
    const server = await productionServer();
    server.revision('harness');
    try {
      const alpha = await startWithAlpha(page, server.url);
      await addFavoriteFromSearch(
        page,
        server.url,
        'fictivol',
        'Fictivol alpha',
      );
      await addFavoriteFromSearch(
        page,
        server.url,
        'placebex',
        'Placebex alpha',
      );

      const beta = await page.evaluate(async () => {
        const harness = (window as unknown as HarnessWindow)
          .__intermedLocalStoreHarness;
        return harness.stageAndActivate('beta', {
          omitProductKeys: ['SP-FICTIVOL'],
        });
      });
      expect(beta.productIds['SP-PLACEBEX']).toBe(
        alpha.productIds['SP-PLACEBEX'],
      );
      await page.goto(`${server.url}/favorites`);

      await expect(
        page.getByText('Fictivol alpha', { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText('No longer in the active dataset.', { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(/Removed on \d{4}-\d{2}-\d{2}\./),
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Fictivol alpha' }),
      ).toHaveCount(0);

      const stillPresent = page.getByRole('link', { name: 'Placebex beta' });
      await expect(stillPresent).toBeVisible();
      await expect(stillPresent).toHaveAttribute(
        'href',
        medicationPath(beta.productIds['SP-PLACEBEX'] ?? ''),
      );
      await expect(page.getByText(/similar product/i)).toHaveCount(0);
    } finally {
      await server.close();
    }
  });

  test('persists opened searches and clears them with keyboard-accessible confirmation', async ({
    page,
  }) => {
    const server = await productionServer();
    server.revision('harness');
    try {
      await startWithAlpha(page, server.url);
      await page.goto(`${server.url}/search`);
      const input = page.getByRole('searchbox');
      await input.fill('fictivol');
      await page.getByRole('link', { name: /Open Fictivol alpha/ }).click();
      await expect(
        page.getByRole('heading', { name: 'Fictivol alpha', level: 1 }),
      ).toBeVisible();
      await page
        .getByRole('link', { name: 'Back to results for fictivol' })
        .click();
      await expect(input).toHaveValue('fictivol');
      await input.fill('');
      await expect(page).toHaveURL(`${server.url}/search`);
      const recent = page.getByRole('button', {
        name: 'Search again for fictivol',
      });
      await expect(recent).toBeVisible();

      await page.reload();
      await expect(
        page.getByRole('button', { name: 'Search again for fictivol' }),
      ).toBeVisible();
      await page
        .getByRole('button', { name: 'Search again for fictivol' })
        .click();
      await expect(page.getByRole('searchbox')).toHaveValue('fictivol');
      await expect(
        page.getByRole('heading', { name: 'Local medication search' }),
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: /Open Fictivol alpha/ }),
      ).toBeVisible();
      await expect(page).toHaveURL(/\/search\?q=fictivol$/);

      const searchInput = page.getByRole('searchbox');
      await searchInput.fill('');
      await expect(page).toHaveURL(`${server.url}/search`);
      const clearButton = page.getByRole('button', {
        name: 'Clear recent searches',
      });
      await clearButton.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('alertdialog', {
        name: 'Clear recent searches?',
      });
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole('button', { name: 'Cancel' }),
      ).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(clearButton).toBeFocused();

      await clearButton.click();
      const reopenedDialog = page.getByRole('alertdialog', {
        name: 'Clear recent searches?',
      });
      await reopenedDialog
        .getByRole('button', { name: 'Clear searches' })
        .click();
      await expect(page.getByText('No recent searches yet.')).toBeVisible();
      await page.reload();
      await expect(page.getByText('No recent searches yet.')).toBeVisible();
    } finally {
      await server.close();
    }
  });

  test('exports and restores medication favorites without importing recent searches', async ({
    page,
  }, testInfo) => {
    const server = await productionServer();
    server.revision('harness');
    try {
      await startWithAlpha(page, server.url);
      await addFavoriteFromSearch(
        page,
        server.url,
        'fictivol',
        'Fictivol alpha',
      );
      await addFavoriteFromSearch(
        page,
        server.url,
        'placebex',
        'Placebex alpha',
      );

      await page.goto(`${server.url}/status`);
      const exportDiag = startPreferencesExportDiag(page, testInfo);
      let downloadPath: string | null = null;
      let exportOutcome = 'completed';
      try {
        await exportDiag.markBeforeClick();
        const downloadPromise = page.waitForEvent('download');
        await page
          .getByRole('button', { name: 'Download preferences' })
          .click();
        const download = await downloadPromise;
        downloadPath = await download.path();
        expect(downloadPath).toBeTruthy();
      } catch (caught) {
        exportOutcome = `error:${caught instanceof Error ? caught.message : String(caught)}`;
        throw caught;
      } finally {
        await exportDiag.flush(exportOutcome);
      }

      await page.getByRole('button', { name: 'Clear all local data' }).click();
      const clearDialog = page.getByRole('alertdialog', {
        name: 'Clear all local data?',
      });
      await clearDialog
        .getByRole('button', { name: 'Clear all local data' })
        .click();
      await expect(
        page.getByText('Local data cleared from this browser.'),
      ).toBeVisible();

      const fileInput = page.getByLabel(
        'Choose InterMED preferences backup file',
      );
      await fileInput.setInputFiles(downloadPath!);

      const restoreDialog = page.getByRole('alertdialog', {
        name: 'Restore medication favorites?',
      });
      await expect(restoreDialog).toBeVisible();
      await expect(restoreDialog).toContainText(
        'This backup contains 2 medication favorites: 2 new will be added and 0 already saved will be kept unchanged. Recent searches are not imported.',
      );
      await restoreDialog
        .getByRole('button', { name: 'Restore favorites' })
        .click();
      await expect(
        page.getByText(
          'Restored 2 medication favorites (0 already saved kept unchanged).',
        ),
      ).toBeVisible();

      // Without an active dataset, restored favorites are marked not checkable.
      await page.goto(`${server.url}/favorites`);
      await expect(
        page.getByText(
          'No active dataset is available. Favorites are not checkable.',
        ),
      ).toBeVisible();
      await expect(page.getByText('Status: Not checkable.')).toHaveCount(2);

      // Activating a dataset reconciles present and removed favorites cleanly.
      await page.goto(`${server.url}/status`);
      await harnessReady(page);
      await page.evaluate(async () => {
        const harness = (window as unknown as HarnessWindow)
          .__intermedLocalStoreHarness;
        return harness.stageAndActivate('beta', {
          omitProductKeys: ['SP-FICTIVOL'],
        });
      });

      await page.goto(`${server.url}/favorites`);
      await expect(
        page.getByRole('link', { name: 'Placebex beta' }),
      ).toBeVisible();
      await expect(
        page.getByText('No longer in the active dataset.'),
      ).toBeVisible();
      await expect(
        page.getByText('Saved medication', { exact: true }),
      ).toBeVisible();

      // Recent searches from the backup were not imported.
      await page.goto(`${server.url}/search`);
      await expect(page.getByText('No recent searches yet.')).toBeVisible();

      // Re-uploading the same backup is idempotent (0 new, 2 already saved).
      await page.goto(`${server.url}/status`);
      await page
        .getByLabel('Choose InterMED preferences backup file')
        .setInputFiles(downloadPath!);
      const secondDialog = page.getByRole('alertdialog', {
        name: 'Restore medication favorites?',
      });
      await expect(secondDialog).toContainText(
        'This backup contains 2 medication favorites: 0 new will be added and 2 already saved will be kept unchanged. Recent searches are not imported.',
      );
      await secondDialog.getByRole('button', { name: 'Cancel' }).click();
    } finally {
      await server.close();
    }
  });
});
