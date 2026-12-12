import { expect, test, type Page } from '@playwright/test';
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

test.describe.serial('local interaction check and detail handoff', () => {
  test('hands off a product from medication detail, expands combination ingredients, and reports synthetic interactions without persistence', async ({
    page,
  }) => {
    const server = await productionServer();
    server.revision('harness');
    const dataRequests: string[] = [];
    page.on('request', (request) => {
      if (
        request.resourceType() === 'fetch' ||
        request.resourceType() === 'xhr'
      ) {
        if (new URL(request.url()).pathname !== '/sw.js') {
          dataRequests.push(request.url());
        }
      }
    });

    try {
      await startWithAlpha(page, server.url);

      // Open Fictivol alpha from search and hand off to interaction check.
      await page.goto(`${server.url}/search`);
      const searchInput = page.getByRole('searchbox');
      await expect(searchInput).toBeEnabled();
      await searchInput.fill('fictivol');
      await page.getByRole('link', { name: /Open Fictivol alpha/ }).click();
      await expect(
        page.getByRole('heading', { name: 'Fictivol alpha', level: 1 }),
      ).toBeVisible();

      const addButton = page.getByRole('button', {
        name: 'Add to interaction check',
      });
      await addButton.click();
      await expect(
        page.getByText(
          'Added Fictivol alpha to the active interaction check (1 selected).',
        ),
      ).toBeVisible();

      await page.getByRole('link', { name: 'Open interaction check' }).click();
      await expect(page).toHaveURL(`${server.url}/interactions`);
      await expect(
        page.getByRole('heading', {
          name: 'Drug interaction checker',
          level: 1,
        }),
      ).toBeVisible();

      // Persistent nonclinical development notice.
      await expect(
        page.getByText(
          /Nonclinical development provider: results are synthetic and must not guide patient care\./i,
        ),
      ).toBeVisible();

      // Fictivol alpha is already in the selection list.
      const selectionList = page.getByRole('list', {
        name: 'Selected medications',
      });
      await expect(selectionList.getByText('Fictivol alpha')).toBeVisible();

      // Add combination product Placebex alpha from the /interactions picker.
      const pickerInput = page.getByRole('searchbox', {
        name: /Add medication or active ingredient/i,
      });
      await pickerInput.fill('placebex');
      await expect(page.getByText('Placebex alpha')).toBeVisible();
      await page.getByRole('button', { name: 'Add product' }).first().click();
      await expect(selectionList.getByText('Placebex alpha')).toBeVisible();

      // Evaluate interactions locally.
      await page.getByRole('button', { name: 'Evaluate interactions' }).click();

      // Outcome summary and honest non-safety language.
      await expect(
        page.getByText(/Status: Reported interactions/i),
      ).toBeVisible();
      await expect(page.getByText(/not proof of safety/i)).toBeVisible();

      // Product-to-ingredient expansion for the 3-ingredient combination product.
      await expect(
        page.getByText('Fictivolinum', { exact: false }).first(),
      ).toBeVisible();
      await expect(
        page.getByText('Placebexium', { exact: false }).first(),
      ).toBeVisible();
      await expect(
        page.getByText('Synthetinum', { exact: false }).first(),
      ).toBeVisible();
      await expect(
        page.getByText('Fictovolol', { exact: false }).first(),
      ).toBeVisible();

      // Finding details, original source severity, missing-field indicator, and provenance.
      await expect(
        page.getByText('Major (synthetic source term)'),
      ).toBeVisible();
      await expect(
        page.getByText('Moderate (synthetic source term)'),
      ).toBeVisible();
      await expect(
        page.getByText('Not provided by source').first(),
      ).toBeVisible();
      await expect(
        page.getByText(/Synthetic Interaction Fixture \(nonclinical\)/).first(),
      ).toBeVisible();
      await expect(page.getByText(/synthetic-1\.0/).first()).toBeVisible();

      // Check viewport has no horizontal overflow.
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(overflow).toBe(false);

      // Zero external data requests.
      expect(dataRequests).toEqual([]);

      // Ephemeral session: reloading clears selection and nothing is stored in Web Storage.
      const storageKeys = await page.evaluate(() => ({
        local: Object.keys(localStorage),
        session: Object.keys(sessionStorage),
      }));
      expect(storageKeys.local.some((key) => /interaction/i.test(key))).toBe(
        false,
      );
      expect(storageKeys.session.some((key) => /interaction/i.test(key))).toBe(
        false,
      );

      await page.reload();
      await expect(
        page.getByText(/No medications or active ingredients selected yet/i),
      ).toBeVisible();
      await expect(
        page.getByRole('list', { name: 'Selected medications' }),
      ).toHaveCount(0);
    } finally {
      await server.close();
    }
  });
});
