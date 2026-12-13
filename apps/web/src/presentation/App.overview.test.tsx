// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it } from 'vitest';
import type { DatasetStateSource, DatasetUpdateState } from '@intermed/domain';
import type { PreferencesService } from '../application/preferences';
import { App } from './App';

afterEach(() => {
  cleanup();
  document.title = '';
});

const neverDownloaded: DatasetUpdateState = { status: 'never-downloaded' };
const dataset: DatasetStateSource = {
  getState: () => neverDownloaded,
  subscribe: () => () => {},
};

const preferences: PreferencesService = {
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
};

const services = {
  info: {
    label: 'Synthetic contributor mode',
    referenceData: 'unavailable' as const,
  },
  dataset,
  medicationSearch: {
    search: async () => ({
      generationId: null,
      results: [],
      total: 0,
      truncated: false,
      indexedProductCount: 0,
      indexDurationMilliseconds: 0,
      searchDurationMilliseconds: 0,
    }),
  },
  medicationDetail: {
    productDetail: async () => null,
  },
  preferences,
};

it('describes the current preview accurately without claiming a navigation shell only', () => {
  render(
    <MemoryRouter initialEntries={['/']}>
      <App services={services} />
    </MemoryRouter>,
  );

  const overview = screen.getByRole('region', {
    name: 'A foundation for InterMED',
  });

  expect(overview).not.toHaveTextContent(/navigation shell only/i);
  expect(overview).toHaveTextContent(
    /local browser-stored medication search and saved favorites/i,
  );
  expect(overview).toHaveTextContent(
    /no clinical reference data and must not guide patient care/i,
  );
  expect(overview).toHaveTextContent(/dataset already stored in this browser/i);
  expect(overview).toHaveTextContent(/clinical-preview build/i);
  expect(overview).toHaveTextContent(/no clinical guidance is provided/i);
  expect(
    within(overview).getByText('Synthetic contributor mode'),
  ).toBeVisible();
});

it('links to search, favorites, calculators, and limitations without raw line breaks', async () => {
  const user = userEvent.setup();
  const { container } = render(
    <MemoryRouter initialEntries={['/']}>
      <App services={services} />
    </MemoryRouter>,
  );

  const scopeNote = container.querySelector('.scope-note');
  expect(scopeNote).not.toBeNull();
  expect(scopeNote?.querySelectorAll('br')).toHaveLength(0);

  const scope = within(scopeNote as HTMLElement);
  expect(
    scope.getByRole('link', { name: 'Search local medication data' }),
  ).toHaveAttribute('href', '/search');
  expect(
    scope.getByRole('link', { name: 'View saved favorites' }),
  ).toHaveAttribute('href', '/favorites');
  expect(
    scope.getByRole('link', { name: 'Open development calculators' }),
  ).toHaveAttribute('href', '/calculators');
  expect(
    scope.getByRole('link', { name: 'Read current limitations' }),
  ).toHaveAttribute('href', '/status');

  await user.click(scope.getByRole('link', { name: 'View saved favorites' }));
  expect(
    await screen.findByRole('heading', { name: 'Favorites' }),
  ).toBeVisible();
});
