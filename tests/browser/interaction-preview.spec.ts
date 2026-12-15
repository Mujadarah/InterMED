import { test, expect, type Page } from '@playwright/test';
import { productionServer } from './production-server';

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function pickInlineByKeyboard(page: Page, query: string, steps = 1) {
  const input = page.getByRole('combobox', {
    name: /Search fictional products|Search fictional replacement/i,
  });
  await input.fill(query);
  await expect(page.getByRole('listbox')).toBeVisible();
  for (let index = 0; index < steps; index += 1) {
    await input.press('ArrowDown');
  }
  await input.press('Enter');
}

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

test('inline offline picker disambiguates matches, avoids auto-selection and accidental checks, supports keyboard/replace/clear, and fits mobile/desktop without overflow', async ({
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
    const input = page.getByRole('combobox', {
      name: /Search fictional products/i,
    });
    await expect(input).toBeVisible();
    server.failure('offline');

    // Single-result query must not auto-select or assess on Enter.
    await input.fill('Fictivol');
    const singleOption = page.getByRole('option');
    await expect(singleOption).toHaveCount(1);
    await expect(singleOption).toHaveAttribute('aria-selected', 'false');
    await input.press('Enter');
    await expect(page.getByText('No products selected.')).toBeVisible();
    await expect(page.getByText('Ingredient pairs')).toHaveCount(0);

    // Ambiguous ingredient query shows disambiguating details for both matches.
    await input.fill('Placebexium');
    const ambiguousOptions = page.getByRole('option');
    await expect(ambiguousOptions).toHaveCount(2);
    await expect(page.getByRole('listbox')).toContainText('Placebex preview');
    await expect(page.getByRole('listbox')).toContainText(
      'Other fixture preview',
    );
    await expectNoHorizontalOverflow(page);

    // Keyboard select two products without accidental assessment.
    await pickInlineByKeyboard(page, 'Fictivol', 1);
    await pickInlineByKeyboard(page, 'Other fixture', 1);
    await expect(
      page.getByRole('button', { name: 'Remove Fictivol preview' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Remove Other fixture preview' }),
    ).toBeVisible();
    await expect(page.getByText('Ingredient pairs')).toHaveCount(0);

    // Replace Other fixture with Placebex inline without accidental assessment.
    await page
      .getByRole('button', { name: 'Replace Other fixture preview' })
      .click();
    await expect(
      page.getByText(/Replacing Other fixture preview/),
    ).toBeVisible();
    await pickInlineByKeyboard(page, 'Placebex', 2);
    await expect(
      page.getByRole('button', { name: 'Remove Placebex preview' }),
    ).toBeVisible();
    await expect(page.getByText('Ingredient pairs')).toHaveCount(0);

    // Explicit check action runs evaluation and renders PR #170 result cards.
    await page.getByRole('button', { name: 'Check selected examples' }).click();
    await expect(
      page.locator('[data-interaction-state="reported"]').first(),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Clear selection resets to empty state cleanly.
    await page.getByRole('button', { name: 'Clear selection' }).click();
    await expect(page.getByText('No products selected.')).toBeVisible();
    expect(externalRequests).toEqual([]);
  } finally {
    await server.close();
  }
});
