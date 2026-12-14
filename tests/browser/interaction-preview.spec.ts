import { test, expect } from '@playwright/test';
import { productionServer } from './production-server';

test('hands off fictional products offline, renders result cards with explicit states, and toggles evidence details by keyboard', async ({
  page,
}) => {
  const server = await productionServer();
  server.revision('clinical-preview');
  const externalRequests: string[] = [];
  const serverOrigin = new URL(server.url).origin;
  page.on('request', (request) => {
    const origin = new URL(request.url()).origin;
    if (origin !== serverOrigin) externalRequests.push(request.url());
  });
  try {
    await page.goto(server.url + '/interactions');
    await expect(
      page.getByText('Shell available offline', { exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Load fictional examples' }).click();
    const find = page.getByRole('link', { name: /Find a fictional/ });
    await expect(find).toBeVisible();
    await page.reload();
    await expect(find).toBeVisible();
    server.failure('offline');
    for (const name of ['Fictivol', 'Placebex', 'Other fixture']) {
      await find.click();
      await page.getByRole('searchbox').fill(name);
      await page
        .getByRole('link', { name: 'Open ' + name + ' preview', exact: true })
        .click();
      await page
        .getByRole('link', { name: 'Add to interaction preview' })
        .click();
      await expect(
        page.getByRole('button', { name: 'Remove ' + name + ' preview' }),
      ).toBeVisible();
    }

    await expect(
      page.getByText(/Duplicate exposure to Placebexium/),
    ).toBeVisible();

    const reportedCard = page
      .locator('[data-interaction-state="reported"]')
      .first();
    await expect(reportedCard).toBeVisible();
    await expect(reportedCard).toContainText('Interaction reported');
    await expect(reportedCard).toContainText('Route: oral-fictional');
    await expect(reportedCard).toContainText('Severity: Fixture band A');
    await expect(reportedCard).toContainText(
      'Fictional record for interface verification only.',
    );

    const detailsToggle = reportedCard.getByRole('button', {
      name: /evidence details for/i,
    });
    await expect(detailsToggle).toHaveAttribute('aria-expanded', 'false');
    const controlsId = await detailsToggle.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();
    const panel = page.locator(`#${controlsId}`);
    await expect(panel).toBeHidden();

    await detailsToggle.focus();
    await page.keyboard.press('Enter');
    await expect(detailsToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Synthetic fixture 001');
    await expect(panel).not.toContainText('Evidence quality');
    await expect(panel).not.toContainText('Mechanism');

    await page.keyboard.press('Space');
    await expect(detailsToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeHidden();

    await expect(
      page
        .locator('[data-interaction-state="no-interaction-found"]')
        .first()
        .getByText('No interaction found in checked sources', { exact: true }),
    ).toBeVisible();

    const notAssessedCard = page
      .locator('[data-interaction-state="not-assessed"]')
      .first();
    await expect(
      notAssessedCard.getByText('Not assessed', { exact: true }),
    ).toBeVisible();
    const badgeBg = await notAssessedCard
      .locator('.interaction-state-badge')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    // Neutral slate tint (#e9eff1 = rgb(233, 239, 241)), never green reassurance.
    expect(badgeBg).toBe('rgb(233, 239, 241)');
    expect(externalRequests).toEqual([]);
  } finally {
    await server.close();
  }
});
