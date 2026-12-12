import { expect, test } from '@playwright/test';
import { productionServer } from './production-server';

test('serves the non-device reference build without /calculators or clinical diagnostics', async ({
  page,
}) => {
  const server = await productionServer();
  server.revision('reference');
  try {
    await page.goto(server.url);
    await expect(
      page.getByRole('heading', { name: 'InterMED Medication Reference' }),
    ).toBeVisible();
    await expect(
      page.getByText('Medication reference library · Not a medical device'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /calculators/i })).toHaveCount(
      0,
    );
    await expect(page).toHaveTitle('InterMED · Medication Reference');

    // Deep-linking to /calculators in the reference build must land on the
    // unknown-route recovery screen, not on CalculatorsPage.
    await page.goto(`${server.url}/calculators`);
    await expect(
      page.getByRole('heading', { name: 'Page unavailable' }),
    ).toBeVisible();
    await expect(
      page.getByText(
        'This route is not part of the InterMED medication reference library.',
      ),
    ).toBeVisible();

    // Library status diagnostics omit calculators and interaction providers.
    await page.goto(`${server.url}/status`);
    await expect(
      page.getByRole('heading', { name: 'Library status' }),
    ).toBeVisible();
    const diagnostics = page.getByRole('region', {
      name: 'Diagnostics',
      exact: true,
    });
    await expect(diagnostics).toBeVisible();
    const report = diagnostics.locator('pre.diagnostics-report');
    await expect(report).toContainText('Release profile: reference');
    await expect(report).not.toContainText('Calculator');
    await expect(report).not.toContainText('Interaction provider');
  } finally {
    await server.close();
  }
});
