// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import {
  buildAppwriteContractState,
  dispatchAppwriteContractRequest,
  prepareAppwriteCatalogueVersion,
  type AppwriteContractState,
} from './dev/shell-test-catalogue-files';

function makeAppwriteFetch(
  getState: () => AppwriteContractState,
  requestedPaths: string[],
): typeof fetch {
  return vi.fn<typeof fetch>(async (input, init) => {
    const parsed = new URL(String(input), 'http://localhost');
    requestedPaths.push(parsed.pathname);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const matched = dispatchAppwriteContractRequest(
      {
        method: init?.method ?? 'GET',
        pathname: parsed.pathname,
        searchParams: parsed.searchParams,
        headers,
      },
      getState(),
    );
    if (!matched) return new Response('Not found', { status: 404 });
    return new Response(matched.body, {
      status: matched.status,
      headers: { 'Content-Type': matched.contentType },
    });
  });
}

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase('intermed-shell-test-catalogue');
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
});

it('downloads via Appwrite TablesDB + Storage on first online open, skips network offline, and activates a verified update on subsequent online run', async () => {
  vi.stubEnv('MODE', 'shell-test-catalogue');
  vi.stubGlobal('crypto', webcrypto);

  const v1 = await prepareAppwriteCatalogueVersion({
    label: 'shell-test-v1',
    publishedAt: '2026-01-01T00:00:00Z',
  });
  const v2 = await prepareAppwriteCatalogueVersion({
    label: 'shell-test-v2',
    publishedAt: '2026-01-02T00:00:00Z',
  });
  let state = buildAppwriteContractState([v1]);
  const requestedPaths: string[] = [];
  vi.stubGlobal(
    'fetch',
    makeAppwriteFetch(() => state, requestedPaths),
  );

  // 1. First online open: automatically fetches TablesDB versions, bundles, and Storage file.
  const { Bootstrap } = await import('./Bootstrap');
  render(
    <MemoryRouter initialEntries={['/status']}>
      <Bootstrap env={{}} />
    </MemoryRouter>,
  );

  await waitFor(() => {
    expect(screen.getByTestId('dataset-section')).toHaveAttribute(
      'data-dataset-state',
      'ready',
    );
  });
  expect(
    screen.getByText('Synthetic development data — not for clinical use.'),
  ).toBeVisible();
  expect(requestedPaths).toEqual([
    '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
    '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-bundles/rows',
    `/appwrite/v1/storage/buckets/published-datasets/files/${v1.fileId}/view`,
  ]);

  // 2. Offline reopen: zero fetch calls, persisted v1 stays ready.
  cleanup();
  vi.resetModules();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const offlineFetch = vi.fn<typeof fetch>(async () => {
    throw new TypeError('Offline');
  });
  vi.stubGlobal('fetch', offlineFetch);

  const { Bootstrap: OfflineBootstrap } = await import('./Bootstrap');
  render(
    <MemoryRouter initialEntries={['/status']}>
      <OfflineBootstrap env={{}} />
    </MemoryRouter>,
  );

  await waitFor(() => {
    expect(screen.getByTestId('dataset-section')).toHaveAttribute(
      'data-dataset-state',
      'ready',
    );
  });
  expect(offlineFetch).not.toHaveBeenCalled();

  // 3. Subsequent online run with v2 published: detects and activates v2 automatically.
  cleanup();
  vi.restoreAllMocks();
  vi.resetModules();
  state = buildAppwriteContractState([v1, v2]);
  const updatePaths: string[] = [];
  vi.stubGlobal(
    'fetch',
    makeAppwriteFetch(() => state, updatePaths),
  );

  const { Bootstrap: UpdatedBootstrap } = await import('./Bootstrap');
  render(
    <MemoryRouter initialEntries={['/status']}>
      <UpdatedBootstrap env={{}} />
    </MemoryRouter>,
  );

  await waitFor(() => {
    expect(screen.getByText(/synthetic-shell-test-v2/)).toBeVisible();
  });
  expect(updatePaths).toEqual([
    '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-versions/rows',
    '/appwrite/v1/tablesdb/intermed-datasets/tables/dataset-bundles/rows',
    `/appwrite/v1/storage/buckets/published-datasets/files/${v2.fileId}/view`,
  ]);
});

it('stays completely inert in default production mode without calling fetch', async () => {
  vi.stubEnv('MODE', 'production');
  const fetchSpy = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchSpy);

  const { Bootstrap } = await import('./Bootstrap');
  render(
    <MemoryRouter initialEntries={['/status']}>
      <Bootstrap env={{}} />
    </MemoryRouter>,
  );

  await waitFor(() => {
    expect(screen.getByTestId('dataset-section')).toHaveAttribute(
      'data-dataset-state',
      'never-downloaded',
    );
  });
  expect(fetchSpy).not.toHaveBeenCalled();
});
