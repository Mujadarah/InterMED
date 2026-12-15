import { expect, test } from '@playwright/test';

test('calculates BMI on the development calculators page', async ({ page }) => {
  await page.goto('/calculators');
  await expect(
    page.getByRole('heading', { name: 'Calculators' }),
  ).toBeVisible();
  await expect(
    page.getByText('Development preview — not for clinical use.'),
  ).toBeVisible();

  await expect(page.getByLabel('Height unit')).toHaveValue('cm');
  await page.getByLabel('Weight', { exact: true }).fill('70');
  await page.getByLabel('Height', { exact: true }).fill('175');
  await page.getByLabel('Age in years').fill('30');
  await page.getByRole('button', { name: 'Calculate' }).click();

  await expect(page.getByText('Result: 22.9 kg/m²')).toBeVisible();
  await expect(page.getByText(/Normal range/)).toBeVisible();
  await expect(
    page.getByText('Review status: CLINICALLY REVIEWED'),
  ).toBeVisible();
});

test('keeps unit selects beside numeric inputs and fits mobile and desktop layouts', async ({
  page,
}) => {
  await page.goto('/calculators');
  await expect(
    page.getByRole('heading', { name: 'Calculators' }),
  ).toBeVisible();

  for (const viewport of [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    const weightInput = page.getByLabel('Weight', { exact: true });
    const weightUnit = page.getByLabel('Weight unit');
    const weightInputBox = await weightInput.boundingBox();
    const weightUnitBox = await weightUnit.boundingBox();
    expect(weightInputBox).not.toBeNull();
    expect(weightUnitBox).not.toBeNull();
    expect(Math.abs(weightInputBox!.y - weightUnitBox!.y)).toBeLessThan(10);
    expect(weightUnitBox!.x).toBeGreaterThanOrEqual(
      weightInputBox!.x + weightInputBox!.width - 1,
    );
    expect(weightUnitBox!.width).toBeGreaterThanOrEqual(44);
    expect(weightUnitBox!.height).toBeGreaterThanOrEqual(44);

    // Switch to Cockcroft–Gault to verify longest unit label (µmol/L) and inline sex radios.
    await page
      .getByRole('radio', {
        name: 'Creatinine clearance, Cockcroft–Gault (adult)',
      })
      .click();
    const creatinineInput = page.getByLabel('Serum creatinine');
    const creatinineUnit = page.getByLabel('Creatinine unit');
    await creatinineUnit.selectOption('µmol/L');
    const crInputBox = await creatinineInput.boundingBox();
    const crUnitBox = await creatinineUnit.boundingBox();
    expect(crInputBox).not.toBeNull();
    expect(crUnitBox).not.toBeNull();
    expect(Math.abs(crInputBox!.y - crUnitBox!.y)).toBeLessThan(10);
    expect(crUnitBox!.x).toBeGreaterThanOrEqual(
      crInputBox!.x + crInputBox!.width - 1,
    );

    const femaleLabel = page.locator('.calculator-category-options label', {
      has: page.getByRole('radio', { name: 'Female', exact: true }),
    });
    const maleLabel = page.locator('.calculator-category-options label', {
      has: page.getByRole('radio', { name: 'Male', exact: true }),
    });
    const femaleBox = await femaleLabel.boundingBox();
    const maleBox = await maleLabel.boundingBox();
    expect(femaleBox).not.toBeNull();
    expect(maleBox).not.toBeNull();
    expect(Math.abs(femaleBox!.y - maleBox!.y)).toBeLessThan(10);
    expect(femaleBox!.height).toBeGreaterThanOrEqual(44);
    expect(maleBox!.height).toBeGreaterThanOrEqual(44);

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);

    // Return to BMI for the next viewport iteration.
    await page.getByRole('radio', { name: 'Body mass index (adult)' }).click();
  }

  // Desktop: 2-column selector and 2-column numeric fields with no overflow.
  await page.setViewportSize({ width: 1280, height: 800 });
  const choiceLabels = page.locator('.calculator-choice-list label');
  const firstChoiceBox = await choiceLabels.nth(0).boundingBox();
  const secondChoiceBox = await choiceLabels.nth(1).boundingBox();
  expect(firstChoiceBox).not.toBeNull();
  expect(secondChoiceBox).not.toBeNull();
  expect(Math.abs(firstChoiceBox!.y - secondChoiceBox!.y)).toBeLessThan(10);

  const weightFieldBox = await page
    .locator('.calculator-fields > .calculator-field')
    .nth(0)
    .boundingBox();
  const heightFieldBox = await page
    .locator('.calculator-fields > .calculator-field')
    .nth(1)
    .boundingBox();
  expect(weightFieldBox).not.toBeNull();
  expect(heightFieldBox).not.toBeNull();
  expect(Math.abs(weightFieldBox!.y - heightFieldBox!.y)).toBeLessThan(10);
});

test('protects keyboard navigation, clear inputs, and zoom-safe sizing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/calculators');
  await expect(
    page.getByRole('heading', { name: 'Calculators' }),
  ).toBeVisible();

  // Keep input/select font-size >= 16px to prevent iOS Safari focus auto-zoom.
  const controlFontSizes = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        '.calculator-form input[type="text"], .calculator-form select',
      ),
    ).map((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
  );
  expect(controlFontSizes.length).toBeGreaterThan(0);
  for (const size of controlFontSizes) {
    expect(size).toBeGreaterThanOrEqual(16);
  }

  // Native arrow-key navigation works on the calculator radio group.
  const bmiRadio = page.getByRole('radio', { name: 'Body mass index (adult)' });
  await bmiRadio.focus();
  await page.keyboard.press('ArrowDown');
  await expect(
    page.getByRole('radio', {
      name: 'Body surface area, Mosteller (adult estimate)',
    }),
  ).toBeChecked();

  // Enter submits the form and Clear inputs resets fields and result.
  await page.getByLabel('Weight', { exact: true }).fill('70');
  await page.getByLabel('Height', { exact: true }).fill('175');
  await page.getByLabel('Age in years').fill('30');
  await page.getByLabel('Age in years').press('Enter');
  await expect(page.getByText('Result: 1.84 m²')).toBeVisible();

  await page.getByRole('button', { name: 'Clear inputs' }).click();
  await expect(page.getByLabel('Weight', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Height', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Age in years')).toHaveValue('');
  await expect(page.getByText(/No result yet/)).toBeVisible();

  // 200% text scaling on a mobile viewport keeps the calculator section free of horizontal overflow.
  const zoomOverflow = await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
    const section = document.querySelector<HTMLElement>('.calculators-page');
    const form = document.querySelector<HTMLElement>('.calculator-form');
    return {
      sectionScrollWidth: section?.scrollWidth ?? 0,
      sectionClientWidth: section?.clientWidth ?? 0,
      formRight: form?.getBoundingClientRect().right ?? 0,
      innerWidth: window.innerWidth,
    };
  });
  expect(zoomOverflow.sectionScrollWidth).toBeLessThanOrEqual(
    zoomOverflow.sectionClientWidth + 1,
  );
  expect(zoomOverflow.formRight).toBeLessThanOrEqual(
    zoomOverflow.innerWidth + 1,
  );
});

test('suggests centimetres without changing the entered value or selected unit', async ({
  page,
}) => {
  await page.goto('/calculators');
  const unit = page.getByLabel('Height unit');
  const height = page.getByLabel('Height', { exact: true });
  const calculate = page.getByRole('button', { name: 'Calculate' });
  await unit.selectOption('m');
  await height.fill('168');
  await page.getByLabel('Weight', { exact: true }).fill('62');
  await page.getByLabel('Age in years').fill('40');
  await calculate.click();
  await expect(page.getByRole('alert')).toContainText(
    'switch Height unit to cm',
  );
  await expect(unit).toHaveValue('m');
  await expect(height).toHaveValue('168');
  await unit.selectOption('cm');
  await calculate.click();
  await expect(page.getByText('Result: 22.0 kg/m²')).toBeVisible();
});

test('manages focus on confirmation and post-confirm results, out-of-population errors, and radiogroup ARIA', async ({
  page,
}) => {
  await page.goto('/calculators');
  await expect(
    page.getByRole('radiogroup', { name: 'Choose a calculator' }),
  ).toBeVisible();

  // Out-of-population marks Age in years aria-invalid, renders inline error, and focuses it.
  await page.getByLabel('Weight', { exact: true }).fill('70');
  await page.getByLabel('Height', { exact: true }).fill('175');
  await page.getByLabel('Age in years').fill('17');
  await page.getByRole('button', { name: 'Calculate' }).click();

  const ageInput = page.getByLabel('Age in years');
  await expect(ageInput).toHaveAttribute('aria-invalid', 'true');
  await expect(ageInput).toHaveAttribute(
    'aria-describedby',
    'calculator-age-help calculator-age-error',
  );
  await expect(ageInput).toBeFocused();
  await expect(page.locator('#calculator-age-error')).toContainText(
    'adults aged 18 years or older',
  );

  // Soft-check confirmation focuses confirmation h2 with visible outline; confirming focuses result h2.
  await page.getByLabel('Weight', { exact: true }).fill('260');
  await page.getByLabel('Age in years').fill('45');
  await page.getByRole('button', { name: 'Calculate' }).click();

  const confirmationHeading = page.getByRole('heading', {
    level: 2,
    name: 'These values need explicit confirmation before calculation:',
  });
  await expect(confirmationHeading).toBeFocused();
  const confirmOutline = await confirmationHeading.evaluate(
    (el) => getComputedStyle(el).outlineStyle,
  );
  expect(confirmOutline).not.toBe('none');

  await page.getByRole('button', { name: 'I confirm these values' }).click();
  const resultHeading = page.getByRole('heading', {
    level: 2,
    name: /Result:.*kg\/m²/,
  });
  await expect(resultHeading).toBeVisible();
  await expect(resultHeading).toBeFocused();
  const resultOutline = await resultHeading.evaluate(
    (el) => getComputedStyle(el).outlineStyle,
  );
  expect(resultOutline).not.toBe('none');

  // Category radiogroup keeps aria-describedby on the fieldset without duplicating it on radio inputs.
  await page
    .getByRole('radio', { name: 'eGFR, CKD-EPI 2021 creatinine (adult)' })
    .click();
  const sexGroup = page.getByRole('radiogroup', {
    name: 'Sex coefficient used by the equation (female/male)',
  });
  await expect(sexGroup).toHaveAttribute(
    'aria-describedby',
    'calculator-sex-help',
  );
  await expect(
    sexGroup.locator('input[type="radio"][aria-describedby]'),
  ).toHaveCount(0);
});
