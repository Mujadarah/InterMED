// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import {
  deriveStableId,
  type DatasetStateSource,
  type DatasetUpdateState,
  type FavoriteEntry,
  type LocalDatasetGeneration,
} from '@intermed/domain';
import type {
  PreferencesService,
  FavoriteListItem,
} from '../application/preferences';
import { FavoritesPage } from './FavoritesPage';
import { medicationPath } from './medication-path';

afterEach(cleanup);

const generation: LocalDatasetGeneration = {
  generationId: 'generation-favorites-test',
  dataset: 'synthetic-medication-catalogue',
  version: 'synthetic-favorites-test',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: [],
  publishedAt: null,
  importedAt: '2026-10-01T00:00:00Z',
  downloadedAt: '2026-10-02T00:00:00Z',
  checksum: 'synthetic-favorites-checksum',
  coverage: 'Synthetic fixture only.',
  recordCounts: { products: 1 },
  synthetic: true,
};

const ready: DatasetUpdateState = { status: 'ready', generation };

function productId(key: string) {
  const result = deriveStableId('MedicationProduct', 'synthetic-source', key);
  if (!result.ok) throw new Error('Synthetic product id was rejected');
  return result.id;
}

function favorite(
  key: string,
  name: string,
  status: FavoriteListItem['status'],
  removedAt: string | null = null,
): FavoriteListItem {
  return {
    productId: productId(key),
    createdAt: '2026-10-01T00:00:00.000Z',
    lastKnownDisplayName: name,
    lastKnownDatasetVersionId: null,
    status,
    removedAt,
  };
}

function dataset(state: DatasetUpdateState): DatasetStateSource {
  return { getState: () => state, subscribe: () => () => {} };
}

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

function renderPage(
  items: readonly FavoriteListItem[],
  state: DatasetUpdateState = ready,
  overrides: Partial<PreferencesService> = {},
) {
  const service = preferences({
    listFavorites: async () => items,
    ...overrides,
  });
  render(
    <MemoryRouter>
      <FavoritesPage dataset={dataset(state)} preferences={service} />
    </MemoryRouter>,
  );
  return service;
}

it('links only available favorites and explains removed and unresolved entries', async () => {
  renderPage([
    favorite('SP-FICTIVOL', 'Fictivol alpha', 'available'),
    favorite(
      'SP-REMOVED',
      'Placebex last known',
      'removed',
      '2026-10-03T12:45:00.000Z',
    ),
    favorite('SP-UNRESOLVED', 'Synthetica last known', 'unresolved'),
  ]);

  expect(
    (await screen.findByRole('link', { name: 'Fictivol alpha' })).getAttribute(
      'href',
    ),
  ).toMatch(/^\/medication\/v1-[A-Za-z0-9_-]+$/);
  expect(
    screen.getByText(
      'Listed in this dataset. Authorization is not verified here.',
    ),
  ).toBeVisible();
  expect(screen.getByText('No longer in the active dataset.')).toBeVisible();
  expect(screen.getByText('Removed on 2026-10-03.')).toBeVisible();
  expect(
    screen.getByText('Could not be checked against the active dataset.'),
  ).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'Placebex last known' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: 'Synthetica last known' }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/similar product/i)).not.toBeInTheDocument();
});

it('keeps favorites visible but not checkable without an active dataset', async () => {
  renderPage(
    [favorite('SP-FICTIVOL', 'Fictivol last known', 'not-checkable')],
    { status: 'never-downloaded' },
  );

  expect(
    await screen.findByText('Fictivol last known', { selector: 'span' }),
  ).toBeVisible();
  expect(
    screen.getByText(
      'No active dataset is available. Favorites are not checkable.',
    ),
  ).toBeVisible();
  expect(screen.getByText('Status: Not checkable.')).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'Fictivol last known' }),
  ).not.toBeInTheDocument();
});

it('confirms removal, restores focus on cancel, and refreshes after confirmation', async () => {
  const user = userEvent.setup();
  let items = [favorite('SP-FICTIVOL', 'Fictivol alpha', 'available')];
  const removeFavorite = vi.fn(async (id: FavoriteEntry['productId']) => {
    items = items.filter((item) => item.productId !== id);
  });
  renderPage(items, ready, {
    listFavorites: async () => items,
    removeFavorite,
  });
  const remove = await screen.findByRole('button', {
    name: 'Remove Fictivol alpha from favorites',
  });

  await user.click(remove);
  const dialog = screen.getByRole('alertdialog', { name: 'Remove favorite?' });
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(remove).toHaveFocus();
  expect(removeFavorite).not.toHaveBeenCalled();

  await user.click(remove);
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Remove favorite',
    }),
  );
  expect(removeFavorite).toHaveBeenCalledWith(productId('SP-FICTIVOL'));
  expect(await screen.findByText('No favorites yet.')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Favorites' })).toHaveFocus();
});

it('shows an honest empty state', async () => {
  renderPage([]);

  expect(await screen.findByText('No favorites yet.')).toBeVisible();
  expect(
    screen.getByRole('link', { name: 'Search local medications' }),
  ).toHaveAttribute('href', '/search');
});

async function confirmRemovalInDialog(
  user: ReturnType<typeof userEvent.setup>,
  displayName: string,
) {
  const removeButton = screen.getByRole('button', {
    name: `Remove ${displayName} from favorites`,
  });
  await user.click(removeButton);
  const dialog = screen.getByRole('alertdialog', { name: 'Remove favorite?' });
  await user.click(
    within(dialog).getByRole('button', { name: 'Remove favorite' }),
  );
}

it('moves focus deterministically across first, middle, last, and last-remaining removals with polite status announcements', async () => {
  const user = userEvent.setup();
  let items = [
    favorite('SP-FICTIVOL', 'Fictivol alpha', 'available'),
    favorite('SP-PLACEBEX', 'Placebex alpha', 'available'),
    favorite('SP-SYNTHETICA', 'Synthetica alpha', 'available'),
    favorite('SP-IMAGIVOL', 'Imagivol alpha', 'available'),
  ];
  const removeFavorite = vi.fn(async (id: FavoriteEntry['productId']) => {
    items = items.filter((item) => item.productId !== id);
  });
  const { container } = render(
    <MemoryRouter>
      <FavoritesPage
        dataset={dataset(ready)}
        preferences={preferences({
          listFavorites: async () => items,
          removeFavorite,
        })}
      />
    </MemoryRouter>,
  );

  // Live region must be persistently mounted before any removal occurs.
  const statusRegion = container.querySelector<HTMLElement>(
    'p.preferences-status[role="status"][aria-live="polite"]',
  );
  expect(statusRegion).not.toBeNull();
  expect(statusRegion).toHaveTextContent('');
  expect(
    await screen.findByRole('button', {
      name: 'Remove Fictivol alpha from favorites',
    }),
  ).toBeVisible();

  // Remove first item -> focus moves to next remaining item (Placebex alpha).
  await confirmRemovalInDialog(user, 'Fictivol alpha');
  expect(
    screen.getByRole('button', {
      name: 'Remove Placebex alpha from favorites',
    }),
  ).toHaveFocus();
  expect(statusRegion).toHaveTextContent(
    'Removed Fictivol alpha from favorites.',
  );

  // Remove middle item (Synthetica alpha) -> focus moves to next remaining item (Imagivol alpha).
  await confirmRemovalInDialog(user, 'Synthetica alpha');
  expect(
    screen.getByRole('button', {
      name: 'Remove Imagivol alpha from favorites',
    }),
  ).toHaveFocus();
  expect(statusRegion).toHaveTextContent(
    'Removed Synthetica alpha from favorites.',
  );

  // Remove last item (Imagivol alpha) -> focus moves to previous remaining item (Placebex alpha).
  await confirmRemovalInDialog(user, 'Imagivol alpha');
  expect(
    screen.getByRole('button', {
      name: 'Remove Placebex alpha from favorites',
    }),
  ).toHaveFocus();
  expect(statusRegion).toHaveTextContent(
    'Removed Imagivol alpha from favorites.',
  );

  // Remove last remaining item -> focus moves to Favorites heading and announces empty state.
  await confirmRemovalInDialog(user, 'Placebex alpha');
  expect(await screen.findByText('No favorites yet.')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Favorites' })).toHaveFocus();
  expect(statusRegion).toHaveTextContent(
    'Removed Placebex alpha from favorites. No favorites remaining.',
  );
});

it('preserves focus and avoids stale status announcements on cancel and removal failure', async () => {
  const user = userEvent.setup();
  let items = [
    favorite('SP-FICTIVOL', 'Fictivol alpha', 'available'),
    favorite('SP-PLACEBEX', 'Placebex alpha', 'available'),
  ];
  let shouldFail = false;
  const removeFavorite = vi.fn(async (id: FavoriteEntry['productId']) => {
    if (shouldFail) throw new Error('Synthetic removal failure');
    items = items.filter((item) => item.productId !== id);
  });
  const { container } = render(
    <MemoryRouter>
      <FavoritesPage
        dataset={dataset(ready)}
        preferences={preferences({
          listFavorites: async () => items,
          removeFavorite,
        })}
      />
    </MemoryRouter>,
  );

  const statusRegion = container.querySelector<HTMLElement>(
    'p.preferences-status[role="status"][aria-live="polite"]',
  );
  expect(statusRegion).not.toBeNull();

  const firstRemove = await screen.findByRole('button', {
    name: 'Remove Fictivol alpha from favorites',
  });
  await user.click(firstRemove);
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Cancel',
    }),
  );
  expect(firstRemove).toHaveFocus();
  expect(statusRegion).toHaveTextContent('');

  // First removal succeeds, populating the live region and moving focus to Placebex alpha.
  await confirmRemovalInDialog(user, 'Fictivol alpha');
  const secondRemove = screen.getByRole('button', {
    name: 'Remove Placebex alpha from favorites',
  });
  expect(secondRemove).toHaveFocus();
  expect(statusRegion).toHaveTextContent(
    'Removed Fictivol alpha from favorites.',
  );

  // Second removal fails: focus stays on Placebex alpha's Remove button, alert is shown, and stale status is cleared.
  shouldFail = true;
  await confirmRemovalInDialog(user, 'Placebex alpha');
  expect(secondRemove).toHaveFocus();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Favorite could not be removed. Your previous state is unchanged.',
  );
  expect(statusRegion).toHaveTextContent('');
});

function mutableDataset(initial: DatasetUpdateState) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => current,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setState(next: DatasetUpdateState) {
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

it('preserves fresher generation entries and avoids false empty-state announcement when removal resolves after a generation switch', async () => {
  const user = userEvent.setup();
  const nextGeneration: LocalDatasetGeneration = {
    ...generation,
    generationId: 'generation-favorites-next',
    version: 'synthetic-favorites-next',
  };
  const datasetSource = mutableDataset(ready);
  const firstGenItems = [
    favorite('SP-FICTIVOL', 'Fictivol alpha', 'available'),
  ];
  const secondGenItems = [
    favorite('SP-FICTIVOL', 'Fictivol alpha', 'available'),
    favorite(
      'SP-PLACEBEX',
      'Placebex beta',
      'removed',
      '2026-10-05T08:00:00.000Z',
    ),
  ];
  let resolveRemove: (() => void) | undefined;
  const removeFavorite = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        resolveRemove = resolve;
      }),
  );
  const listFavorites = vi.fn(async () =>
    datasetSource.getState().status === 'ready' &&
    'generation' in datasetSource.getState() &&
    (datasetSource.getState() as { generation: LocalDatasetGeneration })
      .generation.generationId === nextGeneration.generationId
      ? secondGenItems
      : firstGenItems,
  );

  const { container } = render(
    <MemoryRouter>
      <FavoritesPage
        dataset={datasetSource}
        preferences={preferences({ listFavorites, removeFavorite })}
      />
    </MemoryRouter>,
  );

  const statusRegion = container.querySelector<HTMLElement>(
    'p.preferences-status[role="status"][aria-live="polite"]',
  );
  expect(
    await screen.findByRole('button', {
      name: 'Remove Fictivol alpha from favorites',
    }),
  ).toBeVisible();

  await confirmRemovalInDialog(user, 'Fictivol alpha');
  expect(removeFavorite).toHaveBeenCalledWith(productId('SP-FICTIVOL'));

  act(() => {
    datasetSource.setState({ status: 'ready', generation: nextGeneration });
  });
  expect(await screen.findByText('Removed on 2026-10-05.')).toBeVisible();

  await act(async () => {
    resolveRemove?.();
  });

  expect(
    screen.queryByRole('button', {
      name: 'Remove Fictivol alpha from favorites',
    }),
  ).not.toBeInTheDocument();
  expect(screen.getByText('Placebex beta')).toBeVisible();
  expect(screen.getByText('No longer in the active dataset.')).toBeVisible();
  expect(screen.getByText('Removed on 2026-10-05.')).toBeVisible();
  expect(screen.queryByText('No favorites yet.')).not.toBeInTheDocument();
  expect(statusRegion).toHaveTextContent(
    'Removed Fictivol alpha from favorites.',
  );
  expect(statusRegion).not.toHaveTextContent('No favorites remaining.');
});

it('disambiguates colliding commercial names with product ID metadata and unique accessible labels', async () => {
  const user = userEvent.setup();
  const first = favorite('SP-COLLIDE-A', 'Fictivol', 'available');
  const second = favorite('SP-COLLIDE-B', 'Fictivol', 'available');
  const firstPath = medicationPath(first.productId);
  const secondPath = medicationPath(second.productId);
  const firstSuffix = firstPath.slice(-8);
  const secondSuffix = secondPath.slice(-8);
  const removeFavorite = vi.fn(async () => undefined);

  const { container } = render(
    <MemoryRouter>
      <FavoritesPage
        dataset={dataset(ready)}
        preferences={preferences({
          listFavorites: async () => [first, second],
          removeFavorite,
        })}
      />
    </MemoryRouter>,
  );

  const firstLink = await screen.findByRole('link', {
    name: `Fictivol (ID ${firstSuffix})`,
  });
  const secondLink = screen.getByRole('link', {
    name: `Fictivol (ID ${secondSuffix})`,
  });
  expect(firstLink).toHaveAttribute('href', firstPath);
  expect(secondLink).toHaveAttribute('href', secondPath);
  expect(firstLink).toHaveAttribute('tabindex', '0');
  expect(secondLink).toHaveAttribute('tabindex', '0');

  expect(
    screen.getByText(`Product ID: …${firstSuffix} · Saved 2026-10-01`),
  ).toBeVisible();
  expect(
    screen.getByText(`Product ID: …${secondSuffix} · Saved 2026-10-01`),
  ).toBeVisible();

  // Authorization disclaimer appears once at page level, not repeated per row.
  expect(
    screen.getAllByText(
      'Listed in this dataset. Authorization is not verified here.',
    ),
  ).toHaveLength(1);

  const firstRemove = screen.getByRole('button', {
    name: `Remove Fictivol (ID ${firstSuffix}) from favorites`,
  });
  expect(
    screen.getByRole('button', {
      name: `Remove Fictivol (ID ${secondSuffix}) from favorites`,
    }),
  ).toBeVisible();

  await user.click(firstRemove);
  const dialog = screen.getByRole('alertdialog', { name: 'Remove favorite?' });
  expect(dialog).toHaveTextContent(
    `Remove Fictivol (ID ${firstSuffix}) from this browser's favorites?`,
  );
  await user.click(
    within(dialog).getByRole('button', { name: 'Remove favorite' }),
  );
  expect(removeFavorite).toHaveBeenCalledWith(first.productId);
  const statusRegion = container.querySelector<HTMLElement>(
    'p.preferences-status[role="status"][aria-live="polite"]',
  );
  expect(statusRegion).toHaveTextContent(
    `Removed Fictivol (ID ${firstSuffix}) from favorites.`,
  );
});

it('offers a neutral catalogue search for removed favorites without remapping product IDs', async () => {
  renderPage([
    favorite(
      'SP-REMOVED',
      'Placebex 500 mg',
      'removed',
      '2026-10-03T12:45:00.000Z',
    ),
  ]);

  expect(await screen.findByText('Removed on 2026-10-03.')).toBeVisible();
  const searchLink = screen.getByRole('link', {
    name: 'Search catalogue',
  });
  expect(searchLink).toHaveAttribute('href', '/search?q=Placebex%20500%20mg');
  expect(searchLink).toHaveAttribute('tabindex', '0');
  expect(
    screen.queryByText(
      'Listed in this dataset. Authorization is not verified here.',
    ),
  ).not.toBeInTheDocument();
});

it('distinguishes same-name favorites even when their short route suffixes match', async () => {
  const first = favorite('SP-FIRST-SAME-SUFFIX', 'Fictivol', 'available');
  const second = favorite('SP-OTHER-SAME-SUFFIX', 'Fictivol', 'available');
  expect(medicationPath(first.productId).slice(-8)).toBe(
    medicationPath(second.productId).slice(-8),
  );
  renderPage([first, second]);

  const links = await screen.findAllByRole('link', { name: /^Fictivol \(ID / });
  expect(links).toHaveLength(2);
  expect(links[0]?.getAttribute('aria-label')).not.toBe(
    links[1]?.getAttribute('aria-label'),
  );
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    medicationPath(first.productId),
    medicationPath(second.productId),
  ]);
});
