// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  DatasetStateSource,
  DatasetUpdateState,
  LocalDatasetGeneration,
} from '@intermed/domain';
import { presentField } from '@intermed/domain';
import { product as makeProduct } from '../../../../tests/domain/builders';
import { unavailableInteractionCheck } from '../application/interactions';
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
const appGeneration: LocalDatasetGeneration = {
  generationId: 'generation-app-test',
  dataset: 'synthetic-medication-catalogue',
  version: 'synthetic-app-test',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: [],
  publishedAt: null,
  importedAt: '2026-10-01T00:00:00Z',
  downloadedAt: '2026-10-02T00:00:00Z',
  checksum: 'synthetic-app-checksum',
  coverage: 'Synthetic fixture only.',
  recordCounts: { products: 1 },
  synthetic: true,
};
const appDatasetState: DatasetUpdateState = {
  status: 'ready',
  generation: appGeneration,
};
const appDataset: DatasetStateSource = {
  getState: () => appDatasetState,
  subscribe: () => () => {},
};
const appProduct = makeProduct('SP-APP-TEST', 'Fictivol app test', {
  strengthText: presentField('250 fictional units'),
});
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
  interactions: unavailableInteractionCheck,
};

it('labels the shell as development and keeps clinical capabilities unavailable', () => {
  render(
    <MemoryRouter>
      <App services={services} />
    </MemoryRouter>,
  );
  expect(screen.getByText('Development · Not for clinical use')).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'A foundation for InterMED' }),
  ).toBeVisible();
  expect(screen.getByText('Synthetic contributor mode')).toBeVisible();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

it('navigates to limitations using an accessible link', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <App services={services} />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('link', { name: 'Development status' }));
  expect(
    await screen.findByRole('heading', { name: 'Development status' }),
  ).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'Development status' }),
  ).toHaveFocus();
  expect(
    screen.getByText(
      /Local medication search uses only an active dataset stored in this browser/,
    ),
  ).toBeVisible();
});

it('offers a recovery link for an unknown route', () => {
  render(
    <MemoryRouter initialEntries={['/unknown']}>
      <App services={services} />
    </MemoryRouter>,
  );
  expect(
    screen.getByRole('heading', { name: 'Page unavailable' }),
  ).toBeVisible();
  expect(
    screen.getByRole('link', { name: 'Return to overview' }),
  ).toHaveAttribute('href', '/');
});

it('registers the medication search route in navigation', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <App services={services} />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('link', { name: 'Medication search' }));
  expect(
    await screen.findByRole('heading', { name: 'Local medication search' }),
  ).toBeVisible();
  expect(screen.getByRole('searchbox')).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Dataset status' })).toHaveAttribute(
    'href',
    '/status',
  );
});

it('registers calculators as a route in navigation', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <App services={services} />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('link', { name: 'Calculators' }));
  expect(
    await screen.findByRole('heading', { name: 'Calculators' }),
  ).toBeVisible();
  expect(
    screen.getByText('Development preview — not for clinical use.'),
  ).toBeVisible();
});

it('registers interactions in navigation and focuses its heading after the lazy chunk loads', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <App services={services} />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('link', { name: 'Interactions' }));
  const heading = await screen.findByRole('heading', {
    name: 'Drug interaction checker',
  });
  expect(heading).toBeVisible();
  await waitFor(() => expect(heading).toHaveFocus());
  expect(
    screen.getByText(
      /Nonclinical development provider: results are synthetic and must not guide patient care/,
    ),
  ).toBeVisible();
});

it('registers favorites as a route in navigation', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <App services={services} />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('link', { name: 'Favorites' }));
  expect(screen.getByRole('heading', { name: 'Favorites' })).toHaveFocus();
  expect(await screen.findByText('No favorites yet.')).toBeVisible();
});

it('focuses the search heading once the lazy route chunk renders', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <App services={services} />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('link', { name: 'Medication search' }));

  // The chunk resolves after the App pathname effect has already run, so the
  // heading takes focus when it appears rather than when the route changes.
  expect(
    await screen.findByRole('heading', { name: 'Local medication search' }),
  ).toHaveFocus();
});

it('keeps focus where a user moved it while a lazy route was loading', async () => {
  const search = vi.fn(async () => ({
    generationId: appGeneration.generationId,
    results: [
      {
        record: {
          product: appProduct,
          ingredientNames: ['Fictivolinum'],
          atcCodes: ['SYN-APP'],
          dosageFormName: 'fictional tablet',
          manufacturerNames: ['Fictional Works'],
        },
        rank: 'exact' as const,
      },
    ],
    total: 1,
    truncated: false,
    indexedProductCount: 1,
    indexDurationMilliseconds: 0,
    searchDurationMilliseconds: 0,
  }));
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/search?q=fictivol']}>
      <App
        services={{
          ...services,
          dataset: appDataset,
          medicationSearch: { search },
          medicationDetail: { productDetail: vi.fn(async () => null) },
        }}
      />
    </MemoryRouter>,
  );
  const candidate = await screen.findByRole('link', {
    name: /Open Fictivol app test/,
  });
  // The user moves focus away while the detail chunk is still loading.
  await user.click(candidate);
  const statusLink = screen.getByRole('link', { name: 'Development status' });
  act(() => statusLink.focus());
  expect(statusLink).toHaveFocus();

  // The detail heading appears and must not steal that focus back.
  expect(
    await screen.findByRole('heading', { name: 'Product not found' }),
  ).toBeVisible();
  expect(statusLink).toHaveFocus();
});

it('opens a local candidate, restores its search query, and focuses the detail heading', async () => {
  const search = vi.fn(async () => ({
    generationId: appGeneration.generationId,
    results: [
      {
        record: {
          product: appProduct,
          ingredientNames: ['Fictivolinum'],
          atcCodes: ['SYN-APP'],
          dosageFormName: 'fictional tablet',
          manufacturerNames: ['Fictional Works'],
        },
        rank: 'exact' as const,
      },
    ],
    total: 1,
    truncated: false,
    indexedProductCount: 1,
    indexDurationMilliseconds: 0,
    searchDurationMilliseconds: 0,
  }));
  const productDetail = vi.fn(async () => null);
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/search?q=fictivol']}>
      <App
        services={{
          ...services,
          dataset: appDataset,
          medicationSearch: { search },
          medicationDetail: { productDetail },
        }}
      />
    </MemoryRouter>,
  );
  expect(await screen.findByRole('searchbox')).toHaveValue('fictivol');
  const candidate = await screen.findByRole('link', {
    name: /Open Fictivol app test/,
  });
  await user.click(candidate);

  // Wait for the focus itself, not only for the heading: the focus lands in an
  // effect that runs after the settled heading commits, so waiting for the
  // heading alone races the focus. This still fails if focus never arrives.
  await waitFor(() =>
    expect(
      screen.getByRole('heading', { name: 'Product not found' }),
    ).toHaveFocus(),
  );
  expect(productDetail).toHaveBeenCalledWith(appProduct.id);
  expect(
    screen.getByRole('link', { name: 'Back to results for fictivol' }),
  ).toHaveAttribute('href', '/search?q=fictivol');
  expect(search).toHaveBeenCalledWith('fictivol', expect.any(AbortSignal));
});

it.each([
  ['/', 'Overview · InterMED · Development'],
  ['/status', 'Development status · InterMED · Development'],
  ['/search?q=fictivol', 'Medication search · InterMED · Development'],
  ['/favorites', 'Favorites · InterMED · Development'],
  ['/calculators', 'Calculators · InterMED · Development'],
  ['/unknown', 'Page unavailable · InterMED · Development'],
])(
  'sets a unique descriptive document.title on initial load of %s',
  async (initialEntry, expectedTitle) => {
    render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <App services={services} />
      </MemoryRouter>,
    );
    expect(document.title).toBe(expectedTitle);
    expect(document.title).not.toContain('fictivol');
  },
);

it('updates document.title across client navigation and medication detail resolution', async () => {
  const user = userEvent.setup();
  let resolveDetail:
    | ((
        value: Awaited<
          ReturnType<typeof services.medicationDetail.productDetail>
        >,
      ) => void)
    | undefined;
  const productDetail = vi.fn(
    () =>
      new Promise<
        Awaited<ReturnType<typeof services.medicationDetail.productDetail>>
      >((resolve) => {
        resolveDetail = resolve;
      }),
  );
  const search = vi.fn(async () => ({
    generationId: appGeneration.generationId,
    results: [
      {
        record: {
          product: appProduct,
          ingredientNames: ['Fictivolinum'],
          atcCodes: ['SYN-APP'],
          dosageFormName: 'fictional tablet',
          manufacturerNames: ['Fictional Works'],
        },
        rank: 'exact' as const,
      },
    ],
    total: 1,
    truncated: false,
    indexedProductCount: 1,
    indexDurationMilliseconds: 0,
    searchDurationMilliseconds: 0,
  }));

  render(
    <MemoryRouter initialEntries={['/']}>
      <App
        services={{
          ...services,
          dataset: appDataset,
          medicationSearch: { search },
          medicationDetail: { productDetail },
        }}
      />
    </MemoryRouter>,
  );

  expect(document.title).toBe('Overview · InterMED · Development');

  await user.click(screen.getByRole('link', { name: 'Development status' }));
  expect(document.title).toBe('Development status · InterMED · Development');

  await user.click(screen.getByRole('link', { name: 'Favorites' }));
  expect(document.title).toBe('Favorites · InterMED · Development');

  await user.click(screen.getByRole('link', { name: 'Calculators' }));
  expect(document.title).toBe('Calculators · InterMED · Development');

  await user.click(screen.getByRole('link', { name: 'Medication search' }));
  expect(document.title).toBe('Medication search · InterMED · Development');

  const input = await screen.findByRole('searchbox');
  await user.type(input, 'fictivol');
  const candidate = await screen.findByRole('link', {
    name: /Open Fictivol app test/,
  });
  await user.click(candidate);

  await waitFor(() =>
    expect(document.title).toBe(
      'Loading medication detail · InterMED · Development',
    ),
  );
  expect(document.title).not.toContain(appProduct.id);

  act(() => resolveDetail?.(null));
  await waitFor(() =>
    expect(document.title).toBe('Product not found · InterMED · Development'),
  );
});
