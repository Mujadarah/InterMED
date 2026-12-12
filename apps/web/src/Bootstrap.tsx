import { mockBootstrapProvider } from '@intermed/data-access';
import type { DatasetStateSource } from '@intermed/domain';
import type { LocalDatasetStore } from '@intermed/local-store';
import type { MedicationSearchService } from './application/medication-search';
import type { MedicationDetailService } from './application/medication-detail';
import { createServices } from './application/services';
import { resolveBootstrapStoreServices } from './bootstrap-services';
import { App } from './presentation/App';
import { parseConfig } from './config';
import type { AppConfig } from './config';
import type { ShellController } from './application/shell';
import { developmentShell } from './application/shell';

/**
 * Validate the public environment and render the clinical-preview shell with
 * mock services. Render a configuration alert when validation fails.
 * Use the supplied shell controller, defaulting to inert development actions.
 */
export function Bootstrap({
  env,
  shell = developmentShell,
  dataset,
  localStore: injectedLocalStore,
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
        <p className="development-notice">Development · Not for clinical use</p>
        <main>
          <div role="alert">
            <h1>Configuration unavailable</h1>
            <p>
              Use the documented contributor mock configuration and restart the
              app. No cloud services have been enabled.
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
    ...(injectedLocalStore !== undefined
      ? { localStore: injectedLocalStore }
      : {}),
    ...(medicationSearch !== undefined ? { medicationSearch } : {}),
    ...(medicationDetail !== undefined ? { medicationDetail } : {}),
  });
  return (
    <App
      services={createServices(
        config,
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
