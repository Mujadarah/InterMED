// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { prepareShellTestCatalogueFiles } from './dev/shell-test-catalogue-files';

afterEach(async () => {
  cleanup();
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

it('automatically downloads and activates once over same-origin HTTP on a clean profile and skips network on reopen', async () => {
  vi.stubEnv('MODE', 'shell-test-catalogue');
  vi.stubGlobal('crypto', webcrypto);

  const files = await prepareShellTestCatalogueFiles('shell-test-v1');
  const requestedUrls: string[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    requestedUrls.push(url);
    if (url === '/shell-test-catalogue/manifest.json') {
      return new Response(files.manifestJson, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/shell-test-catalogue/descriptor.json') {
      return new Response(files.descriptorJson, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/shell-test-catalogue/bundle.json') {
      return new Response(files.bundleJson, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);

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
  expect(requestedUrls).toEqual([
    '/shell-test-catalogue/manifest.json',
    '/shell-test-catalogue/descriptor.json',
    '/shell-test-catalogue/bundle.json',
  ]);

  // Simulate reopening the app in a fresh module instance while offline:
  // IndexedDB already holds the ready generation, so zero HTTP requests run.
  cleanup();
  vi.resetModules();
  const offlineFetch = vi.fn<typeof fetch>(async () => {
    throw new TypeError('Offline');
  });
  vi.stubGlobal('fetch', offlineFetch);

  const { Bootstrap: ReopenedBootstrap } = await import('./Bootstrap');
  render(
    <MemoryRouter initialEntries={['/status']}>
      <ReopenedBootstrap env={{}} />
    </MemoryRouter>,
  );

  await waitFor(() => {
    expect(screen.getByTestId('dataset-section')).toHaveAttribute(
      'data-dataset-state',
      'ready',
    );
  });
  expect(offlineFetch).not.toHaveBeenCalled();
});
