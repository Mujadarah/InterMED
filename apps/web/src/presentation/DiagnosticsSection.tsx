import type { DatasetStateSource } from '@intermed/domain';
import {
  diagnosticFormulas,
  diagnosticPendingApprovals,
} from '../application/diagnostic-formulas';
import type { ShellController } from '../application/shell';
import { DiagnosticsSectionCore } from './DiagnosticsSectionCore';

const clinicalPreviewNotice =
  'Versions and browser storage information only. No favorites, recent searches, medication names or entered values. Nothing is uploaded; share this report only if you choose to. Formula review status is reported as recorded and does not grant clinical approval.';

/** Clinical-preview diagnostics section including bundled formula approval metadata. */
export function DiagnosticsSection({
  dataset,
  shell,
  schemaVersion,
  runtimeMode,
  shellRevision,
  generatedAt,
}: {
  readonly dataset: DatasetStateSource;
  readonly shell: ShellController;
  readonly schemaVersion: number | null;
  readonly runtimeMode: string;
  readonly shellRevision?: string;
  readonly generatedAt?: () => string;
}) {
  return (
    <DiagnosticsSectionCore
      dataset={dataset}
      shell={shell}
      schemaVersion={schemaVersion}
      runtimeMode={runtimeMode}
      formulas={diagnosticFormulas}
      pendingApprovals={diagnosticPendingApprovals}
      notice={clinicalPreviewNotice}
      {...(shellRevision !== undefined ? { shellRevision } : {})}
      {...(generatedAt !== undefined ? { generatedAt } : {})}
    />
  );
}
