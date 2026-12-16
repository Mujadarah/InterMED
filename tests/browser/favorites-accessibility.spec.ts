import { deriveStableId } from '@intermed/domain';
import { LOCAL_DATASET_DB_NAME } from '@intermed/local-store';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { LocalStoreHarness } from '../../apps/web/src/dev/local-store-harness';
import { productionServer } from './production-server';

type HarnessWindow = Window & {
  __intermedLocalStoreHarness: LocalStoreHarness;
};

interface SeedFavorite {
  readonly productId: string;
  readonly createdAt: string;
  readonly lastKnownDisplayName: string;
  readonly lastKnownDatasetVersionId: null;
  readonly status: 'available' | 'unresolved';
}

function syntheticProductId(key: string): string {
  const result = deriveStableId('MedicationProduct', 'synthetic-source', key);
  if (!result.ok) throw new Error(`Synthetic product id rejected: ${key}`);
  return result.id;
}

async function harnessReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      Boolean(
        (window as unknown as Partial<HarnessWindow>)
          .__intermedLocalStoreHarness,
      ),
    undefined,
    { timeout: 10_000 },
  );
}

async function seedSyntheticFavorites(
  page: Page,
  serverUrl: string,
): Promise<void> {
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

  const records: SeedFavorite[] = [
    {
      productId: alpha.productIds['SP-FICTIVOL'] ?? syntheticProductId('SP-F1'),
      createdAt: '2026-10-01T00:00:00.000Z',
      lastKnownDisplayName: 'Fictivol alpha',
      lastKnownDatasetVersionId: null,
      status: 'available',
    },
    {
      productId: alpha.productIds['SP-PLACEBEX'] ?? syntheticProductId('SP-P1'),
      createdAt: '2026-10-02T00:00:00.000Z',
      lastKnownDisplayName: 'Placebex alpha',
      lastKnownDatasetVersionId: null,
      status: 'available',
    },
    {
      productId: syntheticProductId('SP-SYNTHETICA'),
      createdAt: '2026-10-03T00:00:00.000Z',
      lastKnownDisplayName: 'Synthetica alpha',
      lastKnownDatasetVersionId: null,
      status: 'unresolved',
    },
    {
      productId: syntheticProductId('SP-IMAGIVOL'),
      createdAt: '2026-10-04T00:00:00.000Z',
      lastKnownDisplayName: 'Imagivol alpha',
      lastKnownDatasetVersionId: null,
      status: 'unresolved',
    },
  ];

  await page.evaluate(
    async ({ dbName, favorites }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(dbName);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('favorites', 'readwrite');
          const store = tx.objectStore('favorites');
          for (const favorite of favorites) store.put(favorite);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      });
    },
    { dbName: LOCAL_DATASET_DB_NAME, favorites: records },
  );
}

async function readOrderedFavoriteNames(page: Page): Promise<string[]> {
  const labels = await page
    .locator('button.favorite-remove')
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('aria-label') ?? ''),
    );
  return labels.map((label) => {
    const match = /^Remove (.+) from favorites$/.exec(label);
    if (!match?.[1]) throw new Error(`Unexpected remove label: ${label}`);
    return match[1];
  });
}

async function confirmRemovalByKeyboard(
  page: Page,
  removeButton: Locator,
): Promise<void> {
  await removeButton.focus();
  await expect(removeButton).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('alertdialog', { name: 'Remove favorite?' });
  await expect(dialog).toBeVisible();
  const cancelButton = dialog.getByRole('button', { name: 'Cancel' });
  const confirmButton = dialog.getByRole('button', { name: 'Remove favorite' });
  await expect(cancelButton).toBeFocused();
  // Shift+Tab wraps via ConfirmationDialog's keyboard handler across Chromium and WebKit.
  await page.keyboard.press('Shift+Tab');
  await expect(confirmButton).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
}

test('manages keyboard focus and polite announcements across multi-item favorite removals', async ({
  page,
}) => {
  const server = await productionServer();
  server.revision('harness');
  try {
    await seedSyntheticFavorites(page, server.url);
    await page.goto(`${server.url}/favorites`);

    const statusRegion = page.locator(
      'p.preferences-status[role="status"][aria-live="polite"]',
    );
    await expect(statusRegion).toHaveCount(1);
    await expect(statusRegion).toHaveText('');
    await expect(page.locator('button.favorite-remove')).toHaveCount(4);

    const [first, second, third, fourth] = await readOrderedFavoriteNames(page);
    if (!first || !second || !third || !fourth) {
      throw new Error('Expected four synthetic favorites');
    }

    const firstRemove = page.getByRole('button', {
      name: `Remove ${first} from favorites`,
    });
    const secondRemove = page.getByRole('button', {
      name: `Remove ${second} from favorites`,
    });
    const thirdRemove = page.getByRole('button', {
      name: `Remove ${third} from favorites`,
    });
    const fourthRemove = page.getByRole('button', {
      name: `Remove ${fourth} from favorites`,
    });

    // Cancel via Escape keeps focus on the triggering Remove button with no announcement.
    await firstRemove.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('alertdialog', { name: 'Remove favorite?' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(firstRemove).toBeFocused();
    await expect(statusRegion).toHaveText('');

    // Remove first item -> focus moves to next remaining item (second).
    await confirmRemovalByKeyboard(page, firstRemove);
    await expect(secondRemove).toBeFocused();
    await expect(statusRegion).toHaveText(`Removed ${first} from favorites.`);

    // Remove middle item (third of [second, third, fourth]) -> focus moves to next (fourth).
    await confirmRemovalByKeyboard(page, thirdRemove);
    await expect(fourthRemove).toBeFocused();
    await expect(statusRegion).toHaveText(`Removed ${third} from favorites.`);

    // Remove last item (fourth of [second, fourth]) -> focus moves to previous (second).
    await confirmRemovalByKeyboard(page, fourthRemove);
    await expect(secondRemove).toBeFocused();
    await expect(statusRegion).toHaveText(`Removed ${fourth} from favorites.`);

    // Remove last remaining item (second) -> focus moves to Favorites heading.
    await confirmRemovalByKeyboard(page, secondRemove);
    await expect(page.getByText('No favorites yet.')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Favorites', level: 1 }),
    ).toBeFocused();
    await expect(statusRegion).toHaveText(
      `Removed ${second} from favorites. No favorites remaining.`,
    );
  } finally {
    await server.close();
  }
});

test('opens /favorites offline from precache before any online visit and supports keyboard removal', async ({
  page,
  context,
}, testInfo) => {
  const server = await productionServer();
  server.revision('harness');
  try {
    await page.goto(server.url);
    await expect(
      page.getByText('Shell available offline', { exact: true }),
    ).toBeVisible();
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );
    await harnessReady(page);
    const favoriteId = await page.evaluate(async () => {
      const harness = (window as unknown as HarnessWindow)
        .__intermedLocalStoreHarness;
      const staged = await harness.stageAndActivate('alpha');
      const productId = staged.productIds['SP-FICTIVOL'] ?? '';
      await harness.addFavorite(productId);
      return productId;
    });
    expect(favoriteId).not.toBe('');

    server.failure('offline');
    if (testInfo.project.name === 'chromium-desktop') {
      await context.setOffline(true);
    }
    const requestsAfterOffline = server.requests.length;

    const favoritesTab = await context.newPage();
    try {
      await favoritesTab.goto(`${server.url}/favorites`);
      await expect(
        favoritesTab.getByRole('heading', { name: 'Favorites', level: 1 }),
      ).toBeVisible();
      await expect(
        favoritesTab.getByRole('link', { name: 'Fictivol alpha' }),
      ).toBeVisible();
      const statusRegion = favoritesTab.locator(
        'p.preferences-status[role="status"][aria-live="polite"]',
      );
      await expect(statusRegion).toHaveCount(1);
      await expect(statusRegion).toHaveText('');

      const removeButton = favoritesTab.getByRole('button', {
        name: 'Remove Fictivol alpha from favorites',
      });
      await confirmRemovalByKeyboard(favoritesTab, removeButton);
      await expect(favoritesTab.getByText('No favorites yet.')).toBeVisible();
      await expect(
        favoritesTab.getByRole('heading', { name: 'Favorites', level: 1 }),
      ).toBeFocused();
      await expect(statusRegion).toHaveText(
        'Removed Fictivol alpha from favorites. No favorites remaining.',
      );

      expect(
        server.requests
          .slice(requestsAfterOffline)
          .filter((path) => path !== '/sw.js'),
      ).toEqual([]);
    } finally {
      await favoritesTab.close();
    }
  } finally {
    await server.close();
  }
});

async function seedCollidingAndRemovedFavorites(
  page: Page,
  serverUrl: string,
): Promise<void> {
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
    const staged = await harness.stageAndActivate('alpha');
    await harness.addFavorite(staged.productIds['SP-FICTIVOL'] ?? '');
    await harness.addFavorite(staged.productIds['SP-PLACEBEX'] ?? '');
    return staged;
  });
  expect(alpha.productIds['SP-PLACEBEX']).toBeTruthy();

  await page.evaluate(
    async ({ dbName, duplicate }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(dbName);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('favorites', 'readwrite');
          tx.objectStore('favorites').put(duplicate);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      });
    },
    {
      dbName: LOCAL_DATASET_DB_NAME,
      duplicate: {
        productId: syntheticProductId('SP-PLACEBEX-COLLIDE'),
        createdAt: '2026-10-02T00:00:00.000Z',
        lastKnownDisplayName: 'Placebex beta',
        lastKnownDatasetVersionId: null,
        status: 'unresolved',
      },
    },
  );
  await page.evaluate(async () => {
    const harness = (window as unknown as HarnessWindow)
      .__intermedLocalStoreHarness;
    await harness.stageAndActivate('beta', {
      omitProductKeys: ['SP-FICTIVOL'],
    });
  });
}

test('disambiguates colliding favorites, links removed entries to catalogue search, and prioritizes detail clinical summary', async ({
  page,
}) => {
  const server = await productionServer();
  server.revision('harness');
  try {
    await seedCollidingAndRemovedFavorites(page, server.url);
    await page.goto(`${server.url}/favorites`);
    await expect(
      page.getByText(
        'Listed in this dataset. Authorization is not verified here.',
      ),
    ).toHaveCount(1);

    const placebexLink = page.getByRole('link', {
      name: /^Placebex beta \(ID v1-[A-Za-z0-9_-]+\)$/,
    });
    await expect(placebexLink).toBeVisible();
    await expect(
      page.getByRole('button', {
        name: /^Remove Placebex beta \(ID v1-[A-Za-z0-9_-]+\) from favorites$/,
      }),
    ).toHaveCount(2);

    const catalogueSearchLink = page.getByRole('link', {
      name: 'Search catalogue',
      exact: true,
    });
    await expect(catalogueSearchLink).toBeVisible();
    await expect(catalogueSearchLink).toHaveAttribute(
      'href',
      '/search?q=Fictivol%20alpha',
    );
    await expect(
      page.getByText(/Removed on \d{4}-\d{2}-\d{2}\./).first(),
    ).toBeVisible();

    await placebexLink.click();
    await expect(
      page.getByRole('heading', { name: 'Placebex beta', level: 1 }),
    ).toBeVisible();

    const headings = await page
      .locator('section.medication-detail-page h2')
      .allTextContents();
    expect(headings).toEqual([
      'Clinical summary',
      'Composition',
      'Regulatory documents',
      'Identification',
      'ATC codes',
      'Manufacturers and marketing authorization holder',
      'Source and dataset provenance',
    ]);
    const jumpLink = page.getByRole('link', {
      name: /^Jump to regulatory documents \(\d+\)$/,
    });
    await expect(jumpLink).toHaveAttribute(
      'href',
      '#medication-documents-title',
    );
    await expect(
      page.getByRole('button', { name: 'Favorite' }),
    ).toHaveAttribute('aria-pressed', 'true');

    await jumpLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#medication-documents-title$/);
    await expect(
      page.getByRole('heading', { name: 'Regulatory documents', level: 2 }),
    ).toBeFocused();
  } finally {
    await server.close();
  }
});
