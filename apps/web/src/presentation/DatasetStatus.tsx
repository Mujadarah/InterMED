import { useState, useSyncExternalStore } from 'react';
import type {
  DatasetStateSource,
  DatasetUpdateState,
  LocalDatasetGeneration,
} from '@intermed/domain';
import {
  unavailableDatasetUpdateService,
  type DatasetUpdateService,
} from '../application/dataset-update';
import { datasetAgeText, officialSourceDate } from './dataset-age';
import { datasetFailureAlertText } from './dataset-failure';

/**
 * Present the local dataset state and explicit lifecycle controls on the
 * status page in plain, nonclinical wording. Downloads and update checks run
 * only on explicit user action. A synthetic active generation is always
 * labelled "not for clinical use", and storage is described as best-effort
 * because browsers can evict or restrict it.
 */

function candidateVersion(state: DatasetUpdateState): string {
  return 'candidate' in state ? state.candidate.version : '';
}

function summary(state: DatasetUpdateState): string | null {
  switch (state.status) {
    case 'opening':
      return 'Opening the local dataset in this browser.';
    case 'never-downloaded':
      return 'No medication dataset has been downloaded into this browser. Local medication search stays unavailable until a dataset is active.';
    case 'ready':
      return import.meta.env.MODE === 'shell-test-anmdmr'
        ? 'A saved medication catalogue is active on this device and usable offline.'
        : 'A downloaded medication dataset is active.';
    case 'checking':
      return import.meta.env.MODE === 'shell-test-anmdmr'
        ? `Checking for a published catalogue update. ${
            state.generation
              ? 'The saved catalogue stays usable offline.'
              : 'No medication dataset is downloaded yet.'
          }`
        : `Checking for a published dataset update. ${
            state.generation
              ? 'The downloaded dataset stays usable.'
              : 'No medication dataset is downloaded yet.'
          }`;
    case 'update-available':
      return import.meta.env.MODE === 'shell-test-anmdmr' && state.generation
        ? `A newer catalogue (${candidateVersion(
            state,
          )}) is published and not downloaded yet. The saved catalogue stays usable offline.`
        : `A newer dataset (${candidateVersion(
            state,
          )}) is published and not downloaded yet.`;
    case 'downloading':
      return import.meta.env.MODE === 'shell-test-anmdmr'
        ? `Downloading catalogue ${candidateVersion(state)}. ${
            state.generation
              ? 'The saved catalogue stays usable offline.'
              : 'No medication dataset is downloaded yet.'
          }`
        : `Downloading dataset ${candidateVersion(state)}. ${
            state.generation
              ? 'The active dataset stays usable.'
              : 'No medication dataset is downloaded yet.'
          }`;
    case 'staging':
      return import.meta.env.MODE === 'shell-test-anmdmr' && state.generation
        ? `Preparing catalogue ${candidateVersion(
            state,
          )}. It becomes active only after validation. The saved catalogue stays usable offline.`
        : `Preparing dataset ${candidateVersion(
            state,
          )}. It becomes active only after validation.`;
    case 'evicted':
      return 'The downloaded dataset is missing from this browser. It may have been evicted or deleted. Local medication search stays unavailable until data is restored.';
    case 'unsupported-schema':
      return 'The stored data was written by a newer version of this app. Nothing was deleted. Update or reload the app to use it.';
    case 'reload-required':
      return 'The local database was changed by another tab or a newer app version. Reload this tab to continue.';
    case 'storage-unavailable':
      return 'This browser does not expose a local database. Nothing can be stored in this browser.';
    case 'storage-restricted':
      return 'This browser or profile restricts local storage, for example in private mode. Nothing was stored.';
    case 'update-failed':
    case 'storage-quota':
      return null;
  }
}

function generationOf(
  state: DatasetUpdateState,
): LocalDatasetGeneration | null {
  return 'generation' in state ? state.generation : null;
}

type DatasetAction = {
  readonly label: string;
  readonly kind: 'download' | 'check';
} | null;

function primaryActionFor(state: DatasetUpdateState): DatasetAction {
  switch (state.status) {
    case 'never-downloaded':
      return { label: 'Download dataset', kind: 'download' };
    case 'evicted':
      return { label: 'Restore dataset', kind: 'download' };
    case 'ready':
      return { label: 'Check for updates', kind: 'check' };
    case 'update-available':
      return {
        label: state.generation ? 'Update dataset' : 'Download dataset',
        kind: 'download',
      };
    case 'update-failed':
    case 'storage-quota':
      return { label: 'Retry download', kind: 'download' };
    case 'opening':
    case 'checking':
    case 'downloading':
    case 'staging':
    case 'unsupported-schema':
    case 'reload-required':
    case 'storage-unavailable':
    case 'storage-restricted':
      return null;
  }
}

function HostedDatasetMetadata({
  generation,
}: {
  generation: LocalDatasetGeneration;
}) {
  return (
    <dl className="status-list">
      <div>
        <dt>Official source version</dt>
        <dd>{generation.version}</dd>
      </div>
      <div>
        <dt>Official source date</dt>
        <dd>
          {officialSourceDate(generation.publishedAt) ??
            'Not available from source'}
        </dd>
      </div>
      <div>
        <dt>Downloaded</dt>
        <dd>{generation.downloadedAt}</dd>
      </div>
      <div>
        <dt>Downloaded on this device</dt>
        <dd>{datasetAgeText(generation.downloadedAt)}</dd>
      </div>
      <div>
        <dt>Offline availability</dt>
        <dd>Saved on this device — usable offline</dd>
      </div>
      <div>
        <dt>Coverage</dt>
        <dd>{generation.coverage}</dd>
      </div>
    </dl>
  );
}

/** Present the local dataset state, lifecycle actions, and honest limitations. */
export function DatasetStatus({
  dataset,
  updates = unavailableDatasetUpdateService,
}: {
  dataset: DatasetStateSource;
  updates?: DatasetUpdateService | undefined;
}) {
  const state = useSyncExternalStore(dataset.subscribe, dataset.getState);
  const [checkedGenerationId, setCheckedGenerationId] = useState<string | null>(
    null,
  );
  const [pendingAction, setPendingAction] = useState<DatasetAction>(null);
  const generation = generationOf(state);
  const summaryText = summary(state);
  const failure = datasetFailureAlertText(state);
  const action = updates.available
    ? (pendingAction ?? primaryActionFor(state))
    : null;
  const upToDate =
    state.status === 'ready' &&
    checkedGenerationId !== null &&
    checkedGenerationId === state.generation.generationId;

  function triggerAction() {
    if (!action || pendingAction) return;
    setPendingAction(action);
    setCheckedGenerationId(null);
    const operation =
      action.kind === 'check'
        ? updates.checkForUpdate()
        : updates.downloadAndActivate();
    void operation
      .then((next) => {
        if (action.kind === 'check' && next.status === 'ready')
          setCheckedGenerationId(next.generation.generationId);
      })
      .catch(() => {})
      .finally(() => setPendingAction(null));
  }

  return (
    <section
      className="dataset-status"
      aria-labelledby="dataset-status-title"
      data-testid="dataset-section"
      data-dataset-state={state.status}
    >
      <h2 id="dataset-status-title">Local medication dataset</h2>
      <div role="status" aria-live="polite">
        {summaryText && (
          <p>
            {upToDate
              ? `${summaryText} The active dataset is already up to date.`
              : summaryText}
          </p>
        )}
      </div>
      {failure && <p role="alert">{failure}</p>}
      {action && (
        <div className="dataset-status-actions">
          <button
            type="button"
            onClick={triggerAction}
            aria-disabled={pendingAction ? true : undefined}
          >
            {action.label}
          </button>
        </div>
      )}
      {generation &&
        (import.meta.env.MODE === 'shell-test-anmdmr' ? (
          <HostedDatasetMetadata generation={generation} />
        ) : (
          <dl className="status-list">
            <div>
              <dt>Dataset version</dt>
              <dd>{generation.version}</dd>
            </div>
            <div>
              <dt>Downloaded</dt>
              <dd>{generation.downloadedAt}</dd>
            </div>
            <div>
              <dt>Age</dt>
              <dd>{datasetAgeText(generation.downloadedAt)}</dd>
            </div>
            <div>
              <dt>Coverage</dt>
              <dd>{generation.coverage}</dd>
            </div>
          </dl>
        ))}
      {generation?.synthetic && (
        <p className="synthetic-label">
          Synthetic development data — not for clinical use.
        </p>
      )}
      <p className="storage-note">
        Persistent storage is requested as best effort only. Browser storage can
        still be evicted or restricted at any time, for example in private mode
        or when space runs out.
      </p>
    </section>
  );
}
