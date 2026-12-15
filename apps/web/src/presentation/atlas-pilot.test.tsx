// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { LocalDatasetGeneration } from '@intermed/domain';
import { MedicationSearchPage } from './MedicationSearchPage';
import { unavailablePreferencesService } from '../application/preferences';

vi.mock('./atlas-pilot', () => ({ atlasPilot: true }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const atlasGeneration: LocalDatasetGeneration = {
  generationId: 'dv\u001fsource.synthetic\u001fatlas-v1',
  dataset: 'synthetic-medication-catalogue',
  version: 'synthetic-atlas-v1',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: ['ds\u001fintermed\u001fsource.synthetic'],
  publishedAt: '2026-10-01T00:00:00.000Z',
  importedAt: '2026-10-01T12:00:00Z',
  downloadedAt: '2026-10-02T07:30:00.000Z',
  checksum: 'SYNTHETIC-CHECKSUM-NOT-A-REAL-DIGEST',
  coverage: 'Synthetic development fixture. Not for clinical use.',
  recordCounts: { products: 1 },
  synthetic: true,
};

it('renders the Romanian Atlas search without changing download availability', () => {
  const state = { status: 'never-downloaded' } as const;
  render(
    <MemoryRouter>
      <MedicationSearchPage
        dataset={{
          getState: () => state,
          subscribe: () => () => {},
        }}
        search={{ search: vi.fn() }}
        preferences={unavailablePreferencesService}
      />
    </MemoryRouter>,
  );
  expect(screen.getByRole('heading', { name: 'Medicamente' })).toHaveAttribute(
    'lang',
    'ro',
  );
  const label = screen.getByText('Caută în index: denumire, DCI sau CIM', {
    selector: 'label',
  });
  expect(label).toHaveAttribute('lang', 'ro');
  expect(document.documentElement).not.toHaveAttribute('lang', 'ro');
  expect(
    screen.getByRole('searchbox', { name: /Caută în index/ }),
  ).toBeDisabled();
  expect(screen.getByTestId('medication-search-page')).toHaveClass(
    'atlas-pilot',
  );
});

it('distinguishes official source version and date from device download time and notes offline usability in Atlas UI', () => {
  vi.stubEnv('MODE', 'shell-test-anmdmr');
  const state = { status: 'ready', generation: atlasGeneration } as const;
  render(
    <MemoryRouter>
      <MedicationSearchPage
        dataset={{
          getState: () => state,
          subscribe: () => () => {},
        }}
        search={{ search: vi.fn() }}
        preferences={unavailablePreferencesService}
      />
    </MemoryRouter>,
  );
  expect(
    screen.getByText('Versiune sursă oficială').nextElementSibling,
  ).toHaveTextContent('synthetic-atlas-v1');
  expect(
    screen.getByText('Data sursei oficiale').nextElementSibling,
  ).toHaveTextContent('2026-10-01T00:00:00.000Z');
  expect(
    screen.getByText('Descărcat pe acest dispozitiv').nextElementSibling,
  ).toHaveTextContent(/2026-10-02T07:30:00\.000Z/);
  expect(
    screen.getByText('Disponibilitate offline').nextElementSibling,
  ).toHaveTextContent('Salvat pe acest dispozitiv — utilizabil offline');
});

it('shows an honest missing official source date in Atlas UI without inferring from download time', () => {
  vi.stubEnv('MODE', 'shell-test-anmdmr');
  const state = {
    status: 'ready',
    generation: { ...atlasGeneration, publishedAt: null },
  } as const;
  render(
    <MemoryRouter>
      <MedicationSearchPage
        dataset={{
          getState: () => state,
          subscribe: () => () => {},
        }}
        search={{ search: vi.fn() }}
        preferences={unavailablePreferencesService}
      />
    </MemoryRouter>,
  );
  const sourceDateValue = screen.getByText(
    'Data sursei oficiale',
  ).nextElementSibling;
  expect(sourceDateValue).toHaveTextContent('Nespecificată în sursă');
  expect(sourceDateValue).toHaveAttribute('lang', 'ro');
  expect(sourceDateValue).not.toHaveTextContent(atlasGeneration.downloadedAt);
  expect(sourceDateValue).not.toHaveTextContent(atlasGeneration.importedAt);
});
