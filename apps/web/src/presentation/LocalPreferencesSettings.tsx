import { useRef, useState, type ChangeEvent } from 'react';
import {
  MAX_PREFERENCES_BACKUP_BYTES,
  type FavoritesRestorePreview,
  type PreferencesService,
} from '../application/preferences';
import { ConfirmationDialog } from './ConfirmationDialog';

type Confirmation = 'clear-recent' | 'clear-all' | 'restore-favorites' | null;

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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [restorePreview, setRestorePreview] =
    useState<FavoritesRestorePreview | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function downloadPreferences() {
    setError('');
    setStatus('');
    try {
      const exportedAt = new Date().toISOString();
      const data = await preferences.exportPreferences(exportedAt);
      const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], {
        type: 'application/json',
      });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = `intermed-preferences-${exportedAt.slice(0, 10)}.json`;
      anchor.style.display = 'none';
      document.body.append(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
        URL.revokeObjectURL(objectUrl);
      }
      setStatus('Preferences downloaded.');
    } catch {
      setError('Preferences could not be exported from this browser.');
    }
  }

  async function handleBackupFileSelected(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setError('');
    setStatus('');
    setRestorePreview(null);
    if (file.size > MAX_PREFERENCES_BACKUP_BYTES) {
      setError(
        'Backup file exceeds the 1 MB size limit. No favorites were changed.',
      );
      return;
    }
    try {
      const text = await readBackupFileText(file);
      const result = await preferences.previewFavoritesRestore(text, file.size);
      if (!result.ok) {
        setError(`${result.message} No favorites were changed.`);
        return;
      }
      setRestorePreview(result.preview);
      setConfirmation('restore-favorites');
    } catch {
      setError(
        'Backup file could not be read in this browser. No favorites were changed.',
      );
    }
  }

  async function confirmRestoreFavorites() {
    if (!restorePreview) return;
    setError('');
    setStatus('');
    try {
      const result = await preferences.restoreFavorites(
        restorePreview.favorites,
      );
      setConfirmation(null);
      setRestorePreview(null);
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
      setRestorePreview(null);
      setError(
        'Favorites could not be restored in this browser. No favorites were changed.',
      );
    }
  }

  async function clearRecentSearches() {
    setError('');
    try {
      await preferences.clearRecentSearches();
      setConfirmation(null);
      setStatus('Recent searches cleared.');
    } catch {
      setConfirmation(null);
      setError('Recent searches could not be cleared from this browser.');
    }
  }

  async function clearAllLocalData() {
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
      <div className="preferences-actions">
        <button type="button" onClick={() => void downloadPreferences()}>
          Download preferences
        </button>
        <button
          type="button"
          onClick={() => {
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
          type="file"
          accept="application/json,.json"
          aria-label="Choose InterMED preferences backup file"
          onChange={(event) => void handleBackupFileSelected(event)}
        />
        <button
          type="button"
          onClick={() => {
            setError('');
            setStatus('');
            setConfirmation('clear-recent');
          }}
        >
          Clear recent searches
        </button>
        <button
          type="button"
          onClick={() => {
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
      {confirmation === 'restore-favorites' && restorePreview && (
        <ConfirmationDialog
          title="Restore medication favorites?"
          message={formatRestorePreviewMessage(restorePreview)}
          confirmLabel="Restore favorites"
          fallbackFocusRef={headingRef}
          onCancel={() => {
            setConfirmation(null);
            setRestorePreview(null);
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
