import type {
  DatasetUpdatePipeline,
  DatasetUpdateState,
} from '@intermed/domain';

/**
 * Vendor-neutral application service for explicit user-triggered dataset
 * update checks and downloads. Never starts work automatically.
 */
export interface DatasetUpdateService {
  readonly available: boolean;
  checkForUpdate(): Promise<DatasetUpdateState>;
  downloadAndActivate(): Promise<DatasetUpdateState>;
}

/**
 * Wrap the local dataset update pipeline while deduplicating concurrent
 * user triggers so double-clicks or overlapping actions never race.
 */
export function createDatasetUpdateService(
  pipeline: Pick<
    DatasetUpdatePipeline,
    'checkForUpdate' | 'downloadAndActivate'
  >,
): DatasetUpdateService {
  let inFlight: Promise<DatasetUpdateState> | null = null;

  function runExclusive(
    operation: () => Promise<DatasetUpdateState>,
  ): Promise<DatasetUpdateState> {
    if (inFlight) return inFlight;
    const pending = Promise.resolve()
      .then(operation)
      .finally(() => {
        if (inFlight === pending) inFlight = null;
      });
    inFlight = pending;
    return pending;
  }

  return {
    available: true,
    checkForUpdate: () => runExclusive(() => pipeline.checkForUpdate()),
    downloadAndActivate: () =>
      runExclusive(() => pipeline.downloadAndActivate()),
  };
}

function unavailable(): Promise<never> {
  return Promise.reject(new Error('Dataset updates are unavailable.'));
}

/** Used by isolated view tests that inject dataset state without a local store. */
export const unavailableDatasetUpdateService: DatasetUpdateService = {
  available: false,
  checkForUpdate: unavailable,
  downloadAndActivate: unavailable,
};
