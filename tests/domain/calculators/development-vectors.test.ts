import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { z } from 'zod';
import {
  BMI_FORMULA,
  MOSTELLER_BSA_FORMULA,
  CKD_EPI_2021_CREATININE_FORMULA,
  COCKCROFT_GAULT_FORMULA,
  FormulaRegistry,
  calculateFormula,
} from '@intermed/domain';
import { request } from './describe-formula-contract';

const definitions = [
  BMI_FORMULA,
  MOSTELLER_BSA_FORMULA,
  CKD_EPI_2021_CREATININE_FORMULA,
  COCKCROFT_GAULT_FORMULA,
];
const registry = new FormulaRegistry();
for (const definition of definitions) registry.register(definition);

const label = z.string().min(1);
const input = z.union([
  z.strictObject({ value: z.number(), unit: label }),
  z.strictObject({ category: label }),
]);
const common = {
  formulaId: label,
  formulaVersion: label,
  inputs: z.record(label, input),
  confirmedChecks: z.array(label).optional(),
};
const vector = z.discriminatedUnion('status', [
  z.strictObject({
    ...common,
    status: z.literal('ok'),
    displayValue: z.number(),
    unroundedValue: z.number(),
    classification: label.optional(),
    classificationCross: z.boolean(),
    unit: label,
    precision: z.int().nonnegative(),
  }),
  z.strictObject({
    ...common,
    status: z.literal('confirmation-required'),
    checks: z.array(label).min(1),
    classificationCross: z.literal(false),
  }),
  z.strictObject({
    ...common,
    status: z.enum([
      'invalid-input',
      'unit-error',
      'out-of-population',
      'unavailable',
    ]),
    classificationCross: z.literal(false),
  }),
]);

const fixture = new URL(
  '../../../apps/ios/Tests/InterMEDCoreTests/Fixtures/calculator-development-vectors.fixture',
  import.meta.url,
);
const fixtureBytes = readFileSync(fixture);
const vectors = z
  .array(vector)
  .length(21)
  .parse(JSON.parse(fixtureBytes.toString('utf8')));

it('pins the exact Swift development fixture bytes by SHA-256', () => {
  // Development only. Update this digest only after explicit fixture review and approval.
  expect(createHash('sha256').update(fixtureBytes).digest('hex')).toBe(
    'b714eff82bdd663129bc549cd701cda48b9dd201b837b5112deee91e0fe66549',
  );
});

it('covers the four registered versions and each expected outcome', () => {
  expect(new Set(vectors.map((v) => v.formulaId))).toEqual(
    new Set(definitions.map((d) => d.formulaId)),
  );
  for (const d of definitions) {
    const rows = vectors.filter((v) => v.formulaId === d.formulaId);
    expect(new Set(rows.map((v) => v.formulaVersion))).toEqual(
      new Set([d.formulaVersion]),
    );
    expect(rows.some((v) => v.status === 'ok')).toBe(true);
  }
  expect(new Set(vectors.map((v) => v.status))).toEqual(
    new Set([
      'ok',
      'invalid-input',
      'unit-error',
      'out-of-population',
      'confirmation-required',
    ]),
  );
  expect(vectors.some((v) => v.classificationCross)).toBe(true);
});

it('reports an unregistered version as unavailable even with valid inputs', () => {
  const { formulaId, inputs } = vectors.find((v) => v.status === 'ok')!;
  expect(
    calculateFormula(registry, request(formulaId, 'older-build', inputs))
      .status,
  ).toBe('unavailable');
});

it.each(vectors)(
  'Swift development vector %#: $formulaId / $status',
  (expected) => {
    const { formulaId, formulaVersion, inputs, confirmedChecks } = expected;
    const result = calculateFormula(
      registry,
      request(formulaId, formulaVersion, inputs, confirmedChecks),
    );
    expect(result.status).toBe(expected.status);
    expect(result.formulaId).toBe(formulaId);
    expect(result.formulaVersion).toBe(formulaVersion);
    switch (result.status) {
      case 'unit-error':
        expect(result.unitErrors).toEqual([
          expect.objectContaining({
            inputId: 'height',
            code: 'unit-not-allowed',
          }),
        ]);
        break;
      case 'invalid-input':
        expect(result.errors.length).toBeGreaterThan(0);
        break;
      case 'out-of-population':
        expect(result.limitsHit.length).toBeGreaterThan(0);
        break;
      case 'unavailable':
        expect(result.componentVersions).toBeNull();
        break;
      case 'confirmation-required':
        if (expected.status === 'confirmation-required')
          expect(result.checks.map((check) => check.id)).toEqual(
            expected.checks,
          );
        break;
      case 'ok':
        if (expected.status !== 'ok') throw Error('Unexpected value');
        expect(result.displayValue).toBe(expected.displayValue);
        expect(
          Math.abs(result.unroundedValue - expected.unroundedValue),
        ).toBeLessThanOrEqual(1e-10);
        expect(result.classification?.code).toBe(expected.classification);
        // The TS engine emits a note only when display rounding crosses a category.
        expect(result.classificationNote !== undefined).toBe(
          expected.classificationCross,
        );
        expect(result.unit).toBe(expected.unit);
        expect(result.precision).toBe(expected.precision);
        expect(result.rounding).toEqual({
          mode: 'half-up-decimal',
          precision: expected.precision,
        });
    }
  },
);
