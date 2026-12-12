import { expect, it } from 'vitest';
import { FORMULA_APPROVALS, getFormulaVersionId } from '@intermed/domain';
import { diagnosticFormulas, reviewForVersion } from './diagnostic-formulas';

it.each(diagnosticFormulas)(
  'checks the exact approval records for $formulaId',
  (definition) => {
    expect(definition.reviewStatus).toMatchObject({
      status: 'clinically-reviewed',
    });
    for (const [component, componentVersion] of Object.entries(
      definition.componentVersions,
    )) {
      expect(FORMULA_APPROVALS).toContainEqual(
        expect.objectContaining({
          formulaId: definition.formulaId,
          component,
          componentVersion,
        }),
      );
      const changed = {
        ...definition.componentVersions,
        [component]: '99.0.0',
      };
      expect(
        reviewForVersion({
          ...definition,
          componentVersions: changed,
          formulaVersion: getFormulaVersionId(changed),
        }),
      ).toBe('unreviewed');
    }
    expect(
      reviewForVersion({ ...definition, formulaVersion: 'mismatch' }),
    ).toBe('unreviewed');
  },
);
