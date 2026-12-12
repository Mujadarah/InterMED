import { expect, test } from '@playwright/test';

test('launches a nonclinical shell without external requests or input forms', async ({
  page,
}) => {
  const external: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).hostname !== '127.0.0.1')
      external.push(request.url());
  });
  await page.goto('/');
  await expect(
    page.getByText('Development · Not for clinical use'),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'A foundation for InterMED' }),
  ).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  expect(external).toEqual([]);
});

test('navigates and reloads a deep link', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Development status' }).click();
  await expect(page).toHaveURL(/\/status$/);
  await expect(
    page.getByRole('heading', { name: 'Development status' }),
  ).toBeVisible();
  // A route heading is focusable, so navigation focus lands on the heading
  // rather than on the main region around it.
  await expect(
    page.getByRole('heading', { name: 'Development status' }),
  ).toBeFocused();
  await page.reload();
  await expect(
    page
      .getByRole('complementary', { name: 'Application shell' })
      .getByText(/No cloud medication service is enabled/),
  ).toBeVisible();
});

test('recovers from an unknown route', async ({ page }) => {
  await page.goto('/unavailable');
  await expect(
    page.getByRole('heading', { name: 'Page unavailable' }),
  ).toBeVisible();
  await expect(page).toHaveTitle('Page unavailable · InterMED · Development');
  await page.getByRole('link', { name: 'Return to overview' }).click();
  await expect(
    page.getByRole('heading', { name: 'A foundation for InterMED' }),
  ).toBeVisible();
  await expect(page).toHaveTitle('Overview · InterMED · Development');
});

test('supports keyboard skip navigation', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'A foundation for InterMED' }),
  ).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('link', { name: 'Skip to content' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
});

test('fits the viewport and records a synthetic shell screenshot', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await expect(
    page.getByText('Development · Not for clinical use'),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('shell.png'),
    fullPage: true,
  });
});

test('shows local diagnostics on status without external requests', async ({
  page,
}) => {
  const external: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).hostname !== '127.0.0.1')
      external.push(request.url());
  });
  await page.goto('/status');
  const diagnostics = page.getByRole('region', {
    name: 'Diagnostics',
    exact: true,
  });
  await expect(diagnostics).toBeVisible();
  const report = diagnostics.locator('pre.diagnostics-report');
  await expect(report).toContainText('Runtime mode: mock');
  await expect(report).toContainText(
    'Interaction provider id: synthetic-ddi-local',
  );
  await expect(report).toContainText(
    'Interaction provider synthetic (not for clinical use): true',
  );
  await expect(report).toContainText(
    'Interaction provider clinical release approved: false',
  );
  await expect(report).toContainText('clinically-reviewed');
  await expect(
    diagnostics.getByRole('button', { name: 'Copy diagnostics' }),
  ).toBeEnabled();
  const download = diagnostics.getByRole('button', {
    name: 'Download diagnostics JSON',
  });
  await download.focus();
  await expect(download).toBeFocused();
  const downloaded = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  expect((await downloaded).suggestedFilename()).toMatch(
    /^intermed-diagnostics-\d{4}-\d{2}-\d{2}\.json$/,
  );
  await expect(diagnostics.getByRole('status')).toContainText(
    'Diagnostics downloaded.',
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(external).toEqual([]);
});
