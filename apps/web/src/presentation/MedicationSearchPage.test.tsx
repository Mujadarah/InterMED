// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, MemoryRouter, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  DatasetStateSource,
  DatasetUpdateState,
  LocalDatasetGeneration,
  MedicationSearchMatch,
  RecentSearchEntry,
} from '@intermed/domain';
import { presentField } from '@intermed/domain';
import { product as makeProduct } from '../../../../tests/domain/builders';
import type { DatasetUpdateService } from '../application/dataset-update';
import type {
  MedicationSearchResponse,
  MedicationSearchService,
} from '../application/medication-search';
import type { PreferencesService } from '../application/preferences';
import { MedicationSearchPage } from './MedicationSearchPage';
import { getSearchStatusMessage } from './search-status';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const generation: LocalDatasetGeneration = {
  generationId: 'generation-synthetic',
  dataset: 'synthetic-medication-catalogue',
  version: 'synthetic-test',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: [],
  publishedAt: null,
  importedAt: '2026-10-01T00:00:00Z',
  downloadedAt: '2026-10-02T07:30:00.000Z',
  checksum: 'synthetic-test-checksum',
  coverage: 'Synthetic fixture only.',
  recordCounts: { products: 2 },
  synthetic: true,
};

function dataset(state: DatasetUpdateState): DatasetStateSource {
  return { getState: () => state, subscribe: () => () => {} };
}

/** Renders the current router location search so tests can assert the URL. */
function LocationProbe() {
  return <div data-testid="location-search-probe">{useLocation().search}</div>;
}

/** Renders the current router pathname so tests can assert the route. */
function PathnameProbe() {
  return <div data-testid="location-path-probe">{useLocation().pathname}</div>;
}

function locationSearch(): string {
  return screen.getByTestId('location-search-probe').textContent ?? '';
}

function locationPath(): string {
  return screen.getByTestId('location-path-probe').textContent ?? '';
}

function candidate(
  key: string,
  overrides: Parameters<typeof makeProduct>[2] = {},
  ingredientNames: readonly string[] = ['Fictivolinum'],
): MedicationSearchMatch {
  return {
    record: {
      product: makeProduct(key, 'Fictivol', overrides),
      ingredientNames,
      atcCodes: ['SYN-SP-FICTIVOL'],
      dosageFormName: 'fictional tablet',
      manufacturerNames: ['Synthetica Laboratories'],
    },
    rank: 'exact',
  };
}

async function renderCandidateRows(matches: readonly MedicationSearchMatch[]) {
  vi.useFakeTimers();
  const search: MedicationSearchService = {
    search: vi.fn(async () => response(matches)),
  };
  renderPage({ status: 'ready', generation }, search);
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'fictivol' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  return Array.from(
    screen
      .getByRole('list', { name: 'Medication search results' })
      .querySelectorAll('li'),
  );
}

function response(
  results: readonly MedicationSearchMatch[],
  total = results.length,
  truncated = false,
): MedicationSearchResponse {
  return {
    generationId: generation.generationId,
    results,
    total,
    truncated,
    indexedProductCount: 2,
    indexDurationMilliseconds: 3.2,
    searchDurationMilliseconds: 0.6,
  };
}

function renderPage(
  state: DatasetUpdateState,
  service: MedicationSearchService = {
    search: async () => response([]),
  },
  preferences: PreferencesService = emptyPreferences(),
) {
  return render(
    <MemoryRouter initialEntries={['/search']}>
      <MedicationSearchPage
        dataset={dataset(state)}
        search={service}
        preferences={preferences}
      />
    </MemoryRouter>,
  );
}

function emptyPreferences(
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

const recentFictivol: RecentSearchEntry = {
  id: '2026-10-08T12:00:00.000Z#fictivol',
  query: 'fictivol',
  occurredAt: '2026-10-08T12:00:00.000Z',
  lastKnownDatasetVersionId: null,
};

it('offers recent searches only for an empty search with an active dataset', async () => {
  const user = userEvent.setup();
  const search: MedicationSearchService = {
    search: vi.fn(async () => response([candidate('SP-RECENT-FICTIVOL')])),
  };
  const preferences = emptyPreferences({
    listRecentSearches: async () => [recentFictivol],
  });
  renderPage({ status: 'ready', generation }, search, preferences);

  expect(
    await screen.findByRole('heading', { name: 'Recent searches' }),
  ).toBeVisible();
  await user.click(
    await screen.findByRole('button', { name: 'Search again for fictivol' }),
  );

  expect(
    await screen.findByRole('list', { name: 'Medication search results' }),
  ).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('fictivol');
  expect(
    screen.getByRole('heading', { name: 'Local medication search' }),
  ).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: 'Fictivol', level: 1 }),
  ).not.toBeInTheDocument();
  expect(search.search).toHaveBeenCalledWith(
    'fictivol',
    expect.any(AbortSignal),
  );
});

it('confirms clearing recent searches and shows the empty history', async () => {
  const user = userEvent.setup();
  let entries: readonly RecentSearchEntry[] = [recentFictivol];
  const clearRecentSearches = vi.fn(async () => {
    entries = [];
  });
  renderPage(
    { status: 'ready', generation },
    undefined,
    emptyPreferences({
      listRecentSearches: async () => entries,
      clearRecentSearches,
    }),
  );

  await screen.findByRole('button', { name: 'Search again for fictivol' });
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
  await user.click(screen.getByRole('button', { name: 'Clear searches' }));

  expect(clearRecentSearches).toHaveBeenCalledOnce();
  expect(await screen.findByText('No recent searches yet.')).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'Local medication search' }),
  ).toHaveFocus();
});

it('records a recent query only when a result is opened', async () => {
  vi.useFakeTimers();
  const match = candidate('SP-OPENED-RECENT');
  const recordOpenedSearch = vi.fn(async () => recentFictivol);
  const preferences = emptyPreferences({ recordOpenedSearch });
  renderPage(
    { status: 'ready', generation },
    { search: vi.fn(async () => response([match])) },
    preferences,
  );
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: '  fictivol  ' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  expect(recordOpenedSearch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: /Open Fictivol/ }));
  expect(recordOpenedSearch).toHaveBeenCalledWith(
    'fictivol',
    match.record.product.datasetVersionId,
  );
});

it('records an opened search exactly once for a mouse click', async () => {
  vi.useFakeTimers();
  const match = candidate('SP-OPENED-ONCE-CLICK');
  const recordOpenedSearch = vi.fn(async () => recentFictivol);
  renderPage(
    { status: 'ready', generation },
    { search: vi.fn(async () => response([match])) },
    emptyPreferences({ recordOpenedSearch }),
  );
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'fictivol' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  fireEvent.click(screen.getByRole('link', { name: /Open Fictivol/ }));
  expect(recordOpenedSearch).toHaveBeenCalledTimes(1);
  expect(recordOpenedSearch).toHaveBeenCalledWith(
    'fictivol',
    match.record.product.datasetVersionId,
  );
});

it('records an opened search exactly once when Enter activates a result', async () => {
  vi.useFakeTimers();
  window.history.replaceState({}, '', '/search');
  const replaceState = vi.spyOn(window.history, 'replaceState');
  const match = candidate('SP-OPENED-ONCE-ENTER');
  const recordOpenedSearch = vi.fn(async () => recentFictivol);
  render(
    <BrowserRouter>
      <PathnameProbe />
      <MedicationSearchPage
        dataset={dataset({ status: 'ready', generation })}
        search={{ search: vi.fn(async () => response([match])) }}
        preferences={emptyPreferences({ recordOpenedSearch })}
      />
    </BrowserRouter>,
  );

  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'fictivol' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(screen.getByRole('link', { name: /Open Fictivol/ })).toBeVisible();
  const writesBeforeActivate = replaceState.mock.calls.length;

  const link = screen.getByRole('link', { name: /Open Fictivol/ });
  // A focused link fires click after Enter: simulate both events in order.
  fireEvent.keyDown(link, { key: 'Enter' });
  fireEvent.click(link);

  expect(recordOpenedSearch).toHaveBeenCalledTimes(1);
  expect(recordOpenedSearch).toHaveBeenCalledWith(
    'fictivol',
    match.record.product.datasetVersionId,
  );
  expect(locationPath()).toMatch(/^\/medication\//);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(locationPath()).toMatch(/^\/medication\//);
  expect(replaceState).toHaveBeenCalledTimes(writesBeforeActivate);
});

it('does not read or show recents when no active dataset is ready', () => {
  const listRecentSearches = vi.fn(async () => [recentFictivol]);
  renderPage(
    { status: 'never-downloaded' },
    undefined,
    emptyPreferences({ listRecentSearches }),
  );

  expect(
    screen.queryByRole('heading', { name: 'Recent searches' }),
  ).not.toBeInTheDocument();
  expect(listRecentSearches).not.toHaveBeenCalled();
});

it('shows local provenance and keeps duplicate names distinct with complete source fields', async () => {
  vi.useFakeTimers();
  const matches = [
    candidate('SP-FICTIVOL-A', {
      strengthText: presentField('250 mg'),
      route: presentField('fictional route A'),
      authorizationStatus: presentField('not authorized in synthetic source'),
    }),
    candidate('SP-FICTIVOL-B', {
      strengthText: presentField('500 mg'),
      status: 'removed',
    }),
  ];
  const search: MedicationSearchService = {
    search: vi.fn(async () => response(matches)),
  };
  renderPage({ status: 'ready', generation }, search);

  const input = screen.getByRole('searchbox', { name: /local medication/i });
  expect(screen.getByText('synthetic-test')).toBeVisible();
  expect(screen.getByText(/2026-10-02T07:30:00\.000Z/)).toBeVisible();
  expect(
    screen.getByText('Synthetic development data — not for clinical use.'),
  ).toBeVisible();

  input.focus();
  fireEvent.change(input, { target: { value: 'fictivol' } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  const list = screen.getByRole('list', { name: 'Medication search results' });
  expect(list.querySelectorAll('li')).toHaveLength(2);
  expect(screen.getAllByRole('link', { name: /Open Fictivol/ })).toHaveLength(
    2,
  );
  expect(screen.getByText('250 mg')).toBeVisible();
  expect(screen.getByText('500 mg')).toBeVisible();
  expect(screen.getByText('fictional route A')).toBeVisible();
  expect(screen.getByText('not authorized in synthetic source')).toBeVisible();
  expect(screen.getByText('Removed from dataset')).toBeVisible();
  expect(screen.getAllByText('Not provided by source').length).toBeGreaterThan(
    0,
  );
  expect(screen.getAllByRole('status')[0]).toHaveTextContent(
    '2 medication candidates',
  );
  expect(input).toHaveFocus();
  expect(search.search).toHaveBeenCalledOnce();
  const density = screen.getByRole('button', { name: 'Compact results' });
  expect(density).toHaveAttribute('aria-pressed', 'false');
  expect(density).toHaveTextContent('Off');
  fireEvent.click(density);
  expect(density).toHaveAttribute('aria-pressed', 'true');
  expect(density).toHaveTextContent('On');
  expect(list).toHaveClass('search-result-list-compact');
  const links = screen.getAllByRole('link', { name: /Open Fictivol/ });
  expect(links[0]).toHaveAccessibleName(/250 mg/);
  expect(links[1]).toHaveAccessibleName(/500 mg/);
  expect(links.every((link) => link.parentElement?.tagName === 'H2')).toBe(
    true,
  );
  expect(screen.getByText('Removed from dataset')).toBeVisible();
  expect(search.search).toHaveBeenCalledOnce();
});

it('keeps the settled query in the URL for browser back', async () => {
  vi.useFakeTimers();
  const search: MedicationSearchService = {
    search: vi.fn(async () => response([candidate('SP-BACK-QUERY')])),
  };
  render(
    <MemoryRouter initialEntries={['/search']}>
      <LocationProbe />
      <MedicationSearchPage
        dataset={dataset({ status: 'ready', generation })}
        search={search}
        preferences={emptyPreferences()}
      />
    </MemoryRouter>,
  );

  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'fictivol' },
  });
  expect(locationSearch()).toBe('');

  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  expect(locationSearch()).toBe('?q=fictivol');
});

it('does not let a pending query URL update undo opening a result', async () => {
  vi.useFakeTimers();
  window.history.replaceState({}, '', '/search');
  const replaceState = vi.spyOn(window.history, 'replaceState');
  const search: MedicationSearchService = {
    search: vi.fn(async () => response([candidate('SP-PENDING-URL')])),
  };
  render(
    <BrowserRouter>
      <PathnameProbe />
      <MedicationSearchPage
        dataset={dataset({ status: 'ready', generation })}
        search={search}
        preferences={emptyPreferences({
          recordOpenedSearch: async () => recentFictivol,
        })}
      />
    </BrowserRouter>,
  );

  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'fictivol' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(screen.getByRole('link', { name: /Open Fictivol/ })).toBeVisible();
  const searchUrlWrites = replaceState.mock.calls.length;

  fireEvent.click(screen.getByRole('link', { name: /Open Fictivol/ }));
  expect(locationPath()).toMatch(/^\/medication\//);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(locationPath()).toMatch(/^\/medication\//);
  expect(replaceState).toHaveBeenCalledTimes(searchUrlWrites);
});

it('drops a pending query URL write when a result is opened', async () => {
  vi.useFakeTimers();
  // A real router: the search page stays mounted across the navigation, the
  // way it does while a lazily loaded route chunk is still arriving.
  window.history.replaceState({}, '', '/search');
  const replaceState = vi.spyOn(window.history, 'replaceState');
  const search: MedicationSearchService = {
    search: vi.fn(async () => response([candidate('SP-PENDING-URL')])),
  };
  render(
    <BrowserRouter>
      <PathnameProbe />
      <MedicationSearchPage
        dataset={dataset({ status: 'ready', generation })}
        search={search}
        preferences={emptyPreferences()}
      />
    </BrowserRouter>,
  );

  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'fictivol' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(screen.getByRole('link', { name: /Open Fictivol/ })).toBeVisible();
  // The settled write has already happened; nothing more may replace history.
  const settledWrites = replaceState.mock.calls.length;

  fireEvent.click(screen.getByRole('link', { name: /Open Fictivol/ }));
  expect(locationPath()).toMatch(/^\/medication\//);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(locationPath()).toMatch(/^\/medication\//);
  expect(replaceState).toHaveBeenCalledTimes(settledWrites);
});

it('removes the query from the URL when the input is cleared', async () => {
  vi.useFakeTimers();
  const search: MedicationSearchService = {
    search: vi.fn(async () => response([candidate('SP-CLEARED-QUERY')])),
  };
  render(
    <MemoryRouter initialEntries={['/search?q=fictivol']}>
      <LocationProbe />
      <MedicationSearchPage
        dataset={dataset({ status: 'ready', generation })}
        search={search}
        preferences={emptyPreferences()}
      />
    </MemoryRouter>,
  );
  const input = screen.getByRole('searchbox');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(locationSearch()).toBe('?q=fictivol');

  fireEvent.change(input, { target: { value: '' } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  expect(locationSearch()).toBe('');
});

it('visibly and accessibly distinguishes same-name tablets by active ingredient', async () => {
  const rows = await renderCandidateRows([
    candidate(
      'SP-FICTIVOL-INGREDIENT-A',
      { strengthText: presentField('250 mg') },
      ['Fictivolinum'],
    ),
    candidate(
      'SP-FICTIVOL-INGREDIENT-B',
      { strengthText: presentField('250 mg') },
      ['Placebexium'],
    ),
  ]);

  expect(rows).toHaveLength(2);
  expect(new Set(rows.map((row) => row.textContent)).size).toBe(2);
  const detailsLists = rows.map((row) =>
    row.querySelector('dl.search-result-details'),
  );
  expect(new Set(detailsLists.map((dl) => dl?.textContent)).size).toBe(2);
  expect(detailsLists[0]?.textContent).toContain('Active ingredient(s)');
  expect(detailsLists[0]?.textContent).toContain('Fictivolinum');
  expect(detailsLists[1]?.textContent).toContain('Active ingredient(s)');
  expect(detailsLists[1]?.textContent).toContain('Placebexium');
  expect(rows[0]?.querySelector('a')).toHaveAccessibleName(
    /Open Fictivol.*Fictivolinum/,
  );
  expect(rows[1]?.querySelector('a')).toHaveAccessibleName(
    /Open Fictivol.*Placebexium/,
  );
});

it('visibly and accessibly distinguishes same-name tablets by pack and CIM', async () => {
  const rows = await renderCandidateRows([
    candidate('SP-FICTIVOL-PACK-10', {
      strengthText: presentField('500 mg'),
      presentationOrPackDescription: presentField('10 tablets'),
      cim: presentField('CIM-10'),
    }),
    candidate('SP-FICTIVOL-PACK-100', {
      strengthText: presentField('500 mg'),
      presentationOrPackDescription: presentField('100 tablets'),
      cim: presentField('CIM-100'),
    }),
  ]);

  expect(rows).toHaveLength(2);
  expect(new Set(rows.map((row) => row.textContent)).size).toBe(2);
  const detailsLists = rows.map((row) =>
    row.querySelector('dl.search-result-details'),
  );
  expect(new Set(detailsLists.map((dl) => dl?.textContent)).size).toBe(2);
  expect(detailsLists[0]?.textContent).toContain('Pack/presentation');
  expect(detailsLists[0]?.textContent).toContain('10 tablets');
  expect(detailsLists[0]?.textContent).toContain('CIM');
  expect(detailsLists[0]?.textContent).toContain('CIM-10');
  expect(
    [...detailsLists[0]!.querySelectorAll('dt')]
      .slice(0, 5)
      .map((tag) => tag.textContent),
  ).toEqual([
    'Active ingredient(s)',
    'Strength',
    'Dosage form',
    'CIM',
    'Pack/presentation',
  ]);
  expect(detailsLists[1]?.textContent).toContain('Pack/presentation');
  expect(detailsLists[1]?.textContent).toContain('100 tablets');
  expect(detailsLists[1]?.textContent).toContain('CIM');
  expect(detailsLists[1]?.textContent).toContain('CIM-100');
  expect(rows[0]?.querySelector('a')).toHaveAccessibleName(
    /Open Fictivol.*CIM-10/,
  );
  expect(rows[1]?.querySelector('a')).toHaveAccessibleName(
    /Open Fictivol.*CIM-100/,
  );
});

it('adds source product ids to sibling details lists for fully colliding rows', async () => {
  const rows = await renderCandidateRows([
    candidate('SP-FICTIVOL-COLLISION-A'),
    candidate('SP-FICTIVOL-COLLISION-B'),
  ]);

  expect(rows).toHaveLength(2);
  expect(new Set(rows.map((row) => row.textContent)).size).toBe(2);
  const detailsLists = rows.map((row) =>
    row.querySelector('dl.search-result-details'),
  );
  expect(new Set(detailsLists.map((dl) => dl?.textContent)).size).toBe(2);
  expect(detailsLists[0]?.textContent).toContain('Source product ID');
  expect(detailsLists[0]?.textContent).toContain('SP-FICTIVOL-COLLISION-A');
  expect(detailsLists[1]?.textContent).toContain('Source product ID');
  expect(detailsLists[1]?.textContent).toContain('SP-FICTIVOL-COLLISION-B');
  expect(rows[0]?.querySelector('a')).toHaveAccessibleName(
    /Open Fictivol.*SP-FICTIVOL-COLLISION-A/,
  );
  expect(rows[1]?.querySelector('a')).toHaveAccessibleName(
    /Open Fictivol.*SP-FICTIVOL-COLLISION-B/,
  );
});

it('keeps both collision identifiers visible when compact rows otherwise match', async () => {
  const rows = await renderCandidateRows([
    candidate('SP-FICTIVOL-SHARED-A', {
      sourceProductId: 'SP-FICTIVOL-SHARED',
    }),
    candidate('SP-FICTIVOL-SHARED-B', {
      sourceProductId: 'SP-FICTIVOL-SHARED',
    }),
  ]);
  const toggle = screen.getByRole('button', { name: 'Compact results' });
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(rows).toHaveLength(2);
  for (const [index, row] of rows.entries()) {
    expect(within(row).getByText('Source product ID')).toBeVisible();
    expect(within(row).getByText('Product ID')).toBeVisible();
    const link = within(row).getByRole('link', { name: /Open Fictivol/ });
    expect(link).toHaveAccessibleName(/Source product ID: SP-FICTIVOL-SHARED/);
    const suffix = index === 0 ? 'A' : 'B';
    expect(link).toHaveAccessibleName(
      new RegExp(`Product ID: .*SP-FICTIVOL-SHARED-${suffix}`),
    );
  }
});

it('renders the result link inside a heading with the details list as a sibling', async () => {
  const rows = await renderCandidateRows([
    candidate('SP-FICTIVOL-SIBLING', {
      strengthText: presentField('250 mg'),
      cim: presentField('CIM-250'),
    }),
  ]);

  expect(rows).toHaveLength(1);
  const row = rows[0]!;
  const heading = row.querySelector('h2.search-result-name');
  const link = heading?.querySelector('a.search-result-link');
  const details = row.querySelector('dl.search-result-details');

  expect(heading).not.toBeNull();
  expect(link).not.toBeNull();
  expect(details).not.toBeNull();
  expect(link?.contains(details!)).toBe(false);
  expect(details?.parentElement).toBe(row);
  expect(link).toHaveAccessibleName('Open Fictivol');
  expect(link?.getAttribute('aria-label')).toBe('Open Fictivol');
  expect(link?.getAttribute('aria-label')).not.toContain(
    'Active ingredient(s)',
  );
  expect(link?.getAttribute('aria-label')).not.toContain('Strength');
  expect(link?.getAttribute('aria-label')).not.toContain('CIM');
});

it('announces a truncated result count and caps the rendered list at 50', async () => {
  vi.useFakeTimers();
  const matches = Array.from({ length: 50 }, (_, index) =>
    candidate(`SP-FICTIVOL-${index.toString().padStart(2, '0')}`),
  );
  const search: MedicationSearchService = {
    search: vi.fn(async () => response(matches, 73, true)),
  };
  renderPage({ status: 'ready', generation }, search);
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'fictivol' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  expect(
    screen.getByText('Showing 50 of 73 — refine your search.'),
  ).toBeVisible();
  expect(
    screen
      .getByRole('list', { name: 'Medication search results' })
      .querySelectorAll('li'),
  ).toHaveLength(50);
});

it('leaves an empty query local and reports a no-match result', async () => {
  vi.useFakeTimers();
  const search: MedicationSearchService = {
    search: vi.fn(async () => response([])),
  };
  renderPage({ status: 'ready', generation }, search);
  expect(screen.getAllByRole('status')[0]).toHaveTextContent(/Enter a name/);
  expect(screen.getAllByRole('status')[1]).toHaveTextContent(
    'Reading recent searches.',
  );
  expect(search.search).not.toHaveBeenCalled();

  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'nomatch' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(screen.getAllByRole('status')[0]).toHaveTextContent(
    'No medication products match this search.',
  );
  expect(screen.getAllByRole('status')[1]).toBeEmptyDOMElement();
});

it('cancels an older request and never renders its late response', async () => {
  vi.useFakeTimers();
  const olderCompletion: {
    finish?: (value: MedicationSearchResponse) => void;
  } = {};
  let olderSignal: AbortSignal | undefined;
  const newer = candidate('SP-NEWER');
  const olderResponse = new Promise<MedicationSearchResponse>((resolve) => {
    olderCompletion.finish = resolve;
  });
  const search: MedicationSearchService = {
    search: vi.fn((query, signal) => {
      if (query === 'old') {
        olderSignal = signal;
        return olderResponse;
      }
      return Promise.resolve(response([newer]));
    }),
  };
  renderPage({ status: 'ready', generation }, search);
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: 'old' } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  fireEvent.change(input, { target: { value: 'new' } });
  expect(olderSignal?.aborted).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
  expect(screen.getAllByRole('link', { name: /Open Fictivol/ })).toHaveLength(
    1,
  );

  await act(async () => {
    olderCompletion.finish?.(response([candidate('SP-OLDER')]));
  });
  expect(screen.getAllByRole('link', { name: /Open Fictivol/ })).toHaveLength(
    1,
  );
  expect(screen.getAllByRole('status')[0]).toHaveTextContent(
    '1 medication candidate',
  );
});

it('reports a search error without displaying or logging the query', async () => {
  vi.useFakeTimers();
  const search: MedicationSearchService = {
    search: vi.fn(async () => {
      throw new Error('synthetic read failure');
    }),
  };
  renderPage({ status: 'ready', generation }, search);
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'sensitive synthetic query' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  expect(screen.getByRole('alert')).toHaveTextContent(
    'Search is temporarily unavailable. Try again or check dataset status.',
  );
  expect(screen.getByRole('button', { name: 'Retry search' })).toBeVisible();
  expect(
    screen.queryByText('sensitive synthetic query'),
  ).not.toBeInTheDocument();
});

it('retries a failed local query when the user activates Retry search', async () => {
  vi.useFakeTimers();
  let attempts = 0;
  const search: MedicationSearchService = {
    search: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('synthetic read failure');
      return response([candidate('SP-RETRIED')]);
    },
  };
  renderPage({ status: 'ready', generation }, search);
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'fictivol' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  fireEvent.click(screen.getByRole('button', { name: 'Retry search' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  expect(attempts).toBe(2);
  expect(screen.getAllByRole('status')[0]).toHaveTextContent(
    '1 medication candidate',
  );
  expect(screen.getByRole('link', { name: /Open Fictivol/ })).toBeVisible();
});

const unavailableStates: readonly [string, DatasetUpdateState, RegExp][] = [
  ['opening', { status: 'opening' }, /Opening local medication data/],
  [
    'never-downloaded',
    { status: 'never-downloaded' },
    /No medication dataset has been downloaded/,
  ],
  [
    'checking',
    { status: 'checking', generation: null },
    /Checking for a dataset update/,
  ],
  [
    'update-available',
    {
      status: 'update-available',
      generation: null,
      candidate: {
        generationId: 'candidate-generation',
        version: 'synthetic-candidate',
        publishedAt: null,
      },
    },
    /newer dataset is available but is not downloaded/,
  ],
  [
    'downloading',
    {
      status: 'downloading',
      generation: null,
      candidate: {
        generationId: 'candidate-generation',
        version: 'synthetic-candidate',
        publishedAt: null,
      },
    },
    /dataset is downloading/,
  ],
  [
    'staging',
    {
      status: 'staging',
      generation: null,
      candidate: {
        generationId: 'candidate-generation',
        version: 'synthetic-candidate',
        publishedAt: null,
      },
    },
    /being prepared and is not active yet/,
  ],
  [
    'evicted',
    { status: 'evicted', generationId: 'generation-evicted' },
    /missing from this browser/,
  ],
  [
    'unsupported-schema',
    { status: 'unsupported-schema' },
    /written by a newer version of this app/,
  ],
  [
    'reload-required',
    { status: 'reload-required' },
    /Reload this tab to continue/,
  ],
  [
    'storage-unavailable',
    { status: 'storage-unavailable' },
    /does not expose a local database/,
  ],
  [
    'storage-restricted',
    { status: 'storage-restricted' },
    /restricts local storage/,
  ],
  [
    'update-failed',
    { status: 'update-failed', reason: 'bundle-unavailable', generation: null },
    /dataset update failed and no active copy is available/,
  ],
  [
    'storage-quota',
    { status: 'storage-quota', generation: null },
    /storage is full and no active copy is available/,
  ],
];

it.each(unavailableStates)(
  'builds a status message for the %s dataset state',
  (_name, state, expected) => {
    expect(
      getSearchStatusMessage({ datasetState: state, query: '', search: null }),
    ).toMatch(expected);
  },
);

it.each([
  [
    'ready',
    { status: 'ready', generation } satisfies DatasetUpdateState,
    'Enter a name, active ingredient, ATC code, CIM code, or manufacturer to search.',
  ],
  [
    'checking',
    { status: 'checking', generation } satisfies DatasetUpdateState,
    'Checking for a dataset update. The active local dataset remains available.',
  ],
  [
    'update-available',
    {
      status: 'update-available',
      generation,
      candidate: {
        generationId: 'candidate-generation',
        version: 'synthetic-next',
        publishedAt: null,
      },
    } satisfies DatasetUpdateState,
    'A newer dataset synthetic-next is available but is not downloaded. Search uses the currently active dataset.',
  ],
  [
    'downloading',
    {
      status: 'downloading',
      generation,
      candidate: {
        generationId: 'candidate-generation',
        version: 'synthetic-next',
        publishedAt: null,
      },
    } satisfies DatasetUpdateState,
    'A dataset update is downloading. Search uses the currently active dataset.',
  ],
  [
    'staging',
    {
      status: 'staging',
      generation,
      candidate: {
        generationId: 'candidate-generation',
        version: 'synthetic-next',
        publishedAt: null,
      },
    } satisfies DatasetUpdateState,
    'A dataset update is being prepared. Search uses the currently active dataset.',
  ],
  [
    'update-failed',
    {
      status: 'update-failed',
      reason: 'bundle-unavailable',
      generation,
    } satisfies DatasetUpdateState,
    'The dataset update failed. The previously active dataset remains available.',
  ],
  [
    'storage-quota',
    { status: 'storage-quota', generation } satisfies DatasetUpdateState,
    'Browser storage is full. The previously active dataset remains available.',
  ],
])(
  'builds a status message for an active generation during %s',
  (_name, state, expected) => {
    expect(
      getSearchStatusMessage({
        datasetState: state,
        query: '',
        search: null,
      }),
    ).toBe(expected);
  },
);

it('covers pending, error, empty, singular, plural, and truncated search status', () => {
  const ready: DatasetUpdateState = { status: 'ready', generation };
  expect(
    getSearchStatusMessage({
      datasetState: ready,
      query: 'fictivol',
      search: { status: 'pending' },
    }),
  ).toBe('Searching the active local medication dataset.');
  expect(
    getSearchStatusMessage({
      datasetState: ready,
      query: 'fictivol',
      search: { status: 'error' },
    }),
  ).toBe(
    'Search is temporarily unavailable. Try again or check dataset status.',
  );
  for (const [total, truncated, expected] of [
    [0, false, 'No medication products match this search.'],
    [1, false, '1 medication candidate found.'],
    [2, false, '2 medication candidates found.'],
    [73, true, 'Showing 50 of 73 — refine your search.'],
  ] as const) {
    expect(
      getSearchStatusMessage({
        datasetState: ready,
        query: 'fictivol',
        search: {
          status: 'success',
          response: response(
            Array.from({ length: Math.min(total, 50) }, (_, index) =>
              candidate(`SP-STATUS-${index}`),
            ),
            total,
            truncated,
          ),
        },
      }),
    ).toBe(expected);
  }
});

it.each(unavailableStates)(
  'explains the %s state and links to dataset status',
  (_name, state, message) => {
    const search: MedicationSearchService = {
      search: vi.fn(async () => response([])),
    };
    renderPage(state, search);
    expect(screen.getAllByRole('status')[0]).toHaveTextContent(message);
    expect(
      screen.getByRole('link', { name: 'Dataset status' }),
    ).toHaveAttribute('href', '/status');
    expect(search.search).not.toHaveBeenCalled();
  },
);

it('continues searching the active generation while an update is available', async () => {
  vi.useFakeTimers();
  const activeUpdate: DatasetUpdateState = {
    status: 'update-available',
    generation,
    candidate: {
      generationId: 'candidate-generation',
      version: 'synthetic-next',
      publishedAt: null,
    },
  };
  const search: MedicationSearchService = {
    search: vi.fn(async () => response([candidate('SP-ACTIVE')])),
  };
  renderPage(activeUpdate, search);
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'fictivol' },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  expect(search.search).toHaveBeenCalledOnce();
  expect(
    screen.getByText(/newer dataset synthetic-next is available/),
  ).toBeVisible();
  expect(screen.getAllByRole('link', { name: /Open Fictivol/ })).toHaveLength(
    1,
  );
});

it('advertises CIM code in the search label and displays results matched by CIM code', async () => {
  vi.useFakeTimers();
  const search: MedicationSearchService = {
    search: vi.fn(async (query: string) =>
      query.trim().toLowerCase().startsWith('fict-cim-0001')
        ? response([
            candidate('SP-CIM', { cim: presentField('FICT-CIM-0001') }),
          ])
        : response([]),
    ),
  };
  renderPage({ status: 'ready', generation }, search);

  const input = screen.getByRole('searchbox', {
    name: 'Search local medications by name, active ingredient, ATC code, CIM code, or manufacturer',
  });
  expect(input).toBeVisible();

  fireEvent.change(input, { target: { value: 'FICT-CIM-0001' } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  expect(search.search).toHaveBeenCalledWith(
    'FICT-CIM-0001',
    expect.any(AbortSignal),
  );
  expect(screen.getAllByRole('status')[0]).toHaveTextContent(
    '1 medication candidate found.',
  );
  const link = screen.getByRole('link', { name: /Open Fictivol/ });
  expect(link).toBeVisible();
  expect(link.closest('li')).toHaveTextContent('FICT-CIM-0001');
});

function mockDatasetUpdates(
  overrides: Partial<DatasetUpdateService> = {},
): DatasetUpdateService {
  return {
    available: true,
    checkForUpdate: vi.fn(async (): Promise<DatasetUpdateState> => ({
      status: 'ready',
      generation,
    })),
    downloadAndActivate: vi.fn(async (): Promise<DatasetUpdateState> => ({
      status: 'ready',
      generation,
    })),
    ...overrides,
  };
}

it.each([false, true])(
  'transfers inline download focus only if the user did not move it (moved: %s)',
  async (moved) => {
    const user = userEvent.setup();
    let state: DatasetUpdateState = { status: 'never-downloaded' };
    const listeners = new Set<() => void>();
    const reactiveDataset: DatasetStateSource = {
      getState: () => state,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    let finish!: (value: DatasetUpdateState) => void;
    const updates = mockDatasetUpdates({
      downloadAndActivate: vi.fn(
        () =>
          new Promise<DatasetUpdateState>((resolve) => {
            finish = resolve;
          }),
      ),
    });

    render(
      <MemoryRouter initialEntries={['/search']}>
        <button type="button">Other task</button>
        <MedicationSearchPage
          dataset={reactiveDataset}
          updates={updates}
          search={{ search: vi.fn(async () => response([])) }}
          preferences={emptyPreferences()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('searchbox')).toBeDisabled();
    const downloadButton = screen.getByRole('button', {
      name: 'Download dataset',
    });
    expect(downloadButton).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Dataset status' }),
    ).toHaveAttribute('href', '/status');

    await user.click(downloadButton);
    const otherTask = screen.getByRole('button', { name: 'Other task' });
    if (moved) otherTask.focus();
    await act(async () => {
      state = { status: 'ready', generation };
      for (const listener of listeners) listener();
      finish(state);
    });

    expect(updates.downloadAndActivate).toHaveBeenCalledOnce();
    const input = screen.getByRole('searchbox');
    expect(input).toBeEnabled();
    expect(moved ? otherTask : input).toHaveFocus();
  },
);

it('keeps focus on the recovery button through a failed download', async () => {
  const user = userEvent.setup();
  let state: DatasetUpdateState = { status: 'never-downloaded' };
  const listeners = new Set<() => void>();
  const updateState = (next: DatasetUpdateState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  let fail!: () => void;
  const updates = mockDatasetUpdates({
    downloadAndActivate: vi.fn(
      () =>
        new Promise<DatasetUpdateState>((resolve) => {
          fail = () => {
            const failed = {
              status: 'update-failed',
              reason: 'bundle-unavailable',
              generation: null,
            } as const;
            updateState(failed);
            resolve(failed);
          };
          updateState({ status: 'checking', generation: null });
        }),
    ),
  });
  render(
    <MemoryRouter initialEntries={['/search']}>
      <MedicationSearchPage
        dataset={{
          getState: () => state,
          subscribe: (listener) => {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
            };
          },
        }}
        updates={updates}
        search={{ search: vi.fn(async () => response([])) }}
        preferences={emptyPreferences()}
      />
    </MemoryRouter>,
  );

  const recovery = screen.getByRole('button', { name: 'Download dataset' });
  recovery.focus();
  await user.keyboard('{Enter}');
  expect(recovery).toHaveFocus();
  expect(recovery).toHaveAttribute('aria-disabled', 'true');
  await user.keyboard('{Enter}');
  expect(updates.downloadAndActivate).toHaveBeenCalledOnce();

  await act(async () => fail());
  const retry = screen.getByRole('button', { name: 'Retry download' });
  expect(retry).toBe(recovery);
  expect(retry).toHaveFocus();
  expect(retry).not.toHaveAttribute('aria-disabled', 'true');
});

it('shows Restore dataset when evicted and Retry download with alert on download failures', async () => {
  const user = userEvent.setup();
  const evictedUpdates = mockDatasetUpdates();
  const view = render(
    <MemoryRouter initialEntries={['/search']}>
      <MedicationSearchPage
        dataset={dataset({
          status: 'evicted',
          generationId: generation.generationId,
        })}
        updates={evictedUpdates}
        search={{ search: vi.fn(async () => response([])) }}
        preferences={emptyPreferences()}
      />
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: 'Restore dataset' }));
  expect(evictedUpdates.downloadAndActivate).toHaveBeenCalledOnce();
  view.unmount();

  for (const failedState of [
    {
      status: 'update-failed',
      reason: 'bundle-unavailable',
      generation: null,
    } as DatasetUpdateState,
    {
      status: 'storage-quota',
      generation: null,
    } as DatasetUpdateState,
  ]) {
    const retryUpdates = mockDatasetUpdates();
    const failedView = render(
      <MemoryRouter initialEntries={['/search']}>
        <MedicationSearchPage
          dataset={dataset(failedState)}
          updates={retryUpdates}
          search={{ search: vi.fn(async () => response([])) }}
          preferences={emptyPreferences()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Retry download' }));
    expect(retryUpdates.downloadAndActivate).toHaveBeenCalledOnce();
    failedView.unmount();
  }
});

it.each([
  [
    'storage-unavailable',
    { status: 'storage-unavailable' } as DatasetUpdateState,
  ],
  [
    'storage-restricted',
    { status: 'storage-restricted' } as DatasetUpdateState,
  ],
  [
    'unsupported-schema',
    { status: 'unsupported-schema' } as DatasetUpdateState,
  ],
] as const)(
  'hides inline download button on /search when storage is %s',
  (_label, state) => {
    render(
      <MemoryRouter initialEntries={['/search']}>
        <MedicationSearchPage
          dataset={dataset(state)}
          updates={mockDatasetUpdates()}
          search={{ search: vi.fn(async () => response([])) }}
          preferences={emptyPreferences()}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dataset status' })).toBeVisible();
  },
);

it('distinguishes InterMED publication date from device download time and notes offline usability on /search in hosted Shell Test', () => {
  vi.stubEnv('MODE', 'shell-test-anmdmr');
  try {
    renderPage(
      {
        status: 'ready',
        generation: {
          ...generation,
          publishedAt: '2026-10-01T00:00:00.000Z',
        },
      },
      { search: vi.fn(async () => response([])) },
    );
    expect(
      screen.getByText('Dataset version').nextElementSibling,
    ).toHaveTextContent(generation.version);
    expect(
      screen.getByText('InterMED published date').nextElementSibling,
    ).toHaveTextContent('2026-10-01T00:00:00.000Z');
    expect(
      screen.getByText('Downloaded on this device').nextElementSibling,
    ).toHaveTextContent(/2026-10-02T07:30:00\.000Z/);
    expect(
      screen.getByText('Offline availability').nextElementSibling,
    ).toHaveTextContent('Saved on this device — usable offline');
    expect(screen.queryByText(/official source/i)).not.toBeInTheDocument();
  } finally {
    vi.unstubAllEnvs();
  }
});

it('shows InterMED published date as unavailable on /search when publishedAt is null in hosted Shell Test', () => {
  vi.stubEnv('MODE', 'shell-test-anmdmr');
  try {
    renderPage(
      {
        status: 'update-failed',
        reason: 'bundle-unavailable',
        generation: { ...generation, publishedAt: null },
      },
      { search: vi.fn(async () => response([])) },
    );
    const publishedDateValue = screen.getByText(
      'InterMED published date',
    ).nextElementSibling;
    expect(publishedDateValue).toHaveTextContent('Not available');
    expect(publishedDateValue).not.toHaveTextContent(generation.downloadedAt);
    expect(publishedDateValue).not.toHaveTextContent(generation.importedAt);
    expect(screen.queryByText(/official source/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /The catalogue update failed\. The saved catalogue remains usable offline\./,
      ),
    ).toHaveAttribute('role', 'status');
    expect(screen.getByRole('alert')).toHaveTextContent(/usable offline/i);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('restores keyboard focus to the search input when replaying a recent search with Enter', async () => {
  const user = userEvent.setup();
  const search: MedicationSearchService = {
    search: vi.fn(async () => response([candidate('SP-REPLAY-FOCUS')])),
  };
  renderPage(
    { status: 'ready', generation },
    search,
    emptyPreferences({ listRecentSearches: async () => [recentFictivol] }),
  );

  const replayButton = await screen.findByRole('button', {
    name: 'Search again for fictivol',
  });
  replayButton.focus();
  expect(replayButton).toHaveFocus();

  await user.keyboard('{Enter}');

  const input = screen.getByRole('searchbox');
  expect(input).toHaveValue('fictivol');
  expect(input).toHaveFocus();
  expect(
    await screen.findByRole('list', { name: 'Medication search results' }),
  ).toBeVisible();
});

it('restores keyboard focus to the search input when activating Retry search with Enter', async () => {
  const user = userEvent.setup();
  let attempts = 0;
  const search: MedicationSearchService = {
    search: vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('synthetic read failure');
      return response([candidate('SP-RETRY-FOCUS')]);
    }),
  };
  renderPage({ status: 'ready', generation }, search);

  const input = screen.getByRole('searchbox');
  await user.type(input, 'fictivol');

  const retryButton = await screen.findByRole('button', {
    name: 'Retry search',
  });
  expect(retryButton.closest('[role="alert"]')).toHaveClass('search-error');
  retryButton.focus();
  expect(retryButton).toHaveFocus();

  await user.keyboard('{Enter}');

  expect(input).toHaveFocus();
  expect(
    await screen.findByRole('list', { name: 'Medication search results' }),
  ).toBeVisible();
  expect(attempts).toBe(2);
});

it('keeps the recent-search polite live region persistently mounted across loading, cleared, and active-query states', async () => {
  const user = userEvent.setup();
  let finishRecents!: (entries: readonly RecentSearchEntry[]) => void;
  let entries: readonly RecentSearchEntry[] = [recentFictivol];
  let callCount = 0;
  const preferences = emptyPreferences({
    listRecentSearches: vi.fn(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<readonly RecentSearchEntry[]>((resolve) => {
          finishRecents = resolve;
        });
      }
      return Promise.resolve(entries);
    }),
    clearRecentSearches: vi.fn(async () => {
      entries = [];
    }),
  });
  const { container } = renderPage(
    { status: 'ready', generation },
    { search: vi.fn(async () => response([candidate('SP-LIVE-REGION')])) },
    preferences,
  );

  const liveRegion = container.querySelector(
    'p.preferences-status[role="status"][aria-live="polite"]',
  );
  expect(liveRegion).not.toBeNull();
  expect(liveRegion?.closest('[aria-busy="true"]')).toBeNull();
  expect(liveRegion).toHaveTextContent('Reading recent searches.');

  await act(async () => {
    finishRecents([recentFictivol]);
  });
  expect(
    await screen.findByRole('button', { name: 'Search again for fictivol' }),
  ).toBeVisible();
  expect(
    container.querySelector(
      'p.preferences-status[role="status"][aria-live="polite"]',
    ),
  ).toBe(liveRegion);
  expect(liveRegion).toBeEmptyDOMElement();

  await user.click(
    screen.getByRole('button', { name: 'Clear recent searches' }),
  );
  await user.click(screen.getByRole('button', { name: 'Clear searches' }));
  expect(liveRegion).toHaveTextContent('Recent searches cleared.');

  await user.type(screen.getByRole('searchbox'), 'fictivol');
  expect(
    container.querySelector(
      'p.preferences-status[role="status"][aria-live="polite"]',
    ),
  ).toBe(liveRegion);
  expect(liveRegion).toBeEmptyDOMElement();
});

it('renders recent-search storage errors with the search-error alert class', async () => {
  renderPage(
    { status: 'ready', generation },
    undefined,
    emptyPreferences({
      listRecentSearches: vi.fn(async () => {
        throw new Error('synthetic storage read error');
      }),
    }),
  );

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveClass('search-error');
  expect(alert).toHaveTextContent(
    'Recent searches could not be read from this browser.',
  );
});
