import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import {
  headerContentSecurityPolicy,
  metaContentSecurityPolicy,
} from '../../apps/web/security-headers';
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

async function attachCspViolationTracker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const violations: string[] = [];
    (
      window as unknown as { __intermedCspViolations?: string[] }
    ).__intermedCspViolations = violations;
    document.addEventListener('securitypolicyviolation', (event) => {
      violations.push(
        `${event.violatedDirective}:${event.blockedURI || 'inline'}`,
      );
    });
  });
}

async function getUnexpectedCspViolations(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (
      (window as unknown as { __intermedCspViolations?: string[] })
        .__intermedCspViolations ?? []
    )
      // Zod v4 runs a caught `new Function('')` feature probe to detect CSP
      // without `'unsafe-eval'` and falls back cleanly; assert zero other
      // CSP violations (including zero `connect-src` violations).
      .filter((entry) => entry !== 'script-src:eval'),
  );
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

async function verifyProductionCspAndNonProxy(
  request: APIRequestContext,
  serverUrl: string,
): Promise<void> {
  const rootResponse = await request.get(`${serverUrl}/`);
  expect(rootResponse.ok()).toBe(true);
  expect(rootResponse.headers()['content-security-policy']).toBe(
    headerContentSecurityPolicy,
  );
  expect(headerContentSecurityPolicy).toContain("connect-src 'self'");
  const rootHtml = await rootResponse.text();
  const cspMetaMatch = rootHtml.match(
    /<meta[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]*)"[^>]*>/,
  );
  expect(cspMetaMatch?.[1]).toBeDefined();
  const emittedMetaCsp = (cspMetaMatch?.[1] ?? '')
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"');
  expect(emittedMetaCsp).toBe(metaContentSecurityPolicy);

  const nonProxyAccount = await request.get(
    `${serverUrl}/appwrite/v1/account`,
    {
      headers: { 'X-Appwrite-Project': 'intermed-shell-test' },
    },
  );
  expect(nonProxyAccount.status()).toBe(404);
  expect(nonProxyAccount.headers()['content-security-policy']).toBe(
    headerContentSecurityPolicy,
  );
  const nonProxyOtherTable = await request.get(
    `${serverUrl}/appwrite/v1/tablesdb/other-db/tables/other-table/rows`,
    { headers: { 'X-Appwrite-Project': 'intermed-shell-test' } },
  );
  expect(nonProxyOtherTable.status()).toBe(404);
}

async function verifyFirstOnlineAcquisition(
  page: Page,
  server: ProductionServer,
  v1: AppwriteCatalogueVersionFixture,
): Promise<void> {
  const requestsBeforeFirstOpen = server.requests.length;
  await page.goto(`${server.url}/`);
  await expect(
    page
      .getByRole('complementary', { name: 'Application shell' })
      .getByText('Shell available offline', { exact: true }),
  ).toBeVisible();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  await navigateTo(page, 'Development status');
  const datasetSection = page.getByTestId('dataset-section');
  await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');
  await expect(
    page.getByText('Synthetic development data — not for clinical use.'),
  ).toBeVisible();
  await expect(datasetSection).toContainText('synthetic-shell-test-v1');

  expect(appwritePaths(server.requests.slice(requestsBeforeFirstOpen))).toEqual(
    [
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
      '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-bundles/rows',
      `/appwrite/v1/storage/buckets/published-datasets/files/${v1.fileId}/view`,
    ],
  );
  expect(
    await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content'),
  ).toBe(metaContentSecurityPolicy);
  expect(await getUnexpectedCspViolations(page)).toEqual([]);

  await navigateTo(page, 'Medication search');
  await expect(
    page.getByRole('heading', { name: 'Local medication search' }),
  ).toBeVisible();
  await searchAndExpectMedication(
    page,
    'fictivol',
    'Open Fictivol shell-test-v1',
  );

  const directHref = await page
    .getByRole('link', { name: 'Open Fictivol shell-test-v1', exact: true })
    .getAttribute('href');
  expect(directHref).toMatch(/^\/medication\/v1-[A-Za-z0-9_-]+(?:\?|$)/);
  const directURL = new URL(directHref!, server.url);
  // An HTTP request without a service worker must reach the hosted shell.
  expect((await page.request.get(directURL.href)).status()).toBe(200);
  const directTab = await page.context().newPage();
  await directTab.goto(directURL.href);
  await expect(
    directTab.getByRole('heading', {
      name: 'Fictivol shell-test-v1',
      level: 1,
    }),
  ).toBeVisible();
  await directTab.reload();
  await expect(
    directTab.getByRole('heading', {
      name: 'Fictivol shell-test-v1',
      level: 1,
    }),
  ).toBeVisible();
  await directTab.close();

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
  expect(await getUnexpectedCspViolations(page)).toEqual([]);
}

async function verifyOnlineRefreshToV2(
  page: Page,
  server: ProductionServer,
  v1: AppwriteCatalogueVersionFixture,
  v2: AppwriteCatalogueVersionFixture,
): Promise<void> {
  server.catalogue({
    kind: 'custom',
    state: buildAppwriteContractState([v1, v2]),
  });
  const requestsBeforeV2Run = server.requests.length;
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Local medication search' }),
  ).toBeVisible();
  await searchAndExpectMedication(
    page,
    'fictivol',
    'Open Fictivol shell-test-v2',
  );
  expect(appwritePaths(server.requests.slice(requestsBeforeV2Run))).toEqual([
    '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
    '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-bundles/rows',
    `/appwrite/v1/storage/buckets/published-datasets/files/${v2.fileId}/view`,
  ]);
  expect(await getUnexpectedCspViolations(page)).toEqual([]);
}

async function verifyColdOfflineReopen(
  context: BrowserContext,
  server: ProductionServer,
): Promise<void> {
  server.failure('offline');
  await context.setOffline(true);
  const requestsAfterOffline = server.requests.length;

  const reopened = await context.newPage();
  await attachCspViolationTracker(reopened);
  try {
    await reopened.goto(`${server.url}/`);
    await expect(
      reopened.getByRole('heading', {
        name: 'A foundation for InterMED',
        level: 1,
      }),
    ).toBeVisible();

    await navigateTo(reopened, 'Medication search');
    await expect(
      reopened.getByRole('heading', { name: 'Local medication search' }),
    ).toBeVisible();

    await searchAndExpectMedication(
      reopened,
      'placebexium',
      'Open Placebex shell-test-v2',
    );
    await searchAndExpectMedication(
      reopened,
      'fictivol',
      'Open Fictivol shell-test-v2',
    );

    await reopened
      .getByRole('link', { name: 'Open Fictivol shell-test-v2', exact: true })
      .click();
    await expect(
      reopened.getByRole('heading', {
        name: 'Fictivol shell-test-v2',
        level: 1,
      }),
    ).toBeVisible();
    await reopened.reload();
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

    await reopened.reload();
    await expect(
      reopened.getByRole('heading', {
        name: 'Fictivol shell-test-v2',
        level: 1,
      }),
    ).toBeVisible();

    expect(
      server.requests
        .slice(requestsAfterOffline)
        .filter((path) => path !== '/sw.js'),
    ).toEqual([]);
    expect(await getUnexpectedCspViolations(reopened)).toEqual([]);
  } finally {
    await reopened.close();
  }
}

async function verifyFailedRefreshesPreserveV1(
  page: Page,
  server: ProductionServer,
  v1: AppwriteCatalogueVersionFixture,
  corruptV2: AppwriteCatalogueVersionFixture,
): Promise<void> {
  const datasetSection = page.getByTestId('dataset-section');
  const downloadDate = datasetSection.locator('dt:text-is("Downloaded") + dd');
  const lastWorkingDate = await downloadDate.innerText();
  expect(Date.parse(lastWorkingDate)).not.toBeNaN();

  // Corrupt v2 Storage payload is rejected during verification and keeps v1 live.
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
  await expect(downloadDate).toHaveText(lastWorkingDate);

  await navigateTo(page, 'Medication search');
  await searchAndExpectMedication(
    page,
    'fictivol',
    'Open Fictivol shell-test-v1',
  );

  // Malformed manifest row is rejected before activation and preserves v1.
  await navigateTo(page, 'Development status');
  server.catalogue({ kind: 'invalid-manifest' });
  await page.reload();
  await expect(datasetSection).toHaveAttribute(
    'data-dataset-state',
    'update-failed',
  );
  await expect(datasetSection.getByRole('alert')).toContainText(
    'The previously downloaded dataset is kept.',
  );

  // Unreachable Appwrite endpoint (HTTP 503) also preserves v1.
  server.catalogue({ kind: 'http-503' });
  await page.reload();
  await expect(datasetSection).toHaveAttribute(
    'data-dataset-state',
    'update-failed',
  );
  await expect(datasetSection.getByRole('alert')).toContainText(
    'The previously downloaded dataset is kept.',
  );
}

test('built hosted-mode Shell Test ANMDMR app under unchanged connect-src self CSP acquires gzip v1 automatically, refreshes to v2, and works after cold offline reopen', async ({
  page,
  context,
  request,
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
    await verifyProductionCspAndNonProxy(request, server.url);
    await attachCspViolationTracker(page);
    await verifyFirstOnlineAcquisition(page, server, v1);

    await navigateTo(page, 'Development status');
    const status = page.getByTestId('dataset-section');
    const downloadDate = status.locator('dt:text-is("Downloaded") + dd');
    const lastWorkingDate = await downloadDate.innerText();
    expect(Date.parse(lastWorkingDate)).not.toBeNaN();
    server.catalogue({ kind: 'http-503' });
    await page.reload();
    await expect(status).toHaveAttribute('data-dataset-state', 'update-failed');
    await expect(downloadDate).toHaveText(lastWorkingDate);
    await navigateTo(page, 'Medication search');
    await searchAndExpectMedication(
      page,
      'fictivol',
      'Open Fictivol shell-test-v1',
    );
    await verifyOnlineRefreshToV2(page, server, v1, v2);
    await page.close();
    await verifyColdOfflineReopen(context, server);
  } finally {
    await server.close();
  }
});

test('ordinary initial Appwrite outage fails honestly and recovers once the endpoint is healthy', async ({
  page,
}) => {
  const server = await productionServer(undefined, { securityHeaders: true });
  server.revision('shell-test-catalogue');
  server.catalogue({ kind: 'http-503' });
  await attachCspViolationTracker(page);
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

    server.catalogue({ kind: 'default' });
    await page.getByRole('button', { name: 'Retry download' }).click();
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');
    await expect(
      page.getByText('Synthetic development data — not for clinical use.'),
    ).toBeVisible();

    await navigateTo(page, 'Medication search');
    await searchAndExpectMedication(
      page,
      'fictivol',
      'Open Fictivol shell-test-v1',
    );
    expect(await getUnexpectedCspViolations(page)).toEqual([]);
  } finally {
    await server.close();
  }
});

test('corrupt or unreachable new version leaves the last valid local catalogue live, and recovery activates the valid update', async ({
  page,
}) => {
  const server = await productionServer(undefined, { securityHeaders: true });
  server.revision('shell-test-catalogue');
  await attachCspViolationTracker(page);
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
    await page.goto(`${server.url}/status`);
    const datasetSection = page.getByTestId('dataset-section');
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');
    await expect(datasetSection).toContainText('synthetic-shell-test-v1');

    await verifyFailedRefreshesPreserveV1(page, server, v1, corruptV2);

    // Recover with the valid v2 Appwrite publication: subsequent online run activates v2.
    server.catalogue({
      kind: 'custom',
      state: buildAppwriteContractState([v1, validV2]),
    });
    await page.reload();
    await expect(datasetSection).toHaveAttribute('data-dataset-state', 'ready');
    await expect(datasetSection).toContainText('synthetic-shell-test-v2');

    await navigateTo(page, 'Medication search');
    await searchAndExpectMedication(
      page,
      'fictivol',
      'Open Fictivol shell-test-v2',
    );
    expect(await getUnexpectedCspViolations(page)).toEqual([]);
  } finally {
    await server.close();
  }
});
