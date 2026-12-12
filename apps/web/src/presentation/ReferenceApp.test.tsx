// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import type { DatasetStateSource, DatasetUpdateState } from '@intermed/domain';
import type { PreferencesService } from '../application/preferences';
import { ReferenceApp } from './ReferenceApp';

afterEach(cleanup);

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
  clearAllLocalData: async () => ({ status: 'cleared' }),
};
const services = {
  info: {
    label: 'Contributor mock mode',
    referenceData: 'unavailable' as const,
  },
  runtimeMode: 'mock' as const,
  releaseProfile: 'reference' as const,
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

describe('ReferenceApp (non-device reference profile)', () => {
  it('renders only library-retrieval routes and omits calculators from navigation', () => {
    render(
      <MemoryRouter>
        <ReferenceApp services={services} />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: 'InterMED Medication Reference' }),
    ).toBeVisible();
    expect(
      screen.getByText('Medication reference library · Not a medical device'),
    ).toBeVisible();
    expect(
      screen.queryByRole('link', { name: /calculators/i }),
    ).not.toBeInTheDocument();
  });

  it('treats /calculators as an unavailable route in the reference profile', () => {
    render(
      <MemoryRouter initialEntries={['/calculators']}>
        <ReferenceApp services={services} />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { name: 'Page unavailable' }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Return to overview' }),
    ).toHaveAttribute('href', '/');
  });

  it('omits calculator and interaction diagnostics on /status', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ReferenceApp services={services} />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('link', { name: 'Library status' }));
    expect(
      await screen.findByRole('heading', { name: 'Library status' }),
    ).toBeVisible();
    const region = await screen.findByRole('region', { name: 'Diagnostics' });
    const report = region.querySelector('pre.diagnostics-report');
    expect(report).toBeInstanceOf(HTMLPreElement);
    expect(report).toHaveTextContent('Release profile: reference');
    expect(report).not.toHaveTextContent(/Calculator|Interaction provider/i);
  });

  it('passes copy audit confirming zero diagnostic, therapeutic, or clinical decision-support claims across all reference routes', async () => {
    const forbiddenClaims = [
      /clinical decision[\s-]support/i,
      /clinical guidance/i,
      /diagnostic recommendation/i,
      /therapeutic recommendation/i,
      /dose recommendation/i,
      /prescribing support/i,
      /open development calculators/i,
    ];
    for (const route of ['/', '/status', '/favorites', '/unknown']) {
      cleanup();
      const { container } = render(
        <MemoryRouter initialEntries={[route]}>
          <ReferenceApp services={services} />
        </MemoryRouter>,
      );
      const text = container.textContent ?? '';
      for (const pattern of forbiddenClaims) {
        expect(
          text,
          `Route ${route} matched forbidden claim ${pattern}`,
        ).not.toMatch(pattern);
      }
    }
  });
});
