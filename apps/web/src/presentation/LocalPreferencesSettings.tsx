import { useRef, useState, type ChangeEvent } from 'react';
import {
  MAX_PREFERENCES_BACKUP_BYTES,
  type FavoritesRestorePreview,
  type PreferencesService,
} from '../application/preferences';
import { ConfirmationDialog } from './ConfirmationDialog';

type Confirmation = 'clear-recent' | 'clear-all' | 'restore-favorites' | null;

interface PendingRestore {
  readonly fileName: string;
  readonly preview: FavoritesRestorePreview;
}

const EXPORT_TIMESTAMP_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});

function formatExportTimestamp(isoTimestamp: string): string {
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return isoTimestamp;
  return `${EXPORT_TIMESTAMP_FORMATTER.format(new Date(parsed))} UTC`;
}

function RestoreBackupMetadata({
  fileName,
  exportedAt,
}: {
  readonly fileName: string;
  readonly exportedAt: string;
}) {
  return (
    <div className="detail-card">
      <div>
        <strong>File:</strong> {fileName}
      </div>
      <div>
        <strong>Exported:</strong> {formatExportTimestamp(exportedAt)}
      </div>
    </div>
  );
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatRestorePreviewMessage(preview: FavoritesRestorePreview): string {
  const duplicateNote =
    preview.duplicateInBackup > 0
      ? ` (${pluralize(preview.duplicateInBackup, 'duplicate entry', 'duplicate entries')} in the file ignored)`
      : '';
  return `This backup contains ${pluralize(preview.totalInBackup, 'medication favorite', 'medication favorites')}${duplicateNote}: ${preview.newCount} new will be added and ${preview.existingCount} already saved will be kept unchanged. Recent searches are not imported.`;
}

function formatRestoreSuccessMessage(
  addedCount: number,
  existingCount: number,
): string {
  if (addedCount === 0 && existingCount === 0) {
    return 'Backup contained 0 favorites. No favorites were changed.';
  }
  return `Restored ${pluralize(addedCount, 'medication favorite', 'medication favorites')} (${existingCount} already saved kept unchanged).`;
}

async function readBackupFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Response(file).text();
}

/** Local privacy, export, restore and removal controls for browser-stored data. */
export function LocalPreferencesSettings({
  preferences,
}: {
  readonly preferences: PreferencesService;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const restoreButtonRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(
    null,
  );
  const [isBusy, setIsBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function downloadPreferences() {
    const diagFlag = globalThis as { __intermedDiagPref?: boolean };
    const diag = (step: string, detail?: Record<string, unknown>) =>
      console.info('[diag:pref]', step, Date.now(), detail ?? {});
    const datasetState =
      document
        .querySelector('[data-testid="dataset-section"]')
        ?.getAttribute('data-dataset-state') ?? null;
    diag('ui.entry', {
      busyRef: busyRef.current,
      isBusy,
      datasetState,
    });
    if (busyRef.current) return;
    busyRef.current = true;
    diagFlag.__intermedDiagPref = true;
    setIsBusy(true);
    setError('');
    setStatus('');
    try {
      const exportedAt = new Date().toISOString();
      diag('ui.export:start');
      const data = await preferences.exportPreferences(exportedAt);
      diag('ui.export:done', {
        favorites: data.favorites.length,
        recentSearches: data.recentSearches.length,
      });
      const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], {
        type: 'application/json',
      });
      diag('ui.blob:done', { bytes: blob.size });
      const objectUrl = URL.createObjectURL(blob);
      diag('ui.objectUrl:done', { ok: Boolean(objectUrl) });
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = `intermed-preferences-${exportedAt.slice(0, 10)}.json`;
      anchor.style.display = 'none';
      document.body.append(anchor);
      try {
        diag('ui.anchorClick:before');
        anchor.click();
        diag('ui.anchorClick:after');
      } finally {
        anchor.remove();
        URL.revokeObjectURL(objectUrl);
        diag('ui.revokeObjectUrl:done');
      }
      setStatus('Preferences downloaded.');
      diag('ui.setStatus:done');
    } catch (caught) {
      diag('ui.catch', {
        name: caught instanceof Error ? caught.name : typeof caught,
        message: caught instanceof Error ? caught.message : String(caught),
      });
      setError('Preferences could not be exported from this browser.');
    } finally {
      diagFlag.__intermedDiagPref = false;
      busyRef.current = false;
      setIsBusy(false);
      diag('ui.finally', { busyRef: false, isBusy: false });
    }
  }

  async function handleBackupFileSelected(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file || busyRef.current) return;
    setError('');
    setStatus('');
    setPendingRestore(null);
    if (file.size > MAX_PREFERENCES_BACKUP_BYTES) {
      setError(
        'Backup file exceeds the 1 MB size limit. No favorites were changed.',
      );
      return;
    }
    busyRef.current = true;
    setIsBusy(true);
    setStatus('Reading backup file…');
    try {
      const text = await readBackupFileText(file);
      const result = await preferences.previewFavoritesRestore(text, file.size);
      if (!result.ok) {
        setStatus('');
        setError(`${result.message} No favorites were changed.`);
        return;
      }
      if (result.preview.totalInBackup === 0) {
        setStatus(formatRestoreSuccessMessage(0, 0));
        return;
      }
      setStatus('');
      setPendingRestore({ fileName: file.name, preview: result.preview });
      setConfirmation('restore-favorites');
    } catch {
      setStatus('');
      setError(
        'Backup file could not be read in this browser. No favorites were changed.',
      );
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  }

  async function confirmRestoreFavorites() {
    if (!pendingRestore || busyRef.current) return;
    busyRef.current = true;
    setIsBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await preferences.restoreFavorites(
        pendingRestore.preview.favorites,
      );
      setConfirmation(null);
      setPendingRestore(null);
      if (result.status === 'refused') {
        setError(
          'Another tab is updating local data, so favorites were not restored.',
        );
        return;
      }
      if (result.status === 'saved-unverified') {
        setError(
          'Favorites were saved in this browser, but their availability could not be verified. Restore the same backup to try again.',
        );
        return;
      }
      setStatus(
        formatRestoreSuccessMessage(result.addedCount, result.existingCount),
      );
    } catch {
      setConfirmation(null);
      setPendingRestore(null);
      setError(
        'Favorites could not be restored in this browser. No favorites were changed.',
      );
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  }

  async function clearRecentSearches() {
    if (busyRef.current) return;
    busyRef.current = true;
    setIsBusy(true);
    setError('');
    try {
      await preferences.clearRecentSearches();
      setConfirmation(null);
      setStatus('Recent searches cleared.');
    } catch {
      setConfirmation(null);
      setError('Recent searches could not be cleared from this browser.');
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  }

  async function clearAllLocalData() {
    if (busyRef.current) return;
    busyRef.current = true;
    setIsBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await preferences.clearAllLocalData();
      setConfirmation(null);
      if (result.status === 'refused' && result.reason === 'writer-busy') {
        setError(
          'Another tab is updating local data, so this browser’s data was not cleared.',
        );
        return;
      }
      setStatus('Local data cleared from this browser.');
    } catch {
      setConfirmation(null);
      setError('Local data could not be cleared from this browser.');
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  }

  return (
    <section
      className="local-preferences-settings"
      aria-labelledby="local-preferences-title"
    >
      <h2 id="local-preferences-title" ref={headingRef} tabIndex={-1}>
        Local preferences
      </h2>
      <p>
        Favorites and recent searches are stored only in this browser and are
        not synced. Private mode, quota limits, clearing site data, or browser
        eviction can remove them.
      </p>
      <div className="preferences-actions" aria-busy={isBusy}>
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void downloadPreferences()}
        >
          Download preferences
        </button>
        <button
          ref={restoreButtonRef}
          type="button"
          disabled={isBusy}
          onClick={() => {
            if (busyRef.current) return;
            setError('');
            setStatus('');
            fileInputRef.current?.click();
          }}
        >
          Restore favorites
        </button>
        <input
          ref={fileInputRef}
          hidden
          disabled={isBusy}
          type="file"
          accept="application/json,.json"
          aria-label="Choose InterMED preferences backup file"
          onChange={(event) => void handleBackupFileSelected(event)}
        />
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            if (busyRef.current) return;
            setError('');
            setStatus('');
            setConfirmation('clear-recent');
          }}
        >
          Clear recent searches
        </button>
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            if (busyRef.current) return;
            setError('');
            setStatus('');
            setConfirmation('clear-all');
          }}
        >
          Clear all local data
        </button>
      </div>
      <p className="preferences-status" role="status" aria-live="polite">
        {status}
      </p>
      {error && <p role="alert">{error}</p>}
      {confirmation === 'restore-favorites' && pendingRestore && (
        <ConfirmationDialog
          title="Restore medication favorites?"
          details={
            <RestoreBackupMetadata
              fileName={pendingRestore.fileName}
              exportedAt={pendingRestore.preview.exportedAt}
            />
          }
          message={formatRestorePreviewMessage(pendingRestore.preview)}
          confirmLabel="Restore favorites"
          fallbackFocusRef={restoreButtonRef}
          onCancel={() => {
            setConfirmation(null);
            setPendingRestore(null);
          }}
          onConfirm={confirmRestoreFavorites}
        />
      )}
      {confirmation === 'clear-recent' && (
        <ConfirmationDialog
          title="Clear recent searches?"
          message="This removes recent searches from this browser."
          confirmLabel="Clear searches"
          fallbackFocusRef={headingRef}
          onCancel={() => setConfirmation(null)}
          onConfirm={clearRecentSearches}
        />
      )}
      {confirmation === 'clear-all' && (
        <ConfirmationDialog
          title="Clear all local data?"
          message="This removes the downloaded dataset, favorites, and recent searches from this browser. Another tab updating local data can prevent the clear."
          confirmLabel="Clear all local data"
          fallbackFocusRef={headingRef}
          onCancel={() => setConfirmation(null)}
          onConfirm={clearAllLocalData}
        />
      )}
    </section>
  );
}
