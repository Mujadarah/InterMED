import { mockBootstrapProvider } from '@intermed/data-access';
import type { DatasetStateSource } from '@intermed/domain';
import type { LocalDatasetStore } from '@intermed/local-store';
import type { MedicationDetailService } from '../../application/medication-detail';
import type { MedicationSearchService } from '../../application/medication-search';
import { createServices } from '../../application/services';
import type { ShellController } from '../../application/shell';
import { developmentShell } from '../../application/shell';
import { resolveBootstrapStoreServices } from '../../bootstrap-services';
import { parseConfig, type AppConfig } from '../../config';
import { ReferenceApp } from '../../presentation/ReferenceApp';

/**
 * Composition root for the public non-device `reference` build.
 * Renders only `ReferenceApp` and never imports clinical-preview modules,
 * calculators, or interaction checking code.
 */
export function ReferenceBootstrap({
  env,
  shell = developmentShell,
  dataset,
  localStore,
  medicationSearch,
  medicationDetail,
}: {
  env: Record<string, unknown>;
  shell?: ShellController;
  dataset?: DatasetStateSource;
  localStore?: LocalDatasetStore;
  medicationSearch?: MedicationSearchService;
  medicationDetail?: MedicationDetailService;
}) {
  let config: AppConfig;
  try {
    config = parseConfig(env);
  } catch {
    return (
      <div className="shell">
        <p className="development-notice">
          Medication reference library · Not a medical device
        </p>
        <main>
          <div role="alert">
            <h1>Configuration unavailable</h1>
            <p>
              Use the documented reference configuration and restart the app. No
              cloud services have been enabled.
            </p>
          </div>
        </main>
      </div>
    );
  }
  const {
    datasetSource,
    searchService,
    detailService,
    preferencesService,
    schemaVersion,
  } = resolveBootstrapStoreServices({
    ...(dataset !== undefined ? { dataset } : {}),
    ...(localStore !== undefined ? { localStore } : {}),
    ...(medicationSearch !== undefined ? { medicationSearch } : {}),
    ...(medicationDetail !== undefined ? { medicationDetail } : {}),
  });
  return (
    <ReferenceApp
      services={createServices(
        { mode: config.mode, releaseProfile: 'reference' },
        mockBootstrapProvider,
        datasetSource,
        searchService,
        detailService,
        preferencesService,
        schemaVersion,
      )}
      shell={shell}
    />
  );
}
