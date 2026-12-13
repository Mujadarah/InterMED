// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import {
  MAX_PREFERENCES_BACKUP_BYTES,
  type PreferencesService,
} from '../application/preferences';
import { deriveStableId } from '@intermed/domain';
import { LocalPreferencesSettings } from './LocalPreferencesSettings';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function preferences(
  overrides: Partial<PreferencesService> = {},
): PreferencesService {
  return {
    listFavorites: async () => [],
    isFavorite: async () => false,
    addFavorite: async (input) => ({
      ...input,
      createdAt: '2026-10-09T00:00:00.000Z',
      status: 'available',
    }),
    removeFavorite: async () => undefined,
    listRecentSearches: async () => [],
    recordOpenedSearch: async () => {
      throw new Error('Unexpected recent search');
    },
    clearRecentSearches: async () => undefined,
    exportPreferences: async (exportedAt) => ({
      format: 'intermed-preferences',
      version: 1,
      exportedAt,
      favorites: [],
      recentSearches: [],
    }),
    previewFavoritesRestore: async () => ({
      ok: true,
      preview: {
        exportedAt: '2026-10-09T00:00:00.000Z',
        totalInBackup: 0,
        duplicateInBackup: 0,
        newCount: 0,
        existingCount: 0,
        ignoredRecentSearchesCount: 0,
        favorites: [],
      },
    }),
    restoreFavorites: async () => ({
      status: 'restored',
      addedCount: 0,
      existingCount: 0,
    }),
    clearAllLocalData: async () => ({ status: 'cleared' }),
    ...overrides,
  };
}

it('explains local storage and downloads only the preferences JSON envelope', async () => {
  const user = userEvent.setup();
  const exportPreferences = vi.fn(async (exportedAt: string) => ({
    format: 'intermed-preferences' as const,
    version: 1 as const,
    exportedAt,
    favorites: [],
    recentSearches: [],
  }));
  render(
    <LocalPreferencesSettings
      preferences={preferences({ exportPreferences })}
    />,
  );

  expect(
    screen.getByText(
      /stored only in this browser.*not synced.*quota limits.*browser eviction/i,
    ),
  ).toBeVisible();

  const downloaded = { name: '', blob: null as Blob | null };
  const createObjectURL = vi.fn((blob: Blob) => {
    downloaded.blob = blob;
    return 'blob:intermed-preferences';
  });
  const revokeObjectURL = vi.fn();
  const URLWithBlob = class extends URL {};
  Object.assign(URLWithBlob, { createObjectURL, revokeObjectURL });
  vi.stubGlobal('URL', URLWithBlob);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloaded.name = this.download;
  });

  await user.click(
    screen.getByRole('button', { name: 'Download preferences' }),
  );

  expect(exportPreferences).toHaveBeenCalledOnce();
  expect(downloaded.name).toMatch(
    /^intermed-preferences-\d{4}-\d{2}-\d{2}\.json$/,
  );
  expect(downloaded.blob).toBeInstanceOf(Blob);
  expect(downloaded.blob?.type).toBe('application/json');
  expect(createObjectURL).toHaveBeenCalledOnce();
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:intermed-preferences');
});

it('confirms clearing recent searches and reports success', async () => {
  const user = userEvent.setup();
  const clearRecentSearches = vi.fn(async () => undefined);
  render(
    <LocalPreferencesSettings
      preferences={preferences({ clearRecentSearches })}
    />,
  );

  await user.click(
    screen.getByRole('button', { name: 'Clear recent searches' }),
  );
  const dialog = screen.getByRole('alertdialog', {
    name: 'Clear recent searches?',
  });
  expect(dialog).toHaveTextContent(
    'This removes recent searches from this browser.',
  );
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(clearRecentSearches).not.toHaveBeenCalled();

  await user.click(
    screen.getByRole('button', { name: 'Clear recent searches' }),
  );
  await user.click(screen.getByRole('button', { name: 'Clear searches' }));
  expect(clearRecentSearches).toHaveBeenCalledOnce();
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Recent searches cleared.',
  );
});

it('names every data category in the clear-all confirmation', async () => {
  const user = userEvent.setup();
  render(<LocalPreferencesSettings preferences={preferences()} />);

  await user.click(
    screen.getByRole('button', { name: 'Clear all local data' }),
  );
  const dialog = screen.getByRole('alertdialog', {
    name: 'Clear all local data?',
  });
  expect(dialog).toHaveTextContent('downloaded dataset');
  expect(dialog).toHaveTextContent('favorites');
  expect(dialog).toHaveTextContent('recent searches');
});

it('explains writer-busy when another tab prevents clear-all', async () => {
  const user = userEvent.setup();
  const clearAllLocalData = vi.fn(async () => ({
    status: 'refused' as const,
    reason: 'writer-busy' as const,
  }));
  render(
    <LocalPreferencesSettings
      preferences={preferences({ clearAllLocalData })}
    />,
  );

  await user.click(
    screen.getByRole('button', { name: 'Clear all local data' }),
  );
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Clear all local data',
    }),
  );
  expect(clearAllLocalData).toHaveBeenCalledOnce();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Another tab is updating local data, so this browser’s data was not cleared.',
  );
});

it('previews backup counts, requires explicit confirmation, and announces restore success', async () => {
  const user = userEvent.setup();
  const productId = deriveStableId(
    'MedicationProduct',
    'synthetic-source',
    'SP-FICTIVOL',
  );
  if (!productId.ok) throw new Error('Could not derive synthetic id');

  const previewFavoritesRestore = vi.fn(async () => ({
    ok: true as const,
    preview: {
      exportedAt: '2026-10-09T00:00:00.000Z',
      totalInBackup: 2,
      duplicateInBackup: 0,
      newCount: 1,
      existingCount: 1,
      ignoredRecentSearchesCount: 3,
      favorites: [
        {
          productId: productId.id,
          createdAt: '2026-10-01T00:00:00.000Z',
        },
      ],
    },
  }));
  const restoreFavorites = vi.fn(async () => ({
    status: 'restored' as const,
    addedCount: 1,
    existingCount: 1,
  }));

  render(
    <LocalPreferencesSettings
      preferences={preferences({ previewFavoritesRestore, restoreFavorites })}
    />,
  );

  const file = new File(
    [JSON.stringify({ format: 'intermed-preferences', version: 1 })],
    'intermed-preferences-2026-10-09.json',
    { type: 'application/json' },
  );
  const restoreButton = screen.getByRole('button', {
    name: 'Restore favorites',
  });
  restoreButton.focus();
  const input = screen.getByLabelText(
    'Choose InterMED preferences backup file',
  );

  await user.upload(input, file);

  const dialog = await screen.findByRole('alertdialog', {
    name: 'Restore medication favorites?',
  });
  expect(dialog).toHaveTextContent(
    'File: intermed-preferences-2026-10-09.json',
  );
  expect(dialog).toHaveTextContent('Exported: Oct 9, 2026, 00:00 UTC');
  expect(dialog).toHaveTextContent(
    'This backup contains 2 medication favorites: 1 new will be added and 1 already saved will be kept unchanged. Recent searches are not imported.',
  );
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();

  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(restoreFavorites).not.toHaveBeenCalled();
  expect(restoreButton).toHaveFocus();

  await user.upload(input, file);
  const reopened = await screen.findByRole('alertdialog', {
    name: 'Restore medication favorites?',
  });
  await user.click(
    within(reopened).getByRole('button', { name: 'Restore favorites' }),
  );

  expect(restoreFavorites).toHaveBeenCalledOnce();
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Restored 1 medication favorite (1 already saved kept unchanged).',
  );
  expect(restoreButton).toHaveFocus();
});

it('rejects malformed and oversized backup files with accessible alerts without writing', async () => {
  const user = userEvent.setup();
  const previewFavoritesRestore = vi.fn(async () => ({
    ok: false as const,
    code: 'invalid-json' as const,
    message: 'Selected file is not valid JSON.',
  }));
  const restoreFavorites = vi.fn(async () => ({
    status: 'restored' as const,
    addedCount: 0,
    existingCount: 0,
  }));

  render(
    <LocalPreferencesSettings
      preferences={preferences({ previewFavoritesRestore, restoreFavorites })}
    />,
  );

  const input = screen.getByLabelText(
    'Choose InterMED preferences backup file',
  );
  const malformed = new File(['{bad json'], 'bad.json', {
    type: 'application/json',
  });
  await user.upload(input, malformed);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Selected file is not valid JSON. No favorites were changed.',
  );
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(restoreFavorites).not.toHaveBeenCalled();

  previewFavoritesRestore.mockClear();
  const oversized = new File(
    [new Uint8Array(MAX_PREFERENCES_BACKUP_BYTES + 1)],
    'huge.json',
    { type: 'application/json' },
  );
  await user.upload(input, oversized);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Backup file exceeds the 1 MB size limit. No favorites were changed.',
  );
  expect(previewFavoritesRestore).not.toHaveBeenCalled();
  expect(restoreFavorites).not.toHaveBeenCalled();
});

it('short-circuits 0-favorite backups without opening a confirmation dialog', async () => {
  const user = userEvent.setup();
  const restoreFavorites = vi.fn(async () => ({
    status: 'restored' as const,
    addedCount: 0,
    existingCount: 0,
  }));
  render(
    <LocalPreferencesSettings
      preferences={preferences({ restoreFavorites })}
    />,
  );

  const statusNode = screen.getByRole('status');
  expect(statusNode).toBeEmptyDOMElement();

  const input = screen.getByLabelText(
    'Choose InterMED preferences backup file',
  );
  await user.upload(
    input,
    new File(['{}'], 'empty-backup.json', { type: 'application/json' }),
  );

  expect(await screen.findByRole('status')).toHaveTextContent(
    'Backup contained 0 favorites. No favorites were changed.',
  );
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(restoreFavorites).not.toHaveBeenCalled();
});

it('disables preference actions and sets aria-busy while exporting preferences', async () => {
  const user = userEvent.setup();
  let resolveExport!: () => void;
  const exportPreferences = vi.fn(
    (exportedAt: string) =>
      new Promise<{
        format: 'intermed-preferences';
        version: 1;
        exportedAt: string;
        favorites: [];
        recentSearches: [];
      }>((resolve) => {
        resolveExport = () =>
          resolve({
            format: 'intermed-preferences',
            version: 1,
            exportedAt,
            favorites: [],
            recentSearches: [],
          });
      }),
  );
  const URLWithBlob = class extends URL {};
  Object.assign(URLWithBlob, {
    createObjectURL: vi.fn(() => 'blob:busy-test'),
    revokeObjectURL: vi.fn(),
  });
  vi.stubGlobal('URL', URLWithBlob);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  render(
    <LocalPreferencesSettings
      preferences={preferences({ exportPreferences })}
    />,
  );

  const region = screen.getByRole('region', { name: 'Local preferences' });
  const actions = region.querySelector('.preferences-actions');
  expect(region).not.toHaveAttribute('aria-busy');
  expect(actions).toHaveAttribute('aria-busy', 'false');

  const downloadButton = screen.getByRole('button', {
    name: 'Download preferences',
  });
  const clearRecentButton = screen.getByRole('button', {
    name: 'Clear recent searches',
  });
  await user.click(downloadButton);
  expect(actions).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByRole('status').closest('[aria-busy="true"]')).toBeNull();
  for (const button of within(region).getAllByRole('button')) {
    expect(button).toBeDisabled();
  }
  await user.click(downloadButton);
  await user.click(clearRecentButton);
  expect(exportPreferences).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('alertdialog')).toBeNull();

  resolveExport();
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Preferences downloaded.',
  );
  expect(actions).toHaveAttribute('aria-busy', 'false');
  for (const button of within(region).getAllByRole('button')) {
    expect(button).toBeEnabled();
  }
});

it('disables preference actions, sets aria-busy outside status, and announces reading while parsing a backup', async () => {
  const user = userEvent.setup();
  let resolvePreview!: () => void;
  const previewFavoritesRestore = vi.fn(
    () =>
      new Promise<{
        ok: true;
        preview: {
          exportedAt: string;
          totalInBackup: number;
          duplicateInBackup: number;
          newCount: number;
          existingCount: number;
          ignoredRecentSearchesCount: number;
          favorites: [];
        };
      }>((resolve) => {
        resolvePreview = () =>
          resolve({
            ok: true,
            preview: {
              exportedAt: '2026-12-01T10:00:00.000Z',
              totalInBackup: 0,
              duplicateInBackup: 0,
              newCount: 0,
              existingCount: 0,
              ignoredRecentSearchesCount: 0,
              favorites: [],
            },
          });
      }),
  );

  render(
    <LocalPreferencesSettings
      preferences={preferences({ previewFavoritesRestore })}
    />,
  );

  const region = screen.getByRole('region', { name: 'Local preferences' });
  const actions = region.querySelector('.preferences-actions');
  const input = screen.getByLabelText(
    'Choose InterMED preferences backup file',
  );
  await user.upload(
    input,
    new File(['{}'], 'intermed-preferences-2026-12-01.json', {
      type: 'application/json',
    }),
  );
  expect(actions).toHaveAttribute('aria-busy', 'true');
  const statusNode = screen.getByRole('status');
  expect(statusNode).toHaveTextContent('Reading backup file…');
  expect(statusNode.closest('[aria-busy="true"]')).toBeNull();
  for (const button of within(region).getAllByRole('button')) {
    expect(button).toBeDisabled();
  }

  resolvePreview();
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Backup contained 0 favorites. No favorites were changed.',
  );
  expect(actions).toHaveAttribute('aria-busy', 'false');
  for (const button of within(region).getAllByRole('button')) {
    expect(button).toBeEnabled();
  }
});

it('blocks synchronous concurrent preference clicks via busyRef before React re-renders', async () => {
  let resolveExport!: () => void;
  const exportPreferences = vi.fn(
    (exportedAt: string) =>
      new Promise<{
        format: 'intermed-preferences';
        version: 1;
        exportedAt: string;
        favorites: [];
        recentSearches: [];
      }>((resolve) => {
        resolveExport = () =>
          resolve({
            format: 'intermed-preferences',
            version: 1,
            exportedAt,
            favorites: [],
            recentSearches: [],
          });
      }),
  );
  const URLWithBlob = class extends URL {};
  Object.assign(URLWithBlob, {
    createObjectURL: vi.fn(() => 'blob:sync-guard'),
    revokeObjectURL: vi.fn(),
  });
  vi.stubGlobal('URL', URLWithBlob);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  render(
    <LocalPreferencesSettings
      preferences={preferences({ exportPreferences })}
    />,
  );

  const downloadButton = screen.getByRole('button', {
    name: 'Download preferences',
  });
  const clearRecentButton = screen.getByRole('button', {
    name: 'Clear recent searches',
  });
  const clearAllButton = screen.getByRole('button', {
    name: 'Clear all local data',
  });
  const restoreButton = screen.getByRole('button', {
    name: 'Restore favorites',
  });

  // Fire clicks synchronously before React commits disabled={isBusy}.
  downloadButton.click();
  downloadButton.click();
  clearRecentButton.click();
  clearAllButton.click();
  restoreButton.click();

  expect(exportPreferences).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('alertdialog')).toBeNull();

  resolveExport();
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Preferences downloaded.',
  );
});

it('explains writer-busy when another tab prevents restoring favorites', async () => {
  const user = userEvent.setup();
  const productId = deriveStableId(
    'MedicationProduct',
    'synthetic-source',
    'SP-FICTIVOL',
  );
  if (!productId.ok) throw new Error('Could not derive synthetic id');
  const previewFavoritesRestore = vi.fn(async () => ({
    ok: true as const,
    preview: {
      exportedAt: '2026-10-09T00:00:00.000Z',
      totalInBackup: 1,
      duplicateInBackup: 0,
      newCount: 1,
      existingCount: 0,
      ignoredRecentSearchesCount: 0,
      favorites: [
        { productId: productId.id, createdAt: '2026-10-01T00:00:00.000Z' },
      ],
    },
  }));
  const restoreFavorites = vi.fn(async () => ({
    status: 'refused' as const,
    reason: 'writer-busy' as const,
  }));
  render(
    <LocalPreferencesSettings
      preferences={preferences({ previewFavoritesRestore, restoreFavorites })}
    />,
  );

  const input = screen.getByLabelText(
    'Choose InterMED preferences backup file',
  );
  const file = new File(['{}'], 'backup.json', { type: 'application/json' });
  await user.upload(input, file);

  const dialog = await screen.findByRole('alertdialog', {
    name: 'Restore medication favorites?',
  });
  await user.click(
    within(dialog).getByRole('button', { name: 'Restore favorites' }),
  );

  expect(restoreFavorites).toHaveBeenCalledOnce();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Another tab is updating local data, so favorites were not restored.',
  );
});

it.each<{
  scenario: string;
  restoreFavorites: PreferencesService['restoreFavorites'];
  message: string;
}>([
  {
    scenario: 'favorites were saved but availability verification failed',
    restoreFavorites: async () => ({
      status: 'saved-unverified',
      addedCount: 1,
      existingCount: 0,
    }),
    message:
      'Favorites were saved in this browser, but their availability could not be verified. Restore the same backup to try again.',
  },
  {
    scenario: 'the write failed',
    restoreFavorites: async () => {
      throw new Error('Synthetic write failure');
    },
    message:
      'Favorites could not be restored in this browser. No favorites were changed.',
  },
])('reports when $scenario', async ({ restoreFavorites, message }) => {
  const user = userEvent.setup();
  const productId = deriveStableId(
    'MedicationProduct',
    'synthetic-source',
    'SP-FICTIVOL',
  );
  if (!productId.ok) throw new Error('Could not derive synthetic id');
  const previewFavoritesRestore = vi.fn(async () => ({
    ok: true as const,
    preview: {
      exportedAt: '2026-10-09T00:00:00.000Z',
      totalInBackup: 1,
      duplicateInBackup: 0,
      newCount: 1,
      existingCount: 0,
      ignoredRecentSearchesCount: 0,
      favorites: [
        { productId: productId.id, createdAt: '2026-10-01T00:00:00.000Z' },
      ],
    },
  }));
  render(
    <LocalPreferencesSettings
      preferences={preferences({ previewFavoritesRestore, restoreFavorites })}
    />,
  );
  await user.upload(
    screen.getByLabelText('Choose InterMED preferences backup file'),
    new File(['{}'], 'backup.json', { type: 'application/json' }),
  );
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Restore medication favorites?',
  });
  await user.click(
    within(dialog).getByRole('button', { name: 'Restore favorites' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
  expect(screen.queryByRole('alertdialog')).toBeNull();
});
