// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  DatasetUpdateState,
  LocalCatalogueStore,
  LocalDatasetGeneration,
} from '@intermed/domain';
import type { ShellController } from '../application/shell';
import { Pilot } from './Pilot';

afterEach(cleanup);

const shell = {
  subscribe: () => () => {},
  getSnapshot: (() => {
    const snapshot = { availability: 'ready' };
    return () => snapshot;
  })(),
} as unknown as ShellController;

function fixture(initial: DatasetUpdateState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const openReader = vi.fn(async () => {
    if (state.status !== 'ready') return null;
    const generation = state.generation;
    const productDetail = async () => ({
      generation,
      product: {
        id: 'fictivol',
        commercialName: generation.version,
        strengthText: { status: 'missing' },
      },
      ingredients: [],
    });
    return {
      productIds: async () => ['fictivol'],
      productDetail,
      release: vi.fn(),
    };
  });
  const store = {
    open: async () => state,
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    openReader,
    openPinnedReader: openReader,
  } as unknown as LocalCatalogueStore;
  function setState(next: DatasetUpdateState) {
    state = next;
    for (const listener of listeners) listener();
  }
  return { store, setState };
}

function ready(version: string): DatasetUpdateState {
  return {
    status: 'ready',
    generation: {
      generationId: version,
      version,
      importedAt: '2026-01-01',
    } as LocalDatasetGeneration,
  };
}

it('replaces displayed rows after the store reports a different active generation', async () => {
  const { store, setState } = fixture(ready('Fictivol alpha'));
  render(<Pilot store={store} shell={shell} importFile={vi.fn()} />);
  expect(
    await screen.findByText('Fictivol alpha', { exact: true }),
  ).toBeVisible();
  act(() => setState(ready('Fictivol beta')));
  expect(
    await screen.findByText('Fictivol beta', { exact: true }),
  ).toBeVisible();
  expect(screen.queryByText('Fictivol alpha', { exact: true })).toBeNull();
});

it('tells the user when storage is blocked instead of suggesting a first import', async () => {
  const { store } = fixture({ status: 'storage-restricted' });
  render(<Pilot store={store} shell={shell} importFile={vi.fn()} />);
  expect(await screen.findByText(/Local storage is blocked/)).toBeVisible();
  expect(screen.getByLabelText('Import from Files')).toBeDisabled();
});
