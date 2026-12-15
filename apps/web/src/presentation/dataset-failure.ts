import type {
  DatasetUpdateFailureReason,
  DatasetUpdateState,
  LocalDatasetGeneration,
} from '@intermed/domain';

const FAILURE_TEXT: Record<DatasetUpdateFailureReason, string> = {
  'manifest-unavailable': 'the published version information could not be read',
  'invalid-manifest': 'the published version information was not valid',
  'incompatible-schema': 'this app version cannot use the published dataset',
  'bundle-unavailable': 'the dataset download failed',
  'invalid-bundle': 'the downloaded dataset was not in the expected shape',
  'checksum-mismatch': 'the download was corrupted',
  'integrity-failed': 'the downloaded dataset failed its integrity checks',
  'count-mismatch': 'the downloaded dataset did not match the published counts',
  interrupted: 'the update was interrupted',
  'writer-busy': 'another tab was updating the dataset at the same time',
  'local-data-cleared':
    'the local dataset was cleared while the update was running',
};

function keptText(generation: LocalDatasetGeneration | null): string {
  if (!generation) return 'No medication dataset is downloaded yet.';
  return import.meta.env.MODE === 'shell-test-anmdmr'
    ? 'The previously downloaded dataset is kept. It stays usable offline.'
    : 'The previously downloaded dataset is kept.';
}

/** Return the accessible failure alert text for update-failed or storage-quota states. */
export function datasetFailureAlertText(
  state: DatasetUpdateState,
): string | null {
  if (state.status === 'update-failed')
    return `The dataset update was not applied: ${
      FAILURE_TEXT[state.reason]
    }. ${keptText(state.generation)}`;
  if (state.status === 'storage-quota')
    return `Browser storage is full. The update was stopped. ${keptText(
      state.generation,
    )}`;
  return null;
}

export function recoveryActionLabelFor(
  state: DatasetUpdateState,
): string | null {
  switch (state.status) {
    case 'never-downloaded':
    case 'update-available':
      return 'Download dataset';
    case 'evicted':
      return 'Restore dataset';
    case 'update-failed':
    case 'storage-quota':
      return 'Retry download';
    default:
      return null;
  }
}

export function datasetTransferBusy(state: DatasetUpdateState): boolean {
  return (
    state.status === 'checking' ||
    state.status === 'downloading' ||
    state.status === 'staging'
  );
}
