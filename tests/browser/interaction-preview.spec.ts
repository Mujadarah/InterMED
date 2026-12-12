import { test, expect } from '@playwright/test';
import { productionServer } from './production-server';

test('hands off fictional products offline and distinguishes unexamined pairs', async ({
  page,
}) => {
  const server = await productionServer();
  server.revision('clinical-preview');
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
    await expect(
      page.getByText(/No record in the evaluated synthetic source/).first(),
    ).toBeVisible();
    await expect(page.getByText(/— Not evaluated/).first()).toBeVisible();
    await expect(page.getByText(/Synthetic fixture 001/)).toBeVisible();
  } finally {
    await server.close();
  }
});
