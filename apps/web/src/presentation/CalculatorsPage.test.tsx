// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it } from 'vitest';
import { CalculatorsPage } from './CalculatorsPage';

afterEach(cleanup);

function renderPage() {
  render(
    <MemoryRouter>
      <CalculatorsPage />
    </MemoryRouter>,
  );
}

async function fillInputs(
  user: ReturnType<typeof userEvent.setup>,
  values: { weight: string; height: string; age: string },
) {
  await user.clear(screen.getByLabelText('Weight'));
  await user.type(screen.getByLabelText('Weight'), values.weight);
  await user.clear(screen.getByLabelText('Height'));
  await user.type(screen.getByLabelText('Height'), values.height);
  await user.clear(screen.getByLabelText('Age in years'));
  await user.type(screen.getByLabelText('Age in years'), values.age);
}

async function calculate(
  user: ReturnType<typeof userEvent.setup>,
  values: { weight: string; height: string; age: string },
) {
  await fillInputs(user, values);
  await user.click(screen.getByRole('button', { name: 'Calculate' }));
}

it('calculates a normal BMI and always shows the review badge and limitations', async () => {
  const user = userEvent.setup();
  renderPage();

  expect(
    screen.getByText('Development preview — not for clinical use.'),
  ).toBeVisible();
  expect(screen.getByText('Review status: CLINICALLY REVIEWED')).toBeVisible();
  expect(screen.getByText('Limitations')).toBeVisible();
  expect(
    screen.getByText(/Technical bounds, not clinically validated/, {
      exact: false,
    }),
  ).toBeVisible();

  await calculate(user, { weight: '70', height: '175', age: '30' });

  expect(screen.getByText('Result: 22.9 kg/m²')).toBeVisible();
  expect(screen.getByText(/Normal range/, { exact: false })).toBeVisible();
});

it('uses an unambiguous decimal comma without changing the displayed input', async () => {
  const user = userEvent.setup();
  renderPage();
  await calculate(user, { weight: '70,5', height: '175', age: '30' });
  expect(screen.getByLabelText('Weight')).toHaveValue('70,5');
  expect(screen.getByText('Result: 23.0 kg/m²')).toBeVisible();
});

it('does not silently interpret an ambiguous comma as a decimal or thousands separator', async () => {
  const user = userEvent.setup();
  renderPage();
  await calculate(user, { weight: '70,125', height: '175', age: '30' });
  expect(screen.getByLabelText('Weight')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(screen.getByLabelText('Weight')).toHaveFocus();
  expect(screen.queryByText(/^Result: .*kg/)).not.toBeInTheDocument();
});

it('shows the boundary note when the display crosses a WHO cutoff', async () => {
  const user = userEvent.setup();
  renderPage();

  await calculate(user, { weight: '99.84', height: '200', age: '30' });

  expect(screen.getByText('Result: 25.0 kg/m²')).toBeVisible();
  expect(
    screen.getByText(/Classification:.*Normal range/, { exact: false }),
  ).toBeVisible();
  const note = screen.getByText(
    'Classified as Normal range from the unrounded value 24.96 kg/m² (WHO international adult classification, WHO Technical Report Series 894 (2000)). The displayed value 25.0 kg/m² would fall in Pre-obese (overweight); the classification uses the unrounded value.',
  );
  expect(note).toBeVisible();
  expect(note.textContent).toContain('Pre-obese (overweight)');
});

it('calculates BSA on the Mosteller calculator', async () => {
  const user = userEvent.setup();
  renderPage();

  await user.click(
    screen.getByRole('radio', {
      name: 'Body surface area, Mosteller (adult estimate)',
    }),
  );
  await calculate(user, { weight: '70', height: '175', age: '30' });

  expect(screen.getByText('Result: 1.84 m²')).toBeVisible();
});

it('keeps an entered height in its unit when switching calculators', async () => {
  const user = userEvent.setup();
  renderPage();

  await user.type(screen.getByLabelText('Weight'), '70');
  await user.selectOptions(screen.getByLabelText('Height unit'), 'm');
  await user.type(screen.getByLabelText('Height'), '1.75');
  await user.type(screen.getByLabelText('Age in years'), '30');
  expect(screen.getByLabelText('Height unit')).toHaveValue('m');
  await user.click(
    screen.getByRole('radio', {
      name: 'Body surface area, Mosteller (adult estimate)',
    }),
  );

  // 1.75 stays metres; it is not reinterpreted as 1.75 cm.
  expect(screen.getByLabelText('Height')).toHaveValue('1.75');
  expect(screen.getByLabelText('Height unit')).toHaveValue('m');
  await user.click(screen.getByRole('button', { name: 'Calculate' }));
  expect(screen.getByText('Result: 1.84 m²')).toBeVisible();
});

it('renders BSA to two decimal places for a whole-number result', async () => {
  const user = userEvent.setup();
  renderPage();

  await user.click(
    screen.getByRole('radio', {
      name: 'Body surface area, Mosteller (adult estimate)',
    }),
  );
  expect(screen.getByLabelText('Height unit')).toHaveValue('cm');
  await calculate(user, { weight: '80', height: '180', age: '30' });

  expect(screen.getByText('Result: 2.00 m²')).toBeVisible();
});

it('takes the review badge from the returned result once calculated', async () => {
  const user = userEvent.setup();
  renderPage();

  expect(screen.getByText('Review status: CLINICALLY REVIEWED')).toBeVisible();

  await calculate(user, { weight: '70', height: '175', age: '17' });

  expect(
    screen.getByText(/Outside this release's scope/, { exact: false }),
  ).toBeVisible();
  expect(
    screen.queryByText(/Result:/, { exact: false }),
  ).not.toBeInTheDocument();
  expect(screen.getByText('Review status: CLINICALLY REVIEWED')).toBeVisible();
});

it('normalizes pound and inch inputs before calculating', async () => {
  const user = userEvent.setup();
  renderPage();

  await user.selectOptions(screen.getByLabelText('Weight unit'), 'lb');
  await user.selectOptions(screen.getByLabelText('Height unit'), 'in');
  await calculate(user, {
    weight: String(70 / 0.45359237),
    height: String(175 / 2.54),
    age: '30',
  });

  expect(screen.getByText('Result: 22.9 kg/m²')).toBeVisible();
});

it('requires explicit confirmation before calculating unusual values', async () => {
  const user = userEvent.setup();
  renderPage();

  await calculate(user, { weight: '20', height: '175', age: '30' });

  expect(
    screen.queryByText(/Result:/, { exact: false }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText(/outside the .*30–250 kg check range/, {
      exact: false,
    }),
  ).toBeVisible();
  const confirm = screen.getByRole('button', {
    name: 'I confirm these values',
  });
  await user.click(confirm);

  expect(screen.getByText(/Result:.*kg\/m²/, { exact: false })).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'I confirm these values' }),
  ).not.toBeInTheDocument();
});

it('shows out-of-population for age 17 without a number and focuses the age input', async () => {
  const user = userEvent.setup();
  renderPage();

  await calculate(user, { weight: '70', height: '175', age: '17' });

  const ageInput = screen.getByLabelText('Age in years');
  expect(ageInput).toHaveAttribute('aria-invalid', 'true');
  expect(ageInput).toHaveAttribute(
    'aria-describedby',
    'calculator-age-help calculator-age-error',
  );
  expect(ageInput).toHaveFocus();
  expect(document.getElementById('calculator-age-error')).toHaveTextContent(
    /adults aged 18 years or older/,
  );
  expect(
    within(screen.getByRole('alert')).getByText(
      /adults aged 18 years or older/,
      { exact: false },
    ),
  ).toBeVisible();
  expect(
    screen.queryByText(/Result:/, { exact: false }),
  ).not.toBeInTheDocument();

  await user.type(ageInput, '8');
  expect(ageInput).not.toHaveAttribute('aria-invalid');
});

it('shows engine messages for invalid inputs without a number', async () => {
  const user = userEvent.setup();
  renderPage();

  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  expect(
    screen.getByText(/cannot be calculated/, { exact: false }),
  ).toBeVisible();
  expect(
    screen.queryByText(/Result:/, { exact: false }),
  ).not.toBeInTheDocument();
});

async function selectCalculator(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(screen.getByRole('radio', { name }));
}

async function fillRenalInputs(
  user: ReturnType<typeof userEvent.setup>,
  values: { creatinine: string; age: string },
) {
  await user.clear(screen.getByLabelText('Serum creatinine'));
  await user.type(screen.getByLabelText('Serum creatinine'), values.creatinine);
  await user.clear(screen.getByLabelText('Age in years'));
  await user.type(screen.getByLabelText('Age in years'), values.age);
}

it('calculates CKD-EPI eGFR for female and male without pre-selecting sex', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'eGFR, CKD-EPI 2021 creatinine (adult)');

  expect(screen.getByRole('radio', { name: 'Female' })).not.toBeChecked();
  expect(screen.getByRole('radio', { name: 'Male' })).not.toBeChecked();

  await fillRenalInputs(user, { creatinine: '1', age: '60' });
  await user.click(screen.getByRole('radio', { name: 'Female' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  expect(screen.getByText('eGFR')).toBeVisible();
  expect(screen.getByText('Result: 64 mL/min/1.73 m²')).toBeVisible();

  await user.click(screen.getByRole('radio', { name: 'Male' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  expect(screen.getByText('Result: 86 mL/min/1.73 m²')).toBeVisible();
});

it('matches milligram and micromole creatinine results for CKD-EPI', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'eGFR, CKD-EPI 2021 creatinine (adult)');
  await user.selectOptions(screen.getByLabelText('Creatinine unit'), 'µmol/L');
  await fillRenalInputs(user, { creatinine: '88.4', age: '60' });
  await user.click(screen.getByRole('radio', { name: 'Female' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  expect(screen.getByText('Result: 64 mL/min/1.73 m²')).toBeVisible();
});

it('calculates Cockcroft-Gault clearance for male and female', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'Creatinine clearance, Cockcroft–Gault (adult)');
  expect(
    screen.getByRole('radio', { name: 'Actual body weight' }),
  ).not.toBeChecked();
  expect(
    screen.getByRole('radio', { name: 'Ideal body weight' }),
  ).not.toBeChecked();
  expect(
    screen.getByRole('radio', { name: 'Adjusted body weight' }),
  ).not.toBeChecked();

  await user.clear(screen.getByLabelText('Body weight entered (kg or lb)'));
  await user.type(
    screen.getByLabelText('Body weight entered (kg or lb)'),
    '72',
  );
  await fillRenalInputs(user, { creatinine: '1', age: '60' });
  await user.click(screen.getByRole('radio', { name: 'Actual body weight' }));
  await user.click(screen.getByRole('radio', { name: 'Male' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  expect(screen.getByText('Creatinine clearance (unindexed)')).toBeVisible();
  expect(
    screen.getByText('Result: 80 mL/min — weight entered: Actual body weight'),
  ).toBeVisible();
  expect(
    screen.queryByText(
      /has not calculated or validated the ideal or adjusted/,
      {
        exact: false,
      },
    ),
  ).not.toBeInTheDocument();

  await user.click(screen.getByRole('radio', { name: 'Female' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  expect(
    screen.getByText('Result: 68 mL/min — weight entered: Actual body weight'),
  ).toBeVisible();
});

it('shows the not-validated note for ideal and adjusted conventions', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'Creatinine clearance, Cockcroft–Gault (adult)');
  await user.clear(screen.getByLabelText('Body weight entered (kg or lb)'));
  await user.type(
    screen.getByLabelText('Body weight entered (kg or lb)'),
    '72',
  );
  await fillRenalInputs(user, { creatinine: '1', age: '60' });
  await user.click(screen.getByRole('radio', { name: 'Male' }));

  await user.click(screen.getByRole('radio', { name: 'Ideal body weight' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));
  expect(
    screen.getByText('Result: 80 mL/min — weight entered: Ideal body weight'),
  ).toBeVisible();
  expect(
    screen.getByText(/has not calculated or validated the ideal or adjusted/, {
      exact: false,
    }),
  ).toBeVisible();

  await user.click(screen.getByRole('radio', { name: 'Adjusted body weight' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));
  expect(
    screen.getByText(
      'Result: 80 mL/min — weight entered: Adjusted body weight',
    ),
  ).toBeVisible();
  expect(
    screen.getByText(/has not calculated or validated the ideal or adjusted/, {
      exact: false,
    }),
  ).toBeVisible();
});

it('requires the weight convention before calculating Cockcroft-Gault', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'Creatinine clearance, Cockcroft–Gault (adult)');
  await user.clear(screen.getByLabelText('Body weight entered (kg or lb)'));
  await user.type(
    screen.getByLabelText('Body weight entered (kg or lb)'),
    '72',
  );
  await fillRenalInputs(user, { creatinine: '1', age: '60' });
  await user.click(screen.getByRole('radio', { name: 'Male' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  expect(
    screen.getByText(/cannot be calculated/, { exact: false }),
  ).toBeVisible();
  expect(
    screen.queryByText(/Result:/, { exact: false }),
  ).not.toBeInTheDocument();
});

it('clears the weight convention when switching calculators', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'Creatinine clearance, Cockcroft–Gault (adult)');
  await user.click(screen.getByRole('radio', { name: 'Ideal body weight' }));
  expect(
    screen.getByRole('radio', { name: 'Ideal body weight' }),
  ).toBeChecked();

  await selectCalculator(user, 'Body mass index (adult)');
  expect(
    screen.queryByRole('radio', { name: 'Ideal body weight' }),
  ).not.toBeInTheDocument();

  await selectCalculator(user, 'Creatinine clearance, Cockcroft–Gault (adult)');
  expect(
    screen.getByRole('radio', { name: 'Ideal body weight' }),
  ).not.toBeChecked();
  expect(
    screen.getByRole('radio', { name: 'Actual body weight' }),
  ).not.toBeChecked();
  expect(
    screen.getByRole('radio', { name: 'Adjusted body weight' }),
  ).not.toBeChecked();
});

it('shows the missing-required message when sex is not selected', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'eGFR, CKD-EPI 2021 creatinine (adult)');
  await fillRenalInputs(user, { creatinine: '1', age: '60' });
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  // The engine's missing-required message shows at the field and in the
  // result section, with no number.
  const messages = screen.getAllByText(/A required value was not supplied/, {
    exact: false,
  });
  expect(messages).toHaveLength(2);
  for (const message of messages) expect(message).toBeVisible();
  expect(
    screen.queryByText(/Result:/, { exact: false }),
  ).not.toBeInTheDocument();
});

it('shows out-of-population for a renal calculator at age 17 with inline error and focus', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'eGFR, CKD-EPI 2021 creatinine (adult)');
  await fillRenalInputs(user, { creatinine: '1', age: '17' });
  await user.click(screen.getByRole('radio', { name: 'Male' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  const ageInput = screen.getByLabelText('Age in years');
  expect(ageInput).toHaveAttribute('aria-invalid', 'true');
  expect(ageInput).toHaveFocus();
  expect(document.getElementById('calculator-age-error')).toHaveTextContent(
    /adults aged 18 years or older/,
  );
  expect(
    within(screen.getByRole('alert')).getByText(
      /adults aged 18 years or older/,
      { exact: false },
    ),
  ).toBeVisible();
  expect(
    screen.queryByText(/Result:/, { exact: false }),
  ).not.toBeInTheDocument();
});

it('keeps shared inputs and clears the rest when switching calculators', async () => {
  const user = userEvent.setup();
  renderPage();

  await user.type(screen.getByLabelText('Weight'), '70');
  await user.type(screen.getByLabelText('Height'), '175');
  await user.selectOptions(screen.getByLabelText('Height unit'), 'cm');
  await user.type(screen.getByLabelText('Age in years'), '60');

  await selectCalculator(user, 'Creatinine clearance, Cockcroft–Gault (adult)');

  // Weight and age keep their entered values and units; height is gone.
  expect(screen.getByLabelText('Body weight entered (kg or lb)')).toHaveValue(
    '70',
  );
  expect(screen.getByLabelText('Weight unit')).toHaveValue('kg');
  expect(screen.getByLabelText('Age in years')).toHaveValue('60');
  expect(screen.queryByLabelText('Height')).not.toBeInTheDocument();

  await fillRenalInputs(user, { creatinine: '1', age: '60' });
  await user.click(screen.getByRole('radio', { name: 'Female' }));

  await selectCalculator(user, 'Body mass index (adult)');

  // Creatinine and sex do not leak into the BMI calculator.
  expect(screen.queryByLabelText('Serum creatinine')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('radio', { name: 'Female' }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText('Weight')).toHaveValue('70');
  expect(screen.getByLabelText('Age in years')).toHaveValue('60');
});

it('shows the badge and limitations for both renal calculators', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'eGFR, CKD-EPI 2021 creatinine (adult)');
  expect(screen.getByText('Review status: CLINICALLY REVIEWED')).toBeVisible();
  expect(
    screen.getByText(/cystatin C equations are separate/, { exact: false }),
  ).toBeVisible();
  expect(
    screen.getByText(/Technical bounds, not clinically validated/, {
      exact: false,
    }),
  ).toBeVisible();

  await selectCalculator(user, 'Creatinine clearance, Cockcroft–Gault (adult)');
  expect(screen.getByText('Review status: CLINICALLY REVIEWED')).toBeVisible();
  expect(
    screen.getByText(/no drug dosing is provided/i, { exact: false }),
  ).toBeVisible();
  expect(
    screen.getByText(/not intermed's default medication-dosing method/i, {
      exact: false,
    }),
  ).toBeVisible();
  expect(
    screen.getByText(/not interchangeable with CKD-EPI/i, { exact: false }),
  ).toBeVisible();
});

it('keeps selector labels and formula headings consistent with CLINICALLY REVIEWED status', async () => {
  const user = userEvent.setup();
  renderPage();

  const choiceGroup = screen.getByRole('radiogroup', {
    name: 'Choose a calculator',
  });
  const radios = within(choiceGroup).getAllByRole('radio');
  expect(radios).toHaveLength(4);

  const expectedCalculators = [
    {
      choice: 'Body mass index (adult)',
      heading: 'Body mass index (adult)',
    },
    {
      choice: 'Body surface area, Mosteller (adult estimate)',
      heading: 'Body surface area (Mosteller adult estimate)',
    },
    {
      choice: 'eGFR, CKD-EPI 2021 creatinine (adult)',
      heading: 'eGFR CKD-EPI 2021 creatinine (adult)',
    },
    {
      choice: 'Creatinine clearance, Cockcroft–Gault (adult)',
      heading: 'Creatinine clearance Cockcroft-Gault (adult)',
    },
  ];

  for (const item of expectedCalculators) {
    expect(item.choice).not.toMatch(/unreviewed/i);
    await selectCalculator(user, item.choice);
    expect(
      screen.getByText('Review status: CLINICALLY REVIEWED'),
    ).toBeVisible();
    const metaSection = screen.getByRole('region', {
      name: 'Formula information',
    });
    const heading = within(metaSection).getByRole('heading', { level: 2 });
    expect(heading).toHaveTextContent(item.heading);
    expect(heading.textContent).not.toMatch(/candidate/i);
  }

  expect(choiceGroup.textContent).not.toMatch(/unreviewed/i);
});

it('keeps inputs ephemeral across re-mounts', async () => {
  const user = userEvent.setup();
  const rendered = render(
    <MemoryRouter>
      <CalculatorsPage />
    </MemoryRouter>,
  );

  await fillInputs(user, { weight: '70', height: '175', age: '30' });
  expect(screen.getByLabelText('Weight')).toHaveValue('70');

  rendered.unmount();
  renderPage();

  expect(screen.getByLabelText('Weight')).toHaveValue('');
  expect(screen.getByLabelText('Height')).toHaveValue('');
  expect(screen.getByLabelText('Age in years')).toHaveValue('');
  expect(
    within(
      screen.getByRole('region', { name: 'Calculation result' }),
    ).getByText(/No result yet/, { exact: false }),
  ).toBeInTheDocument();
});
it('prefixes invalid-input error summary bullets with field labels and sets aria-invalid on invalid inputs', async () => {
  const user = userEvent.setup();
  renderPage();

  const weightInput = screen.getByLabelText('Weight');
  const heightInput = screen.getByLabelText('Height');
  const ageInput = screen.getByLabelText('Age in years');

  expect(weightInput).not.toHaveAttribute('aria-invalid');
  expect(heightInput).not.toHaveAttribute('aria-invalid');
  expect(ageInput).not.toHaveAttribute('aria-invalid');

  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  const alertRegion = screen.getByRole('alert');
  expect(
    within(alertRegion).getByText('Weight: A required value was not supplied.'),
  ).toBeVisible();
  expect(
    within(alertRegion).getByText('Height: A required value was not supplied.'),
  ).toBeVisible();
  expect(
    within(alertRegion).getByText(
      'Age in years: A required value was not supplied.',
    ),
  ).toBeVisible();

  expect(weightInput).toHaveAttribute('aria-invalid', 'true');
  expect(weightInput).toHaveFocus();
  expect(heightInput).toHaveAttribute('aria-invalid', 'true');
  expect(ageInput).toHaveAttribute('aria-invalid', 'true');
  expect(weightInput).toHaveAttribute(
    'aria-describedby',
    'calculator-weight-help calculator-weight-error',
  );
  expect(ageInput).toHaveAttribute(
    'aria-describedby',
    'calculator-age-help calculator-age-error',
  );

  // Editing any field clears the result and removes aria-invalid.
  await user.type(weightInput, '70');
  expect(weightInput).not.toHaveAttribute('aria-invalid');
  expect(heightInput).not.toHaveAttribute('aria-invalid');
  expect(ageInput).not.toHaveAttribute('aria-invalid');
  expect(alertRegion).toBeEmptyDOMElement();
});

it('identifies invalid category groups and describes their radio inputs and clears it on selection', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'eGFR, CKD-EPI 2021 creatinine (adult)');

  const sexFieldset = screen.getByRole('radiogroup', {
    name: 'Sex coefficient used by the equation (female/male)',
  });
  expect(sexFieldset).not.toHaveAttribute('aria-invalid');

  await fillRenalInputs(user, { creatinine: '1', age: '60' });
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  const femaleRadio = screen.getByRole('radio', { name: 'Female' });
  const maleRadio = screen.getByRole('radio', { name: 'Male' });

  expect(sexFieldset).toHaveAttribute('aria-invalid', 'true');
  expect(femaleRadio).toHaveFocus();
  expect(femaleRadio).not.toHaveAttribute('aria-describedby');
  expect(maleRadio).not.toHaveAttribute('aria-describedby');
  expect(sexFieldset).toHaveAttribute(
    'aria-describedby',
    'calculator-sex-help calculator-sex-error',
  );

  const alertRegion = screen.getByRole('alert');
  expect(
    within(alertRegion).getByText(
      'Sex coefficient used by the equation (female/male): A required value was not supplied.',
    ),
  ).toBeVisible();

  await user.click(femaleRadio);
  expect(sexFieldset).not.toHaveAttribute('aria-invalid');
  expect(femaleRadio).not.toHaveAttribute('aria-invalid');
  expect(maleRadio).not.toHaveAttribute('aria-invalid');
});

it('renders Cockcroft-Gault category fields as radiogroups and marks them aria-invalid when omitted', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'Creatinine clearance, Cockcroft–Gault (adult)');

  const weightConventionGroup = screen.getByRole('radiogroup', {
    name: 'Which body weight was entered',
  });
  const sexGroup = screen.getByRole('radiogroup', {
    name: 'Sex used by the equation (female × 0.85 adjustment)',
  });

  expect(weightConventionGroup).not.toHaveAttribute('aria-invalid');
  expect(sexGroup).not.toHaveAttribute('aria-invalid');

  await user.type(
    screen.getByLabelText('Body weight entered (kg or lb)'),
    '70',
  );
  await fillRenalInputs(user, { creatinine: '1', age: '60' });
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  expect(weightConventionGroup).toHaveAttribute('aria-invalid', 'true');
  expect(sexGroup).toHaveAttribute('aria-invalid', 'true');
  expect(
    within(weightConventionGroup).getByRole('radio', {
      name: 'Actual body weight',
    }),
  ).toHaveFocus();

  await user.click(
    within(weightConventionGroup).getByRole('radio', {
      name: 'Actual body weight',
    }),
  );
  expect(weightConventionGroup).not.toHaveAttribute('aria-invalid');
  expect(sexGroup).not.toHaveAttribute('aria-invalid');
});

it('marks unit select aria-invalid with aria-describedby and labels unit-error summary bullets', async () => {
  const user = userEvent.setup();
  renderPage();

  await user.selectOptions(screen.getByLabelText('Height unit'), 'm');
  await fillInputs(user, { weight: '70', height: '1.75', age: '30' });
  const weightUnitSelect = screen.getByLabelText('Weight unit');
  // Simulate an invalid/empty unit selection to exercise the unit-error branch.
  fireEvent.change(weightUnitSelect, { target: { value: '' } });
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  const alertRegion = screen.getByRole('alert');
  expect(
    within(alertRegion).getByText('These units cannot be used:'),
  ).toBeVisible();
  expect(
    within(alertRegion).getByText('Weight: A unit is required for this input.'),
  ).toBeVisible();

  expect(weightUnitSelect).toHaveAttribute('aria-invalid', 'true');
  expect(weightUnitSelect).toHaveFocus();
  expect(weightUnitSelect).toHaveAttribute(
    'aria-describedby',
    'calculator-weight-error',
  );

  await user.selectOptions(weightUnitSelect, 'kg');
  expect(weightUnitSelect).not.toHaveAttribute('aria-invalid');
  expect(weightUnitSelect).not.toHaveAttribute('aria-describedby');
});

it('uses persistent non-nested status and alert live regions with no role=alert on inline field errors', async () => {
  const user = userEvent.setup();
  renderPage();

  const resultRegion = screen.getByRole('region', {
    name: 'Calculation result',
  });
  expect(resultRegion).not.toHaveAttribute('aria-live');
  expect(resultRegion).not.toHaveAttribute('aria-atomic');

  // Both live regions are mounted persistently before any calculation.
  const statusRegion = within(resultRegion).getByRole('status');
  const alertRegion = within(resultRegion).getByRole('alert');
  expect(statusRegion).toHaveAttribute('aria-atomic', 'true');
  expect(alertRegion).toHaveAttribute('aria-atomic', 'true');
  expect(alertRegion).toBeEmptyDOMElement();
  expect(alertRegion.closest('[aria-live]')).toBeNull();
  expect(statusRegion.contains(alertRegion)).toBe(false);

  // Trigger multiple field errors and verify only one alert region exists.
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  const allAlerts = screen.getAllByRole('alert');
  expect(allAlerts).toHaveLength(1);
  expect(allAlerts[0]).toBe(alertRegion);
  expect(alertRegion.closest('[aria-live]')).toBeNull();

  // Inline field error paragraphs do not carry role="alert".
  const inlineErrors = document.querySelectorAll('.calculator-field-error');
  expect(inlineErrors.length).toBeGreaterThan(0);
  for (const errorEl of inlineErrors) {
    expect(errorEl).not.toHaveAttribute('role', 'alert');
  }
});

it('clears entered values, selections, units and results without changing the active calculator', async () => {
  const user = userEvent.setup();
  renderPage();

  await selectCalculator(user, 'Creatinine clearance, Cockcroft–Gault (adult)');
  await user.selectOptions(screen.getByLabelText('Weight unit'), 'lb');
  await user.selectOptions(screen.getByLabelText('Creatinine unit'), 'µmol/L');
  await user.type(
    screen.getByLabelText('Body weight entered (kg or lb)'),
    '154',
  );
  await fillRenalInputs(user, { creatinine: '88.4', age: '60' });
  await user.click(screen.getByRole('radio', { name: 'Actual body weight' }));
  await user.click(screen.getByRole('radio', { name: 'Female' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  expect(
    screen.getByText(/Result:.*mL\/min — weight entered: Actual body weight/),
  ).toBeVisible();

  await user.click(screen.getByRole('button', { name: 'Clear inputs' }));

  expect(
    screen.getByRole('radio', {
      name: 'Creatinine clearance, Cockcroft–Gault (adult)',
    }),
  ).toBeChecked();
  expect(screen.getByLabelText('Body weight entered (kg or lb)')).toHaveValue(
    '',
  );
  expect(screen.getByLabelText('Weight unit')).toHaveValue('kg');
  expect(screen.getByLabelText('Serum creatinine')).toHaveValue('');
  expect(screen.getByLabelText('Creatinine unit')).toHaveValue('mg/dL');
  expect(screen.getByLabelText('Age in years')).toHaveValue('');
  expect(
    screen.getByRole('radio', { name: 'Actual body weight' }),
  ).not.toBeChecked();
  expect(screen.getByRole('radio', { name: 'Female' })).not.toBeChecked();
  expect(
    within(
      screen.getByRole('region', { name: 'Calculation result' }),
    ).getByText(/No result yet/, { exact: false }),
  ).toBeVisible();
});

it('shows explicit ambiguous-comma guidance for Weight and Serum creatinine instead of a generic finite-number error', async () => {
  const user = userEvent.setup();
  renderPage();

  await calculate(user, { weight: '70,125', height: '175', age: '45' });

  const weightInput = screen.getByLabelText('Weight');
  expect(weightInput).toHaveAttribute('aria-invalid', 'true');
  expect(weightInput).toHaveFocus();
  expect(screen.queryByText(/^Result:/)).not.toBeInTheDocument();
  expect(
    screen.queryByText(/Input value must be a finite number/i),
  ).not.toBeInTheDocument();

  const expectedMessage =
    'Ambiguous comma format. Use a dot before three fractional digits and omit thousands separators.';
  expect(document.getElementById('calculator-weight-error')).toHaveTextContent(
    expectedMessage,
  );
  expect(
    within(screen.getByRole('alert')).getByText(`Weight: ${expectedMessage}`),
  ).toBeVisible();

  await selectCalculator(user, 'eGFR, CKD-EPI 2021 creatinine (adult)');
  await fillRenalInputs(user, { creatinine: '1,125', age: '60' });
  await user.click(screen.getByRole('radio', { name: 'Female' }));
  await user.click(screen.getByRole('button', { name: 'Calculate' }));

  const creatinineInput = screen.getByLabelText('Serum creatinine');
  expect(creatinineInput).toHaveAttribute('aria-invalid', 'true');
  expect(creatinineInput).toHaveFocus();
  expect(screen.queryByText(/^Result:/)).not.toBeInTheDocument();
  expect(
    screen.queryByText(/Input value must be a finite number/i),
  ).not.toBeInTheDocument();
  expect(
    document.getElementById('calculator-creatinine-error'),
  ).toHaveTextContent(expectedMessage);
  expect(
    within(screen.getByRole('alert')).getByText(
      `Serum creatinine: ${expectedMessage}`,
    ),
  ).toBeVisible();
});

it('shows explicit mixed-separator guidance and blocks calculation for 1.000,5', async () => {
  const user = userEvent.setup();
  renderPage();

  await calculate(user, { weight: '1.000,5', height: '175', age: '45' });

  const weightInput = screen.getByLabelText('Weight');
  expect(weightInput).toHaveAttribute('aria-invalid', 'true');
  expect(weightInput).toHaveFocus();
  expect(screen.queryByText(/^Result:/)).not.toBeInTheDocument();
  expect(
    screen.queryByText(/Input value must be a finite number/i),
  ).not.toBeInTheDocument();

  const expectedMessage =
    'Mixed dot and comma separators are not allowed. Use a single dot or comma for decimals and omit thousands separators.';
  expect(document.getElementById('calculator-weight-error')).toHaveTextContent(
    expectedMessage,
  );
  expect(
    within(screen.getByRole('alert')).getByText(`Weight: ${expectedMessage}`),
  ).toBeVisible();
});

it('merges format parse errors with domain out-of-range errors showing accepted unit bounds', async () => {
  const user = userEvent.setup();
  renderPage();

  await user.selectOptions(screen.getByLabelText('Height unit'), 'm');
  await calculate(user, { weight: '70,125', height: '175', age: '45' });

  const weightInput = screen.getByLabelText('Weight');
  const heightInput = screen.getByLabelText('Height');
  expect(weightInput).toHaveAttribute('aria-invalid', 'true');
  expect(heightInput).toHaveAttribute('aria-invalid', 'true');
  expect(weightInput).toHaveFocus();

  const ambiguousMessage =
    'Ambiguous comma format. Use a dot before three fractional digits and omit thousands separators.';
  const heightRangeMessage =
    'Input value is outside the plausible range for m (0.5 to 2.72 m). If you entered centimetres, switch Height unit to cm.';

  expect(document.getElementById('calculator-weight-error')).toHaveTextContent(
    ambiguousMessage,
  );
  expect(document.getElementById('calculator-height-error')).toHaveTextContent(
    heightRangeMessage,
  );

  const alertRegion = screen.getByRole('alert');
  expect(
    within(alertRegion).getByText(`Weight: ${ambiguousMessage}`),
  ).toBeVisible();
  expect(
    within(alertRegion).getByText(`Height: ${heightRangeMessage}`),
  ).toBeVisible();

  await calculate(user, { weight: '999', height: '1.75', age: '45' });
  expect(document.getElementById('calculator-weight-error')).toHaveTextContent(
    'Input value is outside the plausible range for kg (1 to 500 kg).',
  );
});

it('moves focus to the confirmation heading and then the result heading after confirming values', async () => {
  const user = userEvent.setup();
  renderPage();

  await calculate(user, { weight: '260', height: '175', age: '45' });

  const confirmationHeading = screen.getByRole('heading', {
    level: 2,
    name: 'These values need explicit confirmation before calculation:',
  });
  expect(confirmationHeading).toHaveAttribute('tabindex', '-1');
  expect(confirmationHeading).toHaveFocus();

  await user.tab();
  const confirmButton = screen.getByRole('button', {
    name: 'I confirm these values',
  });
  expect(confirmButton).toHaveFocus();

  await user.keyboard('{Enter}');
  const resultHeading = screen.getByRole('heading', {
    level: 2,
    name: /Result:.*kg\/m²/,
  });
  expect(resultHeading).toBeVisible();
  expect(resultHeading).toHaveAttribute('tabindex', '-1');
  expect(resultHeading).toHaveFocus();
});

it('keeps focus on the Calculate button for normal calculations without soft-check confirmation', async () => {
  const user = userEvent.setup();
  renderPage();

  await calculate(user, { weight: '70', height: '175', age: '30' });

  const resultHeading = screen.getByRole('heading', {
    level: 2,
    name: 'Result: 22.9 kg/m²',
  });
  expect(resultHeading).toBeVisible();
  expect(resultHeading).not.toHaveFocus();
});
