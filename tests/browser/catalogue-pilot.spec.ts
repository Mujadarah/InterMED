import { test, expect } from '@playwright/test';
import { buildSyntheticCatalogueBundle } from '@intermed/local-store';
import { productionServer } from './production-server';

test('private Files import survives offline restart and failed replacements', async ({
  page,
  context,
}) => {
  const server = await productionServer();
  server.revision('catalogue-pilot');
  try {
    await page.goto(server.url + '/');
    await expect(page.getByText('Shell available offline')).toBeVisible();
    await expect(page.getByRole('link')).toHaveCount(0);
    const input = page.getByLabel('Import from Files');
    async function load(label: string, corrupt = false) {
      const { manifest, text } = await buildSyntheticCatalogueBundle({
        label,
        dataset: 'intermed-pilot',
      });
      await expect(input).toBeEnabled();
      await input.setInputFiles({
        name: 'pilot.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify({
            format: 'intermed-pilot-1',
            manifest,
            text: corrupt ? text + ' ' : text,
          }),
        ),
      });
      await expect(input).toBeEnabled();
    }
    await load('alpha');
    await expect(page.getByText('Imported on this device.')).toBeVisible();
    async function preference(seed: boolean) {
      return page.evaluate(async (seed) => {
        return new Promise<unknown>((resolve, reject) => {
          const req = indexedDB.open('intermed-private-pilot');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const table = db
              .transaction('recentSearches', 'readwrite')
              .objectStore('recentSearches');
            if (seed)
              table.put({
                id: 'local',
                query: 'fictional',
                occurredAt: new Date().toISOString(),
                lastKnownDatasetVersionId: null,
              });
            const result = table.getAll();
            table.transaction.oncomplete = () => {
              db.close();
              resolve(result.result);
            };
            table.transaction.onabort = () => reject();
          };
        });
      }, seed);
    }
    const before = await preference(true);
    await context.setOffline(true);
    await page.reload();
    const search = page.getByRole('searchbox');
    await search.fill('fictivol');
    const detail = page
      .locator('summary')
      .filter({ hasText: 'Fictivol alpha' });
    await detail.click();
    for (const name of [
      'SP-FICTIVOL',
      '500 mg',
      'fictional tablet alpha',
      'Snapshot 2026-01-01',
      'https://example.invalid/intermed',
    ])
      await expect(page.locator('details[open]')).toContainText(name);
    await search.fill('placebexium');
    await expect(page.locator('summary')).toContainText('Placebex alpha');
    await load('bad', true);
    await expect(page.getByRole('status')).toContainText('Import failed');
    await expect(page.locator('summary')).toContainText('Placebex alpha');
    for (const reason of ['QuotaExceededError', 'AbortError']) {
      await page.evaluate((reason) => {
        const original = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
          if (this.name === 'products') {
            document.documentElement.dataset['failedWrite'] = reason;
            IDBObjectStore.prototype.put = original;
            throw new DOMException('Synthetic failure', reason);
          }
          return original.apply(this, args);
        };
      }, reason);
      await load(reason);
      await expect(page.getByRole('status')).toContainText('Import failed');
      await expect(page.locator('html')).toHaveAttribute(
        'data-failed-write',
        reason,
      );
      await page.reload();
      await expect(
        page.locator('summary').filter({ hasText: 'Placebex alpha' }),
      ).toBeVisible();
      expect(await preference(false)).toEqual(before);
    }
  } finally {
    await server.close();
  }
});

test('another open tab replaces its old catalogue when the active generation changes', async ({
  page,
  context,
}) => {
  const server = await productionServer();
  server.revision('catalogue-pilot');
  try {
    await page.goto(server.url + '/');
    const other = await context.newPage();
    await other.goto(server.url + '/');
    for (const [tab, label] of [
      [page, 'alpha'],
      [other, 'beta'],
    ] as const) {
      const { manifest, text } = await buildSyntheticCatalogueBundle({
        label,
        dataset: 'intermed-pilot',
      });
      const input = tab.getByLabel('Import from Files');
      await expect(input).toBeEnabled();
      await input.setInputFiles({
        name: 'pilot.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify({ format: 'intermed-pilot-1', manifest, text }),
        ),
      });
      await expect(tab.getByRole('status')).toContainText(
        'Imported on this device',
      );
      await expect(
        page.locator('summary').filter({ hasText: 'Fictivol ' + label }),
      ).toBeVisible();
    }
    await expect(
      page.locator('summary').filter({ hasText: 'Fictivol alpha' }),
    ).toHaveCount(0);
  } finally {
    await server.close();
  }
});

test('blocked storage is not presented as an empty first-run catalogue', async ({
  page,
}) => {
  const server = await productionServer();
  server.revision('catalogue-pilot');
  try {
    await page.addInitScript(() => {
      IDBFactory.prototype.open = () => {
        throw new DOMException('Synthetic storage denial', 'SecurityError');
      };
    });
    await page.goto(server.url + '/');
    await expect(page.getByRole('status')).toContainText(
      'Local storage is blocked',
    );
    await expect(
      page.getByText('Choose a trusted InterMED pilot JSON file.'),
    ).toHaveCount(0);
    await expect(page.getByLabel('Import from Files')).toBeDisabled();
  } finally {
    await server.close();
  }
});
