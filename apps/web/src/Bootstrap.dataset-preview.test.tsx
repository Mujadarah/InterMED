// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { Bootstrap } from './Bootstrap';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('keeps the normal build free of dataset controls even with public endpoint config', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(
    <MemoryRouter initialEntries={['/status']}>
      <Bootstrap
        env={{
          VITE_PUBLISHED_DATASETS_ENDPOINT: 'https://example.test/v1',
          VITE_APPWRITE_PROJECT_ID: 'test-project',
          VITE_APPWRITE_PUBLISHED_BUCKET_ID: 'test-bucket',
        }}
      />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole('heading', { name: 'Local medication dataset' }),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Download dataset' })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('activates only a fictional fixture on explicit action and makes no network requests', async () => {
  vi.stubEnv('MODE', 'dataset-preview');
  vi.stubGlobal('crypto', webcrypto);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  render(
    <MemoryRouter initialEntries={['/status']}>
      <Bootstrap env={{}} />
    </MemoryRouter>,
  );

  const load = await screen.findByRole('button', { name: 'Download dataset' });
  expect(screen.getByTestId('dataset-section')).toHaveAttribute(
    'data-dataset-state',
    'never-downloaded',
  );
  expect(
    screen.queryByText('Synthetic development data — not for clinical use.'),
  ).toBeNull();
  await userEvent.setup().click(load);
  expect(
    await screen.findByText(
      'Synthetic development data — not for clinical use.',
    ),
  ).toBeVisible();
  expect(screen.getByTestId('dataset-section')).toHaveAttribute(
    'data-dataset-state',
    'ready',
  );
  expect(fetch).not.toHaveBeenCalled();
});
