import {
  BMI_FORMULA,
  CKD_EPI_2021_CREATININE_FORMULA,
  COCKCROFT_GAULT_FORMULA,
  MOSTELLER_BSA_FORMULA,
  FormulaRegistry,
  pendingApprovals,
} from '@intermed/domain';

// Report the bundled calculators and their exact component approvals.
// Registering metadata here does not evaluate a formula or grant approval.
const registry = new FormulaRegistry();
export const diagnosticFormulas = [
  BMI_FORMULA,
  MOSTELLER_BSA_FORMULA,
  CKD_EPI_2021_CREATININE_FORMULA,
  COCKCROFT_GAULT_FORMULA,
] as const;
diagnosticFormulas.forEach((formula) => registry.register(formula));
export const diagnosticPendingApprovals = pendingApprovals(registry);
