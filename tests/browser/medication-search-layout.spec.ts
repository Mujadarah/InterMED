import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { LocalStoreHarness } from '../../apps/web/src/dev/local-store-harness';
import { productionServer } from './production-server';

type HarnessWindow = Window & {
  __intermedLocalStoreHarness: LocalStoreHarness;
};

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

test.describe('medication search mobile above-the-fold layout', () => {
  test('brings search input and first populated result into view at 390x844 while preserving metadata, keyboard order, 320px/200% zoom, and desktop layout', async ({
    page,
  }, testInfo: TestInfo) => {
    test.skip(testInfo.project.name === 'webkit-tablet');

    const server = await productionServer();
    server.revision('harness');
    try {
      await page.goto(`${server.url}/`);
      await harnessReady(page);
      await page.evaluate(async () => {
        const harness = (window as unknown as HarnessWindow)
          .__intermedLocalStoreHarness;
        await harness.stageAndActivate('alpha');
      });

      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${server.url}/search?q=a`);

      const input = page.getByRole('searchbox', {
        name: /Search local medications by name/,
      });
      await expect(input).toBeEnabled();
      const results = page.locator('.search-result');
      await expect(results).toHaveCount(2);

      // Measure from the top of the page (scrollY = 0) to reflect initial view.
      await page.evaluate(() => window.scrollTo(0, 0));

      // Dataset status, synthetic label, and clinical disambiguation fields stay visible.
      await expect(
        page.getByText('synthetic-alpha', { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText('Synthetic development data — not for clinical use.'),
      ).toBeVisible();
      await expect(
        page.getByText('2 medication candidates found.'),
      ).toBeVisible();

      const firstCard = results.first();
      await expect(firstCard).toContainText('Fictivol alpha');
      await expect(firstCard).toContainText('500 mg');
      await expect(firstCard).toContainText('Authorization status');
      await expect(firstCard).toContainText('Present in local dataset');

      const foldMetrics = await page.evaluate(() => {
        const rect = (selector: string) => {
          const el = document.querySelector<HTMLElement>(selector);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, height: r.height };
        };
        return {
          scrollY: window.scrollY,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          compact: rect('.search-density'),
          input: rect('#local-medication-search'),
          firstCard: rect('.search-result'),
          firstLink: rect('.search-result-link'),
        };
      });

      console.log(
        `SEARCH_FOLD ${testInfo.project.name} ${JSON.stringify(foldMetrics)}`,
      );
      expect(foldMetrics.scrollY).toBe(0);
      expect(foldMetrics.scrollWidth).toBeLessThanOrEqual(
        foldMetrics.innerWidth + 1,
      );
      expect(foldMetrics.compact?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(foldMetrics.input?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(input).toHaveCSS('min-height', '48px');
      expect(foldMetrics.firstLink?.height ?? 0).toBeGreaterThanOrEqual(44);

      // Search input and first result link must both be fully above the 844px fold.
      expect(foldMetrics.input?.bottom ?? 9999).toBeLessThan(844);
      expect(foldMetrics.firstCard?.top ?? 9999).toBeLessThan(844);
      expect(foldMetrics.firstLink?.bottom ?? 9999).toBeLessThanOrEqual(844);

      // Keyboard focus order: Compact results immediately precedes search input.
      await input.focus();
      await expect(input).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(
        page.getByRole('button', { name: 'Compact results' }),
      ).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(input).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(firstCard.getByRole('link')).toBeFocused();

      // 320px width and 200% text scaling remain free of horizontal overflow.
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const overflow = await page.evaluate(() => {
          const base = {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
          document.documentElement.style.fontSize = '200%';
          const zoomed = {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
          document.documentElement.style.fontSize = '';
          return { base, zoomed };
        });
        expect(overflow.base.scrollWidth).toBeLessThanOrEqual(
          overflow.base.innerWidth + 1,
        );
        expect(overflow.zoomed.scrollWidth).toBeLessThanOrEqual(
          overflow.zoomed.innerWidth + 1,
        );
      }

      if (testInfo.project.name === 'chromium-desktop') {
        await page.setViewportSize({ width: 1280, height: 800 });

        const details = firstCard.locator('.search-result-details');
        await expect(input).toHaveCSS('min-height', '48px');
        await expect(page.locator('.search-dataset-meta')).toHaveCSS(
          'display',
          'grid',
        );
        await expect(details).toHaveCSS('display', 'grid');
        await expect(page.locator('.medication-search-page')).toHaveCSS(
          'overflow-wrap',
          'normal',
        );
        await expect(firstCard.locator('dd').first()).toHaveCSS(
          'overflow-wrap',
          'anywhere',
        );
        await expect(firstCard).toHaveCSS('padding-bottom', '16px');

        await page.getByRole('button', { name: 'Compact results' }).click();
        await expect(details).toHaveCSS('display', 'flex');
        await expect(firstCard).toHaveCSS('padding-bottom', '10px');
        await expect(firstCard.locator('.search-result-link')).toHaveCSS(
          'border-radius',
          '4px',
        );
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth + 1,
          ),
        ).toBe(true);
      }
    } finally {
      await server.close();
    }
  });
});
