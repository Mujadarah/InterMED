import {
  type FormulaDefinition,
  getFormulaVersionId,
  hasFormulaApproval,
} from '@intermed/domain';

export function reviewForVersion(definition: FormulaDefinition) {
  return definition.formulaVersion ===
    getFormulaVersionId(definition.componentVersions) &&
    hasFormulaApproval(definition.formulaId, definition.componentVersions)
    ? definition.reviewStatus
    : 'unreviewed';
}
