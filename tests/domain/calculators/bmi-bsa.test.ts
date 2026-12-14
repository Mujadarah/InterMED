import { describe, expect, it } from 'vitest';
import * as Domain from '@intermed/domain';
import {
  describeFormulaContract,
  request,
  type FormulaContractCases,
  type TestFormulaComponent,
  type TestFormulaComponentVersions,
  type TestCalculationResult,
  type TestFormulaDefinition,
} from './describe-formula-contract';

interface FormulaApprovalRecord {
  readonly formulaId: string;
  readonly component: TestFormulaComponent;
  readonly componentVersion: string;
  readonly approvedBy: string;
  readonly approvedOn: string;
  readonly scope: string;
}

interface PendingApproval {
  readonly formulaId: string;
  readonly formulaVersion: string;
  readonly component: TestFormulaComponent;
  readonly componentVersion: string;
}

interface M11Api {
  readonly BMI_FORMULA?: TestFormulaDefinition;
  readonly MOSTELLER_BSA_FORMULA?: TestFormulaDefinition;
  readonly FORMULA_APPROVALS?: readonly FormulaApprovalRecord[];
  readonly getFormulaVersionId?: (
    componentVersions: TestFormulaComponentVersions,
  ) => string;
  readonly pendingApprovals?: (registry: object) => readonly PendingApproval[];
}

const m11 = Domain as unknown as M11Api;
const bmiFormula = m11.BMI_FORMULA;
const bsaFormula = m11.MOSTELLER_BSA_FORMULA;
const BMI_FORMULA_VERSION =
  'formula=1.0.0|population=2.1.0|classification=2.0.0|presentation=2.0.1|confirmation=1.0.1';
const BSA_FORMULA_VERSION =
  'formula=1.0.0|population=2.1.0|presentation=2.0.1|confirmation=1.0.1';

type SubmittedInput = { readonly value: number; readonly unit: string };
type SubmittedInputs = Readonly<Record<string, SubmittedInput | undefined>>;

function calculate(
  definition: TestFormulaDefinition,
  inputs: SubmittedInputs,
  confirmedChecks?: readonly string[],
): TestCalculationResult {
  const registry = new Domain.FormulaRegistry();
  registry.register(definition);
  return Domain.calculateFormula(
    registry,
    request(
      definition.formulaId,
      definition.formulaVersion,
      inputs,
      confirmedChecks,
    ),
  );
}

function calculateOk(
  definition: TestFormulaDefinition,
  inputs: SubmittedInputs,
  confirmedChecks?: readonly string[],
): TestCalculationResult {
  const result = calculate(definition, inputs, confirmedChecks);
  expect(result.status).toBe('ok');
  return result;
}

function baseInputs(age = 30): Record<string, SubmittedInput> {
  return {
    weight: { value: 70, unit: 'kg' },
    height: { value: 175, unit: 'cm' },
    age: { value: age, unit: 'years' },
  };
}

function formulaContractCases(
  definition: TestFormulaDefinition,
  expectedDisplayValue: number,
): FormulaContractCases {
  const base = baseInputs();
  return {
    positive: {
      request: request(definition.formulaId, definition.formulaVersion, base),
      expectedStatus: 'ok',
      expectedValue: expectedDisplayValue,
    },
    negative: {
      request: request(definition.formulaId, definition.formulaVersion, {
        ...base,
        weight: { value: -1, unit: 'kg' },
      }),
      expectedStatus: 'invalid-input',
      inputId: 'weight',
    },
    nonFinite: [
      {
        label: 'NaN',
        request: request(definition.formulaId, definition.formulaVersion, {
          ...base,
          weight: { value: Number.NaN, unit: 'kg' },
        }),
        inputId: 'weight',
      },
      {
        label: 'positive infinity',
        request: request(definition.formulaId, definition.formulaVersion, {
          ...base,
          weight: { value: Number.POSITIVE_INFINITY, unit: 'kg' },
        }),
        inputId: 'weight',
      },
      {
        label: 'negative infinity',
        request: request(definition.formulaId, definition.formulaVersion, {
          ...base,
          weight: { value: Number.NEGATIVE_INFINITY, unit: 'kg' },
        }),
        inputId: 'weight',
      },
    ],
    exactMinimum: {
      request: request(
        definition.formulaId,
        definition.formulaVersion,
        {
          ...base,
          weight: { value: 1, unit: 'kg' },
        },
        (definition.softChecks ?? []).map((check) => check.id),
      ),
      expectedStatus: 'ok',
    },
    exactMaximum: {
      request: request(
        definition.formulaId,
        definition.formulaVersion,
        {
          ...base,
          weight: { value: 500, unit: 'kg' },
        },
        (definition.softChecks ?? []).map((check) => check.id),
      ),
      expectedStatus: 'ok',
    },
    outOfRange: {
      request: request(definition.formulaId, definition.formulaVersion, {
        ...base,
        weight: { value: 500.0001, unit: 'kg' },
      }),
      expectedStatus: 'invalid-input',
      inputId: 'weight',
    },
    missingRequired: {
      request: request(definition.formulaId, definition.formulaVersion, {
        weight: base.weight,
        age: base.age,
      }),
      expectedStatus: 'invalid-input',
      inputId: 'height',
    },
    unitConversion: {
      request: request(definition.formulaId, definition.formulaVersion, {
        ...base,
        weight: { value: 70 / 0.45359237, unit: 'lb' },
      }),
      expectedStatus: 'ok',
      inputId: 'weight',
      expectedNormalizedValue: 70,
    },
    invalidUnit: {
      request: request(definition.formulaId, definition.formulaVersion, {
        ...base,
        weight: { value: 70, unit: 'stone' },
      }),
      expectedStatus: 'unit-error',
      inputId: 'weight',
    },
  };
}

describe('Milestone 11 BMI and BSA candidates', () => {
  it('exports the pinned, clinically-reviewed formula versions', () => {
    expect(bmiFormula).toBeDefined();
    expect(bsaFormula).toBeDefined();
    if (!bmiFormula || !bsaFormula) return;

    expect(bmiFormula).toMatchObject({
      formulaId: 'bmi',
      componentVersions: {
        formula: '1.0.0',
        population: '2.1.0',
        classification: '2.0.0',
        presentation: '2.0.1',
        confirmation: '1.0.1',
      },
      reviewStatus: {
        status: 'clinically-reviewed',
        reviewer: 'Project owner (surgeon, clinical reviewer)',
        reviewedAt: '2026-10-14',
      },
      output: {
        unit: 'kg/m²',
        rounding: { mode: 'half-up-decimal', precision: 1 },
      },
    });
    expect(bmiFormula.formulaVersion).toBe(BMI_FORMULA_VERSION);
    expect(bsaFormula).toMatchObject({
      formulaId: 'bsa-mosteller',
      componentVersions: {
        formula: '1.0.0',
        population: '2.1.0',
        presentation: '2.0.1',
        confirmation: '1.0.1',
      },
      reviewStatus: {
        status: 'clinically-reviewed',
        reviewer: 'Project owner (surgeon, clinical reviewer)',
        reviewedAt: '2026-10-14',
      },
      output: {
        unit: 'm²',
        rounding: { mode: 'half-up-decimal', precision: 2 },
      },
    });
    expect(bsaFormula.formulaVersion).toBe(BSA_FORMULA_VERSION);
  });

  it('exports deeply frozen definitions so a pinned version cannot be mutated before registration', () => {
    for (const formula of [bmiFormula, bsaFormula]) {
      expect(formula).toBeDefined();
      if (!formula) return;
      expect(Object.isFrozen(formula)).toBe(true);
      expect(Object.isFrozen(formula.primaryReference)).toBe(true);
      expect(Object.isFrozen(formula.inputs)).toBe(true);
      for (const input of formula.inputs) {
        expect(Object.isFrozen(input)).toBe(true);
        if (input.kind === 'category') continue;
        expect(Object.isFrozen(input.allowedUnits)).toBe(true);
      }
      expect(Object.isFrozen(formula.output)).toBe(true);
      expect(Object.isFrozen(formula.output.rounding)).toBe(true);
      expect(Object.isFrozen(formula.limitations)).toBe(true);
      expect(Object.isFrozen(formula.populationLimits)).toBe(true);
      expect(() => {
        (formula.limitations as string[]).push('tampered');
      }).toThrow(TypeError);
    }
  });
  it('exports an immutable approval register with the nineteen owner-approved component versions', () => {
    const approvals = m11.FORMULA_APPROVALS;
    expect(approvals).toBeDefined();
    if (!approvals) return;
    expect(approvals).toHaveLength(19);
    expect(Object.isFrozen(approvals)).toBe(true);
    const pr26Scope =
      'Adult (18+) candidate as presented for PR #26 sign-off; synthetic-data development build only';
    const wordingPresentationScope =
      'Adult (18+) wording-only revision of presentation 2.0.0; synthetic-data development build only; not a public clinical release';
    const wordingConfirmationScope =
      'Adult (18+) wording-only revision of confirmation 1.0.0; synthetic-data development build only; not a public clinical release';
    const ckdEpiScope =
      'Adult (18+) CKD-EPI 2021 race-free creatinine estimate; technical input limits only; development and review scope only; no CKD diagnosis, staging or dosing';
    const cgPopulationScope =
      'Adult (18+) scope with technical age guards; development and review scope only; not a default dosing method';
    const renalScope =
      'Adult (18+) development and review scope with the current equation, units, rounding, limitations and weight-convention handling; not a public clinical release; no medication dosing recommendations; no deployment with unvalidated clinical datasets';
    const ckdEpiPresentationScope =
      'Adult (18+) development and review scope with the current equation, units, rounding, limitations; not a public clinical release; no medication dosing recommendations; no deployment with unvalidated clinical datasets';
    const expected: readonly FormulaApprovalRecord[] = [
      {
        formulaId: 'bmi',
        component: 'formula',
        componentVersion: '1.0.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: pr26Scope,
      },
      {
        formulaId: 'bmi',
        component: 'population',
        componentVersion: '2.1.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: pr26Scope,
      },
      {
        formulaId: 'bmi',
        component: 'classification',
        componentVersion: '2.0.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: pr26Scope,
      },
      {
        formulaId: 'bmi',
        component: 'presentation',
        componentVersion: '2.0.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: pr26Scope,
      },
      {
        formulaId: 'bmi',
        component: 'confirmation',
        componentVersion: '1.0.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: pr26Scope,
      },
      {
        formulaId: 'bsa-mosteller',
        component: 'formula',
        componentVersion: '1.0.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: pr26Scope,
      },
      {
        formulaId: 'bsa-mosteller',
        component: 'population',
        componentVersion: '2.1.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: pr26Scope,
      },
      {
        formulaId: 'bsa-mosteller',
        component: 'presentation',
        componentVersion: '2.0.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: pr26Scope,
      },
      {
        formulaId: 'bsa-mosteller',
        component: 'confirmation',
        componentVersion: '1.0.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: pr26Scope,
      },
      {
        formulaId: 'bmi',
        component: 'presentation',
        componentVersion: '2.0.1',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: wordingPresentationScope,
      },
      {
        formulaId: 'bmi',
        component: 'confirmation',
        componentVersion: '1.0.1',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: wordingConfirmationScope,
      },
      {
        formulaId: 'bsa-mosteller',
        component: 'presentation',
        componentVersion: '2.0.1',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: wordingPresentationScope,
      },
      {
        formulaId: 'bsa-mosteller',
        component: 'confirmation',
        componentVersion: '1.0.1',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: wordingConfirmationScope,
      },
      {
        formulaId: 'egfr-ckd-epi-2021-cr',
        component: 'formula',
        componentVersion: '1.0.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: ckdEpiScope,
      },
      {
        formulaId: 'egfr-ckd-epi-2021-cr',
        component: 'population',
        componentVersion: '1.0.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: ckdEpiScope,
      },
      {
        formulaId: 'crcl-cockcroft-gault',
        component: 'population',
        componentVersion: '1.0.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: cgPopulationScope,
      },
      {
        formulaId: 'egfr-ckd-epi-2021-cr',
        component: 'presentation',
        componentVersion: '1.1.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: ckdEpiPresentationScope,
      },
      {
        formulaId: 'crcl-cockcroft-gault',
        component: 'formula',
        componentVersion: '1.1.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: renalScope,
      },
      {
        formulaId: 'crcl-cockcroft-gault',
        component: 'presentation',
        componentVersion: '1.1.0',
        approvedBy: 'Project owner (surgeon, clinical reviewer)',
        approvedOn: '2026-10-14',
        scope: renalScope,
      },
    ];
    expect([...approvals]).toEqual([...expected]);
    for (const record of approvals) {
      expect(Object.isFrozen(record)).toBe(true);
      expect(record.approvedBy.trim().length).toBeGreaterThan(0);
      expect(record.scope.trim().length).toBeGreaterThan(0);
      expect(Number.isFinite(Date.parse(record.approvedOn))).toBe(true);
    }
    expect(m11.pendingApprovals).toBeTypeOf('function');
  });

  if (bmiFormula && bsaFormula) {
    it('lists no pending approvals for the fully approved BMI and BSA versions', () => {
      if (!m11.pendingApprovals) {
        throw new Error('pendingApprovals export is missing.');
      }
      const registry = new Domain.FormulaRegistry();
      registry.register(bmiFormula);
      registry.register(bsaFormula);

      expect(m11.pendingApprovals(registry)).toEqual([]);
    });

    it('lists no pending approvals across BMI, BSA, CKD-EPI and Cockcroft-Gault', () => {
      if (!m11.pendingApprovals) {
        throw new Error('pendingApprovals export is missing.');
      }
      const extended = m11 as unknown as {
        readonly CKD_EPI_2021_CREATININE_FORMULA: Domain.FormulaDefinition;
        readonly COCKCROFT_GAULT_FORMULA: Domain.FormulaDefinition;
      };
      const registry = new Domain.FormulaRegistry();
      registry.register(bmiFormula);
      registry.register(bsaFormula);
      registry.register(extended.CKD_EPI_2021_CREATININE_FORMULA);
      registry.register(extended.COCKCROFT_GAULT_FORMULA);

      expect(m11.pendingApprovals(registry)).toEqual([]);
    });

    it('registers the clinically-reviewed BMI and BSA definitions with their approvals', () => {
      const registry = new Domain.FormulaRegistry();
      expect(() => registry.register(bmiFormula)).not.toThrow();
      expect(() => registry.register(bsaFormula)).not.toThrow();
      if (!m11.pendingApprovals) {
        throw new Error('pendingApprovals export is missing.');
      }
      expect(m11.pendingApprovals(registry)).toEqual([]);
    });

    it('documents the unreviewed engineering ranges and formula limitations', () => {
      const bmiLimitations = bmiFormula.limitations.join(' ').toLowerCase();
      const bsaLimitations = bsaFormula.limitations.join(' ').toLowerCase();
      const bmiCitation = bmiFormula.primaryReference.citation.toLowerCase();
      expect(bmiLimitations).toContain(
        'technical bounds, not clinically validated plausibility thresholds',
      );
      expect(bmiLimitations).toContain(
        'weight 1-500 kg, height 50-272 cm, age 0-130 years',
      );
      expect(bsaLimitations).toContain(
        'weight 1-500 kg, height 50-272 cm, age 0-130 years',
      );
      expect(bmiFormula.populationLimits.text).not.toContain('18 through 130');
      expect(bsaFormula.populationLimits.text).not.toContain('18 through 130');
      expect(bmiFormula.populationLimits.text).toContain(
        'ages 18 years and older',
      );
      expect(bsaFormula.populationLimits.text).toContain(
        'ages 18 years and older',
      );
      expect(bmiLimitations).toContain(
        'who technical report series 894 (2000)',
      );
      expect(bmiLimitations).toContain(
        'who international adult classification',
      );
      expect(bmiLimitations).toContain('adults only');
      expect(bmiLimitations).toContain(
        'cardiometabolic risk may occur at lower bmi values in certain populations',
      );
      expect(bmiLimitations).toContain('population-specific assessment');
      expect(bmiLimitations).toContain(
        'may be added separately in a future version',
      );
      expect(bmiLimitations).toContain('adolescents up to 19 years');
      expect(bmiLimitations).toContain(
        'does not implement pediatric bmi classification',
      );
      expect(bmiCitation).toContain('quetelet a (1835)');
      expect(bsaLimitations).toContain(
        'technical bounds, not clinically validated plausibility thresholds',
      );
      expect(bmiLimitations).toContain('muscle mass');
      expect(bmiLimitations).toContain('pregnancy');
      expect(bmiLimitations).toContain('amputation');
      expect(bmiLimitations).toContain('edema');
      expect(bmiLimitations).toContain('not a diagnosis');
      expect(bsaLimitations).toContain('estimate');
      expect(bsaLimitations).toContain('no dosing advice');
      expect(bsaLimitations).toContain('du bois');
      expect(bsaLimitations).toContain('source populations');
      expect(bsaLimitations).toContain("outside this release's adult scope");
      expect(bsaLimitations).toContain(
        'displayed rounded value is not to be used as an implicit input for medication-dose calculations',
      );
      expect(bsaLimitations).not.toContain('proposed, pending owner sign-off');
      expect(bmiLimitations).not.toContain('proposed, pending owner sign-off');
      expect(
        bmiFormula.softChecks?.map((check) => check.message).join(' '),
      ).not.toContain('proposed');
      expect(
        bsaFormula.softChecks?.map((check) => check.message).join(' '),
      ).not.toContain('proposed');
      expect(bmiFormula.inputs.map((input) => input.id)).toEqual([
        'weight',
        'height',
        'age',
      ]);
      expect(bsaFormula.inputs.map((input) => input.id)).toEqual([
        'weight',
        'height',
        'age',
      ]);
    });

    it('keeps a version-pinned BMI golden with unrounded and display values', () => {
      const result = calculateOk(bmiFormula, {
        weight: { value: 70, unit: 'kg' },
        height: { value: 175, unit: 'cm' },
        age: { value: 30, unit: 'years' },
      });

      expect(result).toMatchObject({
        formulaId: 'bmi',
        formulaVersion: BMI_FORMULA_VERSION,
        unroundedValue: 22.857142857142858,
        displayValue: 22.9,
        reviewStatus: {
          status: 'clinically-reviewed',
          reviewer: 'Project owner (surgeon, clinical reviewer)',
          reviewedAt: '2026-10-14',
        },
        rounding: { mode: 'half-up-decimal', precision: 1 },
      });
    });

    it('keeps a second BMI golden at the 25 cutoff', () => {
      const result = calculateOk(bmiFormula, {
        weight: { value: 100, unit: 'kg' },
        height: { value: 200, unit: 'cm' },
        age: { value: 30, unit: 'years' },
      });

      expect(result).toMatchObject({
        formulaId: 'bmi',
        formulaVersion: BMI_FORMULA_VERSION,
        unroundedValue: 25,
        displayValue: 25,
        classification: { code: 'who-international-adult-pre-obese' },
      });
    });

    it('keeps a third BMI golden at the 18.5 cutoff', () => {
      const result = calculateOk(bmiFormula, {
        weight: { value: 56.65625, unit: 'kg' },
        height: { value: 175, unit: 'cm' },
        age: { value: 30, unit: 'years' },
      });

      expect(result).toMatchObject({
        formulaId: 'bmi',
        formulaVersion: BMI_FORMULA_VERSION,
        unroundedValue: 18.5,
        displayValue: 18.5,
        classification: { code: 'who-international-adult-normal' },
      });
    });

    it('keeps a version-pinned Mosteller BSA golden with full precision', () => {
      const result = calculateOk(bsaFormula, {
        weight: { value: 70, unit: 'kg' },
        height: { value: 175, unit: 'cm' },
        age: { value: 30, unit: 'years' },
      });

      expect(result).toMatchObject({
        formulaId: 'bsa-mosteller',
        formulaVersion: BSA_FORMULA_VERSION,
        unroundedValue: 1.8446619684315546,
        displayValue: 1.84,
        reviewStatus: {
          status: 'clinically-reviewed',
          reviewer: 'Project owner (surgeon, clinical reviewer)',
          reviewedAt: '2026-10-14',
        },
        rounding: { mode: 'half-up-decimal', precision: 2 },
      });
      expect(result.classification).toBeUndefined();
    });

    it('keeps a second Mosteller BSA golden at exactly two square metres', () => {
      const result = calculateOk(bsaFormula, {
        weight: { value: 80, unit: 'kg' },
        height: { value: 180, unit: 'cm' },
        age: { value: 30, unit: 'years' },
      });

      expect(result).toMatchObject({
        formulaId: 'bsa-mosteller',
        formulaVersion: BSA_FORMULA_VERSION,
        unroundedValue: 2,
        displayValue: 2,
      });
      expect(result.classification).toBeUndefined();
    });

    it('keeps a third Mosteller BSA golden for 160 centimetres and 50 kilograms', () => {
      const result = calculateOk(bsaFormula, {
        weight: { value: 50, unit: 'kg' },
        height: { value: 160, unit: 'cm' },
        age: { value: 30, unit: 'years' },
      });

      expect(result).toMatchObject({
        formulaId: 'bsa-mosteller',
        formulaVersion: BSA_FORMULA_VERSION,
        unroundedValue: 1.4907119849998598,
        displayValue: 1.49,
      });
    });

    it('uses decimal half-up presentation for the BMI 22.85 vector', () => {
      const result = calculateOk(bmiFormula, {
        weight: { value: 91.4, unit: 'kg' },
        height: { value: 200, unit: 'cm' },
        age: { value: 30, unit: 'years' },
      });

      expect(result.unroundedValue).toBe(22.85);
      expect(result.displayValue).toBe(22.9);
      expect(result.rounding).toEqual({
        mode: 'half-up-decimal',
        precision: 1,
      });
      expect(result.classificationNote).toBeUndefined();
    });

    it('uses decimal half-up presentation for the BSA 1.005, 2.675 and 0.125 vectors', () => {
      const vectors = [
        {
          weight: 20.2005,
          height: 180,
          expected: 1.005,
          display: 1.01,
          confirmedChecks: ['weight-unusual', 'implied-bmi-outside-range'],
        },
        {
          weight: 143.1125,
          height: 180,
          expected: 2.675,
          display: 2.68,
          confirmedChecks: [],
        },
        {
          weight: 1.125,
          height: 50,
          expected: 0.125,
          display: 0.13,
          confirmedChecks: [
            'weight-unusual',
            'height-unusual',
            'implied-bmi-outside-range',
          ],
        },
      ] as const;

      for (const vector of vectors) {
        const result = calculateOk(
          bsaFormula,
          {
            weight: { value: vector.weight, unit: 'kg' },
            height: { value: vector.height, unit: 'cm' },
            age: { value: 30, unit: 'years' },
          },
          vector.confirmedChecks,
        );

        expect(result.unroundedValue).toBeCloseTo(vector.expected, 12);
        expect(result.displayValue).toBe(vector.display);
        expect(result.confirmedChecks?.map((check) => check.id)).toEqual(
          vector.confirmedChecks,
        );
        expect(result.rounding).toEqual({
          mode: 'half-up-decimal',
          precision: 2,
        });
      }
    });

    for (const formula of [bmiFormula, bsaFormula]) {
      const expectedUnrounded =
        formula.formulaId === 'bmi' ? 22.857142857142858 : 1.8446619684315546;
      const expectedDisplay = formula.formulaId === 'bmi' ? 22.9 : 1.84;
      const formulaLabel = formula.formulaId === 'bmi' ? 'BMI' : 'BSA';

      for (const weight of [
        { value: 70, unit: 'kg' },
        { value: 70 / 0.45359237, unit: 'lb' },
      ]) {
        for (const height of [
          { value: 175, unit: 'cm' },
          { value: 1.75, unit: 'm' },
          { value: 175 / 2.54, unit: 'in' },
        ]) {
          it(`calculates ${formulaLabel} for ${weight.unit} and ${height.unit}`, () => {
            const result = calculateOk(formula, {
              weight,
              height,
              age: { value: 30, unit: 'years' },
            });

            expect(result.unroundedValue).toBeCloseTo(expectedUnrounded, 12);
            expect(result.displayValue).toBe(expectedDisplay);
            expect(result.formulaVersion).toBe(formula.formulaVersion);
          });
        }
      }
    }

    it('classifies exact BMI cutoffs from the unrounded value', () => {
      const exactCases = [
        { value: 18.5, code: 'who-international-adult-normal' },
        { value: 25, code: 'who-international-adult-pre-obese' },
        { value: 30, code: 'who-international-adult-obese-class-i' },
        { value: 35, code: 'who-international-adult-obese-class-ii' },
        { value: 40, code: 'who-international-adult-obese-class-iii' },
      ];

      for (const testCase of exactCases) {
        const result = calculateOk(bmiFormula, {
          weight: { value: testCase.value * 4, unit: 'kg' },
          height: { value: 200, unit: 'cm' },
          age: { value: 30, unit: 'years' },
        });

        expect(result.unroundedValue).toBe(testCase.value);
        expect(result.classification?.code).toBe(testCase.code);
        expect(result.displayValue).toBe(testCase.value);
        expect(result.classificationNote).toBeUndefined();
        expect(result.classification?.label).toContain(
          'WHO international adult classification',
        );
        expect(result.classification?.label).toContain(
          'WHO Technical Report Series 894 (2000)',
        );
      }
    });

    it('classifies just below each BMI cutoff using the unrounded value', () => {
      const scheme =
        'WHO international adult classification, WHO Technical Report Series 894 (2000)';
      const belowCases = [
        {
          value: 18.4999999,
          code: 'who-international-adult-underweight',
          displayValue: 18.5,
          category: 'Underweight',
          displayCategory: 'Normal range',
        },
        {
          value: 24.9999999,
          code: 'who-international-adult-normal',
          displayValue: 25,
          category: 'Normal range',
          displayCategory: 'Pre-obese (overweight)',
        },
        {
          value: 29.9999999,
          code: 'who-international-adult-pre-obese',
          displayValue: 30,
          category: 'Pre-obese (overweight)',
          displayCategory: 'Obese class I',
        },
        {
          value: 34.9999999,
          code: 'who-international-adult-obese-class-i',
          displayValue: 35,
          category: 'Obese class I',
          displayCategory: 'Obese class II',
        },
        {
          value: 39.9999999,
          code: 'who-international-adult-obese-class-ii',
          displayValue: 40,
          category: 'Obese class II',
          displayCategory: 'Obese class III',
        },
      ];

      for (const testCase of belowCases) {
        const result = calculateOk(bmiFormula, {
          weight: { value: testCase.value * 4, unit: 'kg' },
          height: { value: 200, unit: 'cm' },
          age: { value: 30, unit: 'years' },
        });

        expect(result.unroundedValue).toBe(testCase.value);
        expect(result.displayValue).toBe(testCase.displayValue);
        expect(result.classification?.code).toBe(testCase.code);
        expect(result.classificationNote).toContain(String(testCase.value));
        expect(result.classificationNote).toContain(testCase.category);
        expect(result.classificationNote).toContain(testCase.displayCategory);
        expect(
          result.classificationNote?.split(scheme).length,
          `scheme occurs once for ${testCase.value}`,
        ).toBe(2);
      }
    });

    it('does not classify a rounded BMI display of 25 as pre-obese below 25', () => {
      const result = calculateOk(bmiFormula, {
        weight: { value: 24.96 * 4, unit: 'kg' },
        height: { value: 200, unit: 'cm' },
        age: { value: 30, unit: 'years' },
      });

      expect(result.unroundedValue).toBe(24.96);
      expect(result.displayValue).toBe(25);
      expect(result.classification?.code).toBe(
        'who-international-adult-normal',
      );
      expect(result.classificationNote).toBe(
        'Classified as Normal range from the unrounded value 24.96 kg/m² (WHO international adult classification, WHO Technical Report Series 894 (2000)). The displayed value 25.0 kg/m² would fall in Pre-obese (overweight); the classification uses the unrounded value.',
      );
    });

    it('routes under-18 ages through the adult release-scope guard', () => {
      const adultScopeMessage =
        'This release limits this calculator to adults aged 18 years or older; this is a product scope decision, not a statement that the formula is invalid at younger ages.';
      const cases = [
        {
          age: 17.999,
          expectedStatus: 'out-of-population',
          expectedErrorCode: undefined,
        },
        {
          age: 0,
          expectedStatus: 'out-of-population',
          expectedErrorCode: undefined,
        },
        {
          age: -1,
          expectedStatus: 'invalid-input',
          expectedErrorCode: 'negative-not-allowed',
        },
        {
          age: 131,
          expectedStatus: 'invalid-input',
          expectedErrorCode: 'out-of-range',
        },
        { age: 18, expectedStatus: 'ok', expectedErrorCode: undefined },
        { age: 130, expectedStatus: 'ok', expectedErrorCode: undefined },
      ] as const;

      for (const formula of [bmiFormula, bsaFormula]) {
        const confirmations = (formula.softChecks ?? []).map(
          (check) => check.id,
        );
        for (const { age, expectedStatus, expectedErrorCode } of cases) {
          const result = calculate(
            formula,
            { ...baseInputs(age) },
            confirmations,
          );
          expect(result.status, `${formula.formulaId} age ${age}`).toBe(
            expectedStatus,
          );

          if (expectedStatus === 'out-of-population') {
            expect(result.limitsHit).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  guardId: 'adult-age',
                  inputId: 'age',
                  operator: 'at-least',
                  actualValue: age,
                  value: 18,
                  unit: 'years',
                  message: adultScopeMessage,
                }),
              ]),
            );
          }

          if (expectedStatus === 'invalid-input') {
            expect(result.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  inputId: 'age',
                  code: expectedErrorCode,
                }),
              ]),
            );
          }
        }
      }
    });

    it('requires explicit confirmation for unusual input and BMI ranges', () => {
      const vectors = [
        {
          label: 'weight below 30 kg',
          inputs: {
            weight: { value: 29.99, unit: 'kg' },
            height: { value: 130, unit: 'cm' },
            age: { value: 30, unit: 'years' },
          },
          checkIds: ['weight-unusual'],
        },
        {
          label: 'weight above 250 kg',
          inputs: {
            weight: { value: 250.01, unit: 'kg' },
            height: { value: 200, unit: 'cm' },
            age: { value: 30, unit: 'years' },
          },
          checkIds: ['weight-unusual'],
        },
        {
          label: 'height below 130 cm',
          inputs: {
            weight: { value: 70, unit: 'kg' },
            height: { value: 129.99, unit: 'cm' },
            age: { value: 30, unit: 'years' },
          },
          checkIds: ['height-unusual'],
        },
        {
          label: 'height above 220 cm',
          inputs: {
            weight: { value: 70, unit: 'kg' },
            height: { value: 220.01, unit: 'cm' },
            age: { value: 30, unit: 'years' },
          },
          checkIds: ['height-unusual'],
        },
        {
          label: 'age above 110 years',
          inputs: {
            ...baseInputs(111),
          },
          checkIds: ['age-over-110'],
        },
        {
          label: 'implied BMI below 12',
          inputs: {
            weight: { value: 47.96, unit: 'kg' },
            height: { value: 200, unit: 'cm' },
            age: { value: 30, unit: 'years' },
          },
          checkIds: ['implied-bmi-outside-range'],
        },
        {
          label: 'implied BMI above 70',
          inputs: {
            weight: { value: 280.04, unit: 'kg' },
            height: { value: 200, unit: 'cm' },
            age: { value: 30, unit: 'years' },
          },
          checkIds: ['weight-unusual', 'implied-bmi-outside-range'],
        },
      ] as const;

      for (const formula of [bmiFormula, bsaFormula]) {
        for (const vector of vectors) {
          const result = calculate(formula, vector.inputs);
          expect(result.status, `${formula.formulaId}: ${vector.label}`).toBe(
            'confirmation-required',
          );
          expect(result.checks?.map((check) => check.id)).toEqual(
            vector.checkIds,
          );
          expect(
            result.checks?.every((check) => check.message.length > 0),
          ).toBe(true);
          expect(result).not.toHaveProperty('unroundedValue');
          expect(result).not.toHaveProperty('displayValue');
        }
      }
    });

    it('treats soft-check endpoints as inclusive', () => {
      const endpointVectors = [
        { weight: 30, height: 130, age: 30, checkIds: [] },
        { weight: 250, height: 200, age: 30, checkIds: [] },
        { weight: 70, height: 130, age: 30, checkIds: [] },
        { weight: 70, height: 220, age: 30, checkIds: [] },
        { weight: 70, height: 175, age: 110, checkIds: [] },
        { weight: 48, height: 200, age: 30, checkIds: [] },
        {
          weight: 280,
          height: 200,
          age: 30,
          checkIds: ['weight-unusual'],
        },
      ] as const;

      for (const formula of [bmiFormula, bsaFormula]) {
        for (const vector of endpointVectors) {
          const inputs = {
            weight: { value: vector.weight, unit: 'kg' },
            height: { value: vector.height, unit: 'cm' },
            age: { value: vector.age, unit: 'years' },
          };
          const result = calculate(formula, inputs, vector.checkIds);
          expect(
            result.status,
            `${formula.formulaId} ${vector.weight}/${vector.height}/${vector.age}: ${JSON.stringify(result)}`,
          ).toBe('ok');
          expect(result.confirmedChecks?.map((check) => check.id)).toEqual(
            vector.checkIds,
          );
          if (vector.weight === 280) {
            expect(
              result.confirmedChecks?.map((check) => check.id),
            ).not.toContain('implied-bmi-outside-range');
          }
        }
      }
    });

    it('returns values only after every triggered check is confirmed', () => {
      const inputs = {
        weight: { value: 20, unit: 'kg' },
        height: { value: 175, unit: 'cm' },
        age: { value: 30, unit: 'years' },
      };
      for (const formula of [bmiFormula, bsaFormula]) {
        const required = calculate(formula, inputs);
        expect(required.status).toBe('confirmation-required');
        expect(required.checks?.map((check) => check.id)).toEqual([
          'weight-unusual',
          'implied-bmi-outside-range',
        ]);

        const partial = calculate(formula, inputs, ['weight-unusual']);
        expect(partial.status).toBe('confirmation-required');
        expect(partial.checks?.map((check) => check.id)).toEqual([
          'weight-unusual',
          'implied-bmi-outside-range',
        ]);
        expect(partial).not.toHaveProperty('unroundedValue');

        const confirmed = calculateOk(formula, inputs, [
          'weight-unusual',
          'implied-bmi-outside-range',
        ]);
        expect(confirmed.confirmedChecks?.map((check) => check.id)).toEqual([
          'weight-unusual',
          'implied-bmi-outside-range',
        ]);
      }
    });

    it('accepts the declared weight and height plausibility endpoints', () => {
      const boundaryInputs = [
        { weight: { value: 1, unit: 'kg' } },
        { weight: { value: 500, unit: 'kg' } },
        { weight: { value: 2.2046226218487757, unit: 'lb' } },
        {
          weight: { value: 500 * 2.2046226218487757, unit: 'lb' },
        },
        { height: { value: 50, unit: 'cm' } },
        { height: { value: 272, unit: 'cm' } },
        { height: { value: 0.5, unit: 'm' } },
        { height: { value: 2.72, unit: 'm' } },
        { height: { value: 50 / 2.54, unit: 'in' } },
        { height: { value: 272 / 2.54, unit: 'in' } },
      ] as const;

      for (const formula of [bmiFormula, bsaFormula]) {
        const confirmations = (formula.softChecks ?? []).map(
          (check) => check.id,
        );
        for (const boundary of boundaryInputs) {
          expect(
            calculate(formula, { ...baseInputs(), ...boundary }, confirmations)
              .status,
          ).toBe('ok');
        }
      }
    });

    it('rejects values outside the weight, height, and age plausibility endpoints', () => {
      const outsideCases = [
        { inputId: 'weight', value: 0.999, unit: 'kg' },
        { inputId: 'weight', value: 500.0001, unit: 'kg' },
        { inputId: 'weight', value: 2.2045, unit: 'lb' },
        {
          inputId: 'weight',
          value: 500 * 2.2046226218487757 + 0.0001,
          unit: 'lb',
        },
        { inputId: 'height', value: 49.999, unit: 'cm' },
        { inputId: 'height', value: 272.0001, unit: 'cm' },
        { inputId: 'height', value: 0.4999, unit: 'm' },
        { inputId: 'height', value: 2.7201, unit: 'm' },
        { inputId: 'height', value: 50 / 2.54 - 0.0001, unit: 'in' },
        { inputId: 'height', value: 272 / 2.54 + 0.0001, unit: 'in' },
        { inputId: 'age', value: 130.0001, unit: 'years' },
      ];

      for (const formula of [bmiFormula, bsaFormula]) {
        for (const testCase of outsideCases) {
          const result = calculate(formula, {
            ...baseInputs(),
            [testCase.inputId]: {
              value: testCase.value,
              unit: testCase.unit,
            },
          });
          expect(result.status).toBe('invalid-input');
          expect(result.errors).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                inputId: testCase.inputId,
                code: 'out-of-range',
              }),
            ]),
          );
        }
      }
    });

    it('includes formatted plausible range bounds in out-of-range errors while comparing exact unrounded bounds', () => {
      const heightMetres = calculate(bmiFormula, {
        ...baseInputs(),
        height: { value: 175, unit: 'm' },
      });
      expect(heightMetres.status).toBe('invalid-input');
      expect(heightMetres.errors).toEqual([
        expect.objectContaining({
          inputId: 'height',
          code: 'out-of-range',
          message:
            'Input value is outside the plausible range for m (0.5 to 2.72 m).',
        }),
      ]);

      const weightKg = calculate(bmiFormula, {
        ...baseInputs(),
        weight: { value: 999, unit: 'kg' },
      });
      expect(weightKg.status).toBe('invalid-input');
      expect(weightKg.errors).toEqual([
        expect.objectContaining({
          inputId: 'weight',
          code: 'out-of-range',
          message:
            'Input value is outside the plausible range for kg (1 to 500 kg).',
        }),
      ]);

      // Display-rounded minimum for lb is 2.2, but exact minimum is 2.2046226218487757;
      // 2.2 lb must still be rejected by the unrounded comparison.
      const weightLbBelowExactMin = calculate(bmiFormula, {
        ...baseInputs(),
        weight: { value: 2.2, unit: 'lb' },
      });
      expect(weightLbBelowExactMin.status).toBe('invalid-input');
      expect(weightLbBelowExactMin.errors).toEqual([
        expect.objectContaining({
          inputId: 'weight',
          code: 'out-of-range',
          message:
            'Input value is outside the plausible range for lb. Try 2.21 to 1102.31 lb.',
        }),
      ]);

      for (const suggested of [2.21, 1102.31]) {
        const result = calculate(bmiFormula, {
          ...baseInputs(),
          weight: { value: suggested, unit: 'lb' },
        });
        expect(result.status).not.toBe('invalid-input');
        expect(result.status).not.toBe('unit-error');
      }

      const heightInAboveMax = calculate(bmiFormula, {
        ...baseInputs(),
        height: { value: 150, unit: 'in' },
      });
      expect(heightInAboveMax.status).toBe('invalid-input');
      expect(heightInAboveMax.errors).toEqual([
        expect.objectContaining({
          inputId: 'height',
          code: 'out-of-range',
          message:
            'Input value is outside the plausible range for in. Try 19.69 to 107.08 in.',
        }),
      ]);
      for (const suggested of [19.69, 107.08]) {
        const result = calculate(bmiFormula, {
          ...baseInputs(),
          height: { value: suggested, unit: 'in' },
        });
        expect(result.status).not.toBe('invalid-input');
        expect(result.status).not.toBe('unit-error');
      }
    });

    it('rejects missing, zero, and negative anthropometric inputs', () => {
      for (const formula of [bmiFormula, bsaFormula]) {
        const missing = calculate(formula, {});
        expect(missing.status).toBe('invalid-input');
        expect(missing.errors).toHaveLength(3);

        for (const inputId of ['weight', 'height']) {
          const zero = calculate(formula, {
            ...baseInputs(),
            [inputId]: {
              value: 0,
              unit: inputId === 'weight' ? 'kg' : 'cm',
            },
          });
          expect(zero.status).toBe('invalid-input');
          expect(zero.errors).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ inputId, code: 'out-of-range' }),
            ]),
          );

          const negative = calculate(formula, {
            ...baseInputs(),
            [inputId]: {
              value: -1,
              unit: inputId === 'weight' ? 'kg' : 'cm',
            },
          });
          expect(negative.status).toBe('invalid-input');
          expect(negative.errors).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                inputId,
                code: 'negative-not-allowed',
              }),
            ]),
          );
        }
      }
    });

    it('rejects NaN and positive or negative infinity for each input', () => {
      const nonFiniteValues = [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ];
      for (const formula of [bmiFormula, bsaFormula]) {
        for (const inputId of ['weight', 'height', 'age']) {
          for (const value of nonFiniteValues) {
            const result = calculate(formula, {
              ...baseInputs(),
              [inputId]: {
                value,
                unit:
                  inputId === 'weight'
                    ? 'kg'
                    : inputId === 'height'
                      ? 'cm'
                      : 'years',
              },
            });
            expect(result.status).toBe('invalid-input');
            expect(result.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({ inputId, code: 'invalid-value' }),
              ]),
            );
          }
        }
      }
    });

    it('rejects unsupported weight, height, and age units', () => {
      const wrongUnits = [
        { inputId: 'weight', value: 70, unit: 'stone' },
        { inputId: 'height', value: 175, unit: 'ft' },
        { inputId: 'age', value: 30, unit: 'months' },
      ];
      for (const formula of [bmiFormula, bsaFormula]) {
        for (const testCase of wrongUnits) {
          const result = calculate(formula, {
            ...baseInputs(),
            [testCase.inputId]: {
              value: testCase.value,
              unit: testCase.unit,
            },
          });
          expect(result.status).toBe('unit-error');
          expect(result.unitErrors).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                inputId: testCase.inputId,
                code: 'unit-not-allowed',
              }),
            ]),
          );
        }
      }
    });

    it('normalizes pound and inch values to kilograms and centimetres', () => {
      for (const formula of [bmiFormula, bsaFormula]) {
        const result = calculateOk(formula, {
          weight: { value: 70 / 0.45359237, unit: 'lb' },
          height: { value: 175 / 2.54, unit: 'in' },
          age: { value: 30, unit: 'years' },
        });
        const weightEcho = result.inputEcho.find(
          (item) => item.inputId === 'weight',
        );
        const heightEcho = result.inputEcho.find(
          (item) => item.inputId === 'height',
        );
        expect(weightEcho?.normalizedValue).toBeCloseTo(70, 12);
        expect(heightEcho?.normalizedValue).toBeCloseTo(
          formula.formulaId === 'bmi' ? 1.75 : 175,
          12,
        );
        expect(weightEcho?.conversions[0]).toMatchObject({
          fromUnit: 'lb',
          toUnit: 'kg',
          factor: 0.45359237,
        });
        expect(heightEcho?.conversions[0]).toMatchObject({
          fromUnit: 'in',
          toUnit: formula.formulaId === 'bmi' ? 'm' : 'cm',
        });
      }
    });

    it('keeps pound and inch conversion pairs round-trip consistent', () => {
      const conversions = Domain.STANDARD_UNIT_CONVERSIONS as Readonly<
        Record<
          string,
          readonly {
            readonly fromUnit: string;
            readonly toUnit: string;
            readonly factor: number;
          }[]
        >
      >;
      const factor = (
        quantity: string,
        fromUnit: string,
        toUnit: string,
      ): number => {
        const rule = conversions[quantity]?.find(
          (candidate) =>
            candidate.fromUnit === fromUnit && candidate.toUnit === toUnit,
        );
        if (!rule) throw new Error(`Missing ${fromUnit} to ${toUnit} rule.`);
        return rule.factor;
      };

      expect(
        70 * factor('mass', 'kg', 'lb') * factor('mass', 'lb', 'kg'),
      ).toBeCloseTo(70, 12);
      expect(
        175 * factor('length', 'cm', 'in') * factor('length', 'in', 'cm'),
      ).toBeCloseTo(175, 12);
    });
  }
});

if (bmiFormula) {
  describeFormulaContract(bmiFormula, formulaContractCases(bmiFormula, 22.9));
}
if (bsaFormula) {
  describeFormulaContract(bsaFormula, formulaContractCases(bsaFormula, 1.84));
}
