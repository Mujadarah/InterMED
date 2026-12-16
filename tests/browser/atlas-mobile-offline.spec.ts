import { expect, test, type Page } from '@playwright/test';
import {
  buildAppwriteContractState,
  prepareAppwriteCatalogueVersion,
} from '../../apps/web/src/dev/shell-test-catalogue-files';
import { productionServer } from './production-server';

test.use({ viewport: { width: 320, height: 720 } });

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const width = await page.evaluate(() => ({
    viewport: window.innerWidth,
    layout: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(width.viewport).toBe(320);
  expect(width.content).toBeLessThanOrEqual(width.layout);
}

test('Atlas fits 320 px and opens Romanian medication details directly offline', async ({
  page,
  context,
  browserName,
}) => {
  const version = await prepareAppwriteCatalogueVersion({
    dataset: 'anmdmr',
    label: 'atlas-v1',
  });
  const server = await productionServer(undefined, {
    securityHeaders: true,
    gzipCatalogue: true,
  });
  server.revision('shell-test-atlas');
  server.catalogue({
    kind: 'custom',
    state: buildAppwriteContractState([version]),
  });

  try {
    await page.goto(`${server.url}/search`);
    await expect(
      page.getByRole('heading', { name: 'Medicamente', level: 1 }),
    ).toHaveAttribute('lang', 'ro');
    const search = page.getByRole('searchbox', {
      name: 'Caută în index: denumire, DCI sau CIM',
    });
    await expect(search).toHaveCSS('min-block-size', '44px');
    await expect(search).toHaveCSS('font-size', '16px');
    await search.fill('fictivol');
    const result = page.getByRole('link', {
      name: /^Open Fictivol atlas-v1\b/,
    });
    await expect(result).toBeVisible();
    const lens = page.locator('.search-control');
    await expect(search).toBeFocused();
    await expect(lens).toHaveCSS('position', 'sticky');
    const backdrop = await lens.evaluate((panel) => {
      const css = getComputedStyle(panel);
      return (
        css.backdropFilter || css.getPropertyValue('-webkit-backdrop-filter')
      );
    });
    expect(backdrop).toMatch(/blur\([1-9]/);
    await expect(result).toHaveCSS('filter', 'none');
    await expectNoHorizontalOverflow(page);
    await page.evaluate(
      () => (document.documentElement.style.fontSize = '200%'),
    );
    await expectNoHorizontalOverflow(page);
    await page.evaluate(() => (document.documentElement.style.fontSize = ''));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(lens).toHaveCSS('transition-duration', '0s');
    await page.emulateMedia({ reducedMotion: null });

    await page.keyboard.press('Tab');
    await expect(result).toBeFocused();
    await expect(lens).toHaveCSS('position', 'static');
    const href = await result.getAttribute('href');
    expect(href).toMatch(/^\/medication\/v1-[\w-]+\?q=fictivol$/);
    const url = new URL(href ?? '', server.url);
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    );

    // Keep the installed catalogue and worker, but never visit the detail online.
    await page.close();
    server.failure('offline');
    if (browserName === 'chromium') await context.setOffline(true);
    const requestCount = server.requests.length;
    const reopened = await context.newPage();
    try {
      await reopened.goto(url.href);
      await expect(
        reopened.getByRole('heading', { name: 'Fictivol atlas-v1', level: 1 }),
      ).toBeVisible();
      const identity = reopened.getByRole('region', {
        name: 'Date de identificare',
      });
      await expect(
        identity.getByRole('heading', { name: 'Date de identificare' }),
      ).toHaveAttribute('lang', 'ro');
      await expect(identity).toContainText('FICT-CIM-0001');
      await expect(
        reopened.getByRole('button', { name: 'Medicament favorit' }),
      ).toHaveCSS('min-block-size', '44px');
      await expectNoHorizontalOverflow(reopened);
      expect(
        server.requests.slice(requestCount).filter((path) => path !== '/sw.js'),
      ).toEqual([]);
    } finally {
      await reopened.close();
    }
  } finally {
    await server.close();
  }
});
