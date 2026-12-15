// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { MedicationSearchPage } from './MedicationSearchPage';
import { unavailablePreferencesService } from '../application/preferences';

vi.mock('./atlas-pilot', () => ({ atlasPilot: true }));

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
