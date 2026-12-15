import { appendFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  expect,
  test,
  type BrowserContext,
  type Page,
  type TestInfo,
} from '@playwright/test';
import {
  buildAppwriteContractState,
  prepareAppwriteCatalogueVersion,
  type AppwriteCatalogueVersionFixture,
} from '../../apps/web/src/dev/shell-test-catalogue-files';
import { productionServer } from './production-server';

type ProductionServer = Awaited<ReturnType<typeof productionServer>>;

function appwritePaths(requests: readonly string[]): string[] {
  return requests
    .map((url) => new URL(url, 'http://localhost').pathname)
    .filter((pathname) => pathname.startsWith('/appwrite/v1/'));
}

async function navigateTo(page: Page, linkName: string): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: linkName })
    .click();
}

async function searchAndExpectMedication(
  page: Page,
  query: string,
  linkName: string,
): Promise<void> {
  await page.getByRole('searchbox').fill(query);
  await expect(
    page.getByRole('link', { name: linkName, exact: true }),
  ).toBeVisible();
}

async function acquireV1AndSaveFavorite(
  page: Page,
  serverUrl: string,
): Promise<void> {
  await page.goto(`${serverUrl}/`);
  await expect(
    page
      .getByRole('complementary', { name: 'Application shell' })
      .getByText('Shell available offline', { exact: true }),
  ).toBeVisible();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  await navigateTo(page, 'Development status');
  const datasetSection = page.getByTestId('dataset-section');
  await expect(
    datasetSection.locator('dt:text-is("Dataset version") + dd'),
  ).toHaveText('synthetic-shell-test-v1');
  await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');

  await navigateTo(page, 'Medication search');
  await searchAndExpectMedication(
    page,
    'fictivol',
    'Open Fictivol shell-test-v1',
  );
  await page
    .getByRole('link', { name: 'Open Fictivol shell-test-v1', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Fictivol shell-test-v1', level: 1 }),
  ).toBeVisible();

  const favoriteToggle = page.getByRole('button', { name: 'Favorite' });
  await expect(favoriteToggle).toHaveAttribute('aria-pressed', 'false');
  await favoriteToggle.click();
  await expect(favoriteToggle).toHaveAttribute('aria-pressed', 'true');

  await navigateTo(page, 'Favorites');
  await expect(
    page.getByRole('link', { name: 'Fictivol shell-test-v1', exact: true }),
  ).toBeVisible();
}

async function verifyV1UsableAndFavoriteIntact(page: Page): Promise<void> {
  await navigateTo(page, 'Medication search');
  await searchAndExpectMedication(
    page,
    'fictivol',
    'Open Fictivol shell-test-v1',
  );
  await page
    .getByRole('link', { name: 'Open Fictivol shell-test-v1', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Fictivol shell-test-v1', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Favorite' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await navigateTo(page, 'Favorites');
  const favoriteLink = page.getByRole('link', {
    name: 'Fictivol shell-test-v1',
    exact: true,
  });
  await expect(favoriteLink).toBeVisible();
  await favoriteLink.click();
  await expect(
    page.getByRole('heading', { name: 'Fictivol shell-test-v1', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('main')).toContainText('FICT-CIM-0001');
  await expect(page.getByRole('button', { name: 'Favorite' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
}

async function verifyColdOfflineReopenPreservesV1AndFavorite(
  context: BrowserContext,
  server: ProductionServer,
): Promise<void> {
  server.failure('offline');
  await context.setOffline(true);
  const requestsAfterOffline = server.requests.length;

  const reopened = await context.newPage();
  try {
    await reopened.goto(`${server.url}/`);
    await expect(
      reopened.getByRole('heading', {
        name: 'A foundation for InterMED',
        level: 1,
      }),
    ).toBeVisible();

    await navigateTo(reopened, 'Development status');
    const datasetSection = reopened.getByTestId('dataset-section');
    await expect(
      datasetSection.locator('dt:text-is("Dataset version") + dd'),
    ).toHaveText('synthetic-shell-test-v1');
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');

    await verifyV1UsableAndFavoriteIntact(reopened);

    await reopened.reload();
    await expect(
      reopened.getByRole('heading', {
        name: 'Fictivol shell-test-v1',
        level: 1,
      }),
    ).toBeVisible();

    expect(
      server.requests
        .slice(requestsAfterOffline)
        .filter((path) => path !== '/sw.js'),
    ).toEqual([]);
  } finally {
    await reopened.close();
  }
}

async function verifyOnlineRecoveryToV2AndFavorite(
  context: BrowserContext,
  server: ProductionServer,
  v1: AppwriteCatalogueVersionFixture,
  v2: AppwriteCatalogueVersionFixture,
): Promise<void> {
  await context.setOffline(false);
  server.failure('none');
  server.catalogue({
    kind: 'custom',
    state: buildAppwriteContractState([v1, v2]),
  });

  const requestsBeforeRecovery = server.requests.length;
  const recovered = await context.newPage();
  try {
    await recovered.goto(`${server.url}/status`);
    const datasetSection = recovered.getByTestId('dataset-section');
    await expect(
      datasetSection.locator('dt:text-is("Dataset version") + dd'),
    ).toHaveText('synthetic-shell-test-v2');
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');

    expect(
      appwritePaths(server.requests.slice(requestsBeforeRecovery)),
    ).toEqual([
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-bundles/rows',
      `/appwrite/v1/storage/buckets/published-datasets/files/${v2.fileId}/view`,
    ]);

    await navigateTo(recovered, 'Medication search');
    await searchAndExpectMedication(
      recovered,
      'fictivol',
      'Open Fictivol shell-test-v2',
    );

    await navigateTo(recovered, 'Favorites');
    const updatedFavorite = recovered.getByRole('link', {
      name: 'Fictivol shell-test-v2',
      exact: true,
    });
    await expect(updatedFavorite).toBeVisible();
    await updatedFavorite.click();
    await expect(
      recovered.getByRole('heading', {
        name: 'Fictivol shell-test-v2',
        level: 1,
      }),
    ).toBeVisible();
    await expect(
      recovered.getByRole('button', { name: 'Favorite' }),
    ).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await recovered.close();
  }
}

test('mid-stream Storage drop during gzip v1 to v2 update preserves v1 and saved favorites across reload and cold offline reopen, then recovers to v2', async ({
  page,
  context,
}) => {
  const server = await productionServer(undefined, {
    securityHeaders: true,
    gzipCatalogue: true,
  });
  server.revision('shell-test-anmdmr');
  const v1 = await prepareAppwriteCatalogueVersion({
    dataset: 'anmdmr',
    label: 'shell-test-v1',
    publishedAt: '2026-01-01T00:00:00Z',
  });
  const v2 = await prepareAppwriteCatalogueVersion({
    dataset: 'anmdmr',
    label: 'shell-test-v2',
    publishedAt: '2026-01-02T00:00:00Z',
  });
  server.catalogue({
    kind: 'custom',
    state: buildAppwriteContractState([v1]),
  });

  try {
    await acquireV1AndSaveFavorite(page, server.url);
    await navigateTo(page, 'Development status');

    let partialChunksSent = 0;
    const requestsBeforeInterruptedV2 = server.requests.length;
    server.catalogue({
      kind: 'custom',
      state: buildAppwriteContractState([v1, v2]),
      storageStream: {
        kind: 'drop-mid-stream',
        fileId: v2.fileId,
        fraction: 0.5,
        onPartialSent: () => {
          partialChunksSent += 1;
        },
      },
    });

    await page.reload();
    const datasetSection = page.getByTestId('dataset-section');
    await expect(datasetSection).toHaveAttribute(
      'data-dataset-state',
      'update-failed',
    );
    await expect(datasetSection.getByRole('alert')).toContainText(
      'The previously downloaded dataset is kept.',
    );
    await expect(
      datasetSection.locator('dt:text-is("Dataset version") + dd'),
    ).toHaveText('synthetic-shell-test-v1');
    expect(partialChunksSent).toBeGreaterThanOrEqual(1);
    expect(
      appwritePaths(server.requests.slice(requestsBeforeInterruptedV2)),
    ).toEqual([
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-bundles/rows',
      `/appwrite/v1/storage/buckets/published-datasets/files/${v2.fileId}/view`,
    ]);

    await verifyV1UsableAndFavoriteIntact(page);
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Fictivol shell-test-v1', level: 1 }),
    ).toBeVisible();

    await page.close();
    await verifyColdOfflineReopenPreservesV1AndFavorite(context, server);
    await verifyOnlineRecoveryToV2AndFavorite(context, server, v1, v2);
  } finally {
    await server.close();
  }
});

async function installNavClickProbeInPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    type RectSummary = { x: number; y: number; w: number; h: number } | null;
    type InputHit = { type: string; ts: number; target: string };
    const findLink = (): HTMLAnchorElement | null => {
      const nav = document.querySelector('nav[aria-label="Main navigation"]');
      if (!nav) return null;
      return (
        [...nav.querySelectorAll('a')].find(
          (link) => link.textContent?.trim() === 'Development status',
        ) ?? null
      );
    };
    const readRect = (el: Element | null): RectSummary => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.x * 100) / 100,
        y: Math.round(r.y * 100) / 100,
        w: Math.round(r.width * 100) / 100,
        h: Math.round(r.height * 100) / 100,
      };
    };
    const readActive = () => {
      const el = document.activeElement;
      return {
        tag: el?.tagName ?? null,
        id: el?.id || null,
        text: (el?.textContent ?? '').trim().slice(0, 40) || null,
      };
    };

    const targetEl = findLink();
    const initialRect = readRect(targetEl);
    let lastRect = initialRect;
    let rectChangeCount = 0;
    let frameCount = 0;
    let firstFrameTs: number | null = null;
    let lastFrameTs: number | null = null;
    let maxGapMs = 0;
    let activeElement = readActive();
    const inputEvents: InputHit[] = [];
    let rafId = 0;
    let stopped = false;

    const snapshot = () => ({
      ts: Date.now(),
      url: location.href,
      linkFound: Boolean(targetEl ?? findLink()),
      frameCount,
      firstFrameTs,
      lastFrameTs,
      maxGapMs,
      initialRect,
      lastRect,
      rectChangeCount,
      activeElement,
      inputEvents,
    });

    const recordInput = (event: Event) => {
      const target = event.target as Element | null;
      inputEvents.push({
        type: event.type,
        ts: Date.now(),
        target: `${target?.tagName ?? 'unknown'}:${(target?.textContent ?? '').trim().slice(0, 30)}`,
      });
      console.info('[diag:nav-probe]', 'input', JSON.stringify(snapshot()));
    };
    const eventTypes = ['pointerdown', 'mousedown', 'mouseup', 'click'];
    if (targetEl) {
      for (const type of eventTypes)
        targetEl.addEventListener(type, recordInput, { capture: true });
    }

    const tick = (ts: number) => {
      if (stopped) return;
      frameCount += 1;
      if (firstFrameTs === null) firstFrameTs = Math.round(ts);
      if (lastFrameTs !== null) {
        const gap = Math.round(ts - lastFrameTs);
        if (gap > maxGapMs) maxGapMs = gap;
      }
      lastFrameTs = Math.round(ts);
      const currentRect = readRect(targetEl ?? findLink());
      if (JSON.stringify(currentRect) !== JSON.stringify(lastRect)) {
        rectChangeCount += 1;
        lastRect = currentRect;
      }
      activeElement = readActive();
      if (frameCount === 1)
        console.info('[diag:nav-probe]', 'tick1', JSON.stringify(snapshot()));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    const heartbeat = window.setInterval(() => {
      if (!stopped)
        console.info(
          '[diag:nav-probe]',
          'heartbeat',
          JSON.stringify(snapshot()),
        );
    }, 2_000);

    (
      window as unknown as { __intermedNavProbeStop?: () => unknown }
    ).__intermedNavProbeStop = () => {
      if (!stopped) {
        stopped = true;
        cancelAnimationFrame(rafId);
        window.clearInterval(heartbeat);
        if (targetEl) {
          for (const type of eventTypes)
            targetEl.removeEventListener(type, recordInput, { capture: true });
        }
      }
      return snapshot();
    };
  });
}

async function startNavClickProbe(page: Page, testInfo: TestInfo) {
  const startedAt = Date.now();
  const consoleEvents: Array<{ ts: number; type: string; text: string }> = [];
  const pageErrors: Array<{ ts: number; message: string }> = [];
  const onConsole = (msg: { type(): string; text(): string }) => {
    consoleEvents.push({ ts: Date.now(), type: msg.type(), text: msg.text() });
  };
  const onPageError = (err: Error) => {
    pageErrors.push({ ts: Date.now(), message: err.message });
  };
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  await installNavClickProbeInPage(page);

  return {
    async flush(outcome: string) {
      let finalProbe: unknown = null;
      try {
        finalProbe = await page.evaluate(() => {
          const w = window as unknown as {
            __intermedNavProbeStop?: () => unknown;
          };
          return w.__intermedNavProbeStop ? w.__intermedNavProbeStop() : null;
        });
      } catch (caught) {
        finalProbe = {
          probeError: caught instanceof Error ? caught.message : String(caught),
        };
      }
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      const summary = {
        project: testInfo.project.name,
        repeatEachIndex: testInfo.repeatEachIndex,
        startedAt,
        finishedAt: Date.now(),
        outcome,
        finalProbe,
        pageErrors,
        consoleEvents,
      };
      const serialized = `${JSON.stringify(summary)}\n`;
      console.info(
        '[diag:catalogue-resilience-webkit-tablet]',
        serialized.trim(),
      );
      try {
        await mkdir(resolve('test-results'), { recursive: true });
        await appendFile(
          resolve(
            'test-results',
            'diag-catalogue-resilience-webkit-tablet.log',
          ),
          serialized,
          'utf8',
        );
      } catch {
        /* Diagnostic file write is best-effort. */
      }
      try {
        await testInfo.attach('diag-catalogue-resilience-webkit-tablet.log', {
          body: Buffer.from(serialized, 'utf8'),
          contentType: 'application/json',
        });
      } catch {
        /* Test attachment is best-effort on teardown. */
      }
    },
  };
}

test('closing the page mid-download during a v1 to v2 update preserves v1 and saved favorites across cold offline reopen, then recovers to v2', async ({
  page,
  context,
}, testInfo) => {
  const server = await productionServer(undefined, { securityHeaders: true });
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
    await acquireV1AndSaveFavorite(page, server.url);
    const navProbe = await startNavClickProbe(page, testInfo);
    let navOutcome = 'completed';
    try {
      await navigateTo(page, 'Development status');
    } catch (caught) {
      navOutcome = `error:${caught instanceof Error ? caught.message : String(caught)}`;
      throw caught;
    } finally {
      await navProbe.flush(navOutcome);
    }

    let notifyPartialSent: (() => void) | null = null;
    const partialSent = new Promise<void>((resolve) => {
      notifyPartialSent = resolve;
    });
    const requestsBeforeHeldV2 = server.requests.length;
    server.catalogue({
      kind: 'custom',
      state: buildAppwriteContractState([v1, v2]),
      storageStream: {
        kind: 'hold-mid-stream',
        fileId: v2.fileId,
        fraction: 0.5,
        onPartialSent: () => {
          notifyPartialSent?.();
        },
      },
    });

    await page.reload();
    await partialSent;
    const datasetSection = page.getByTestId('dataset-section');
    await expect(datasetSection).toHaveAttribute(
      'data-dataset-state',
      'downloading',
    );
    expect(appwritePaths(server.requests.slice(requestsBeforeHeldV2))).toEqual([
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-bundles/rows',
      `/appwrite/v1/storage/buckets/published-datasets/files/${v2.fileId}/view`,
    ]);

    // Close the tab while the v2 Storage stream is still open mid-download.
    await page.close();
    await verifyColdOfflineReopenPreservesV1AndFavorite(context, server);
    await verifyOnlineRecoveryToV2AndFavorite(context, server, v1, v2);
  } finally {
    await server.close();
  }
});
