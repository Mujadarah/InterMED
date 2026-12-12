// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import {
  createOfflineSnapshotInteractionProvider,
  createOnlineProxyInteractionProvider,
  type OfflineInteractionSnapshot,
} from '@intermed/data-access';
import { deriveStableId, type DataSourceId } from '@intermed/domain';
import { createInteractionService } from '../application/interactions';
import { InteractionsPage } from './InteractionsPage';

afterEach(() => {
  cleanup();
});

const derivedSource = deriveStableId(
  'DataSource',
  'licensed-ddi',
  'licensed-ddi',
);
if (!derivedSource.ok) throw new Error('Invalid test id');
const SOURCE_ID: DataSourceId = derivedSource.id;

function renderPage(
  interactions?: ReturnType<typeof createInteractionService>,
) {
  return render(
    <MemoryRouter initialEntries={['/interactions']}>
      <InteractionsPage interactions={interactions} />
    </MemoryRouter>,
  );
}

describe('InteractionsPage', () => {
  it('renders honest Phase 1 unavailable status by default without blocking catalogue navigation', () => {
    renderPage();
    expect(
      screen.getByRole('heading', { name: 'Drug-interaction checking' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Interaction checking is currently unavailable'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/does not mean a medication combination is safe/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Browse medication catalogue' }),
    ).toHaveAttribute('href', '/search');
  });

  it('discloses offline-licensed provider metadata when configured', () => {
    const snapshot: OfflineInteractionSnapshot = {
      providerId: 'offline-licensed-ddi',
      sourceId: SOURCE_ID,
      sourceVersion: '2026.06',
      rightsStatus: 'permitted',
      retrievedAt: '2026-06-01T00:00:00.000Z',
      coveredProviderIngredientIds: [],
      records: [],
      evidence: [],
    };
    const service = createInteractionService(
      createOfflineSnapshotInteractionProvider({ snapshot }),
    );
    renderPage(service);
    expect(screen.getByText('offline-licensed-ddi')).toBeInTheDocument();
    expect(screen.getByText('Offline-licensed snapshot')).toBeInTheDocument();
    expect(screen.getByText('permitted')).toBeInTheDocument();
  });

  it('discloses online-only proxy mode and no-offline-cache notice when configured', () => {
    const service = createInteractionService(
      createOnlineProxyInteractionProvider({
        providerId: 'online-proxy-ddi',
        sourceId: SOURCE_ID,
        sourceVersion: '2026.06',
        rightsStatus: 'permitted',
        proxyEndpoint: 'https://proxy.intermed.ro/v1/interactions',
        crosswalk: [],
        fetchLike: async () => ({
          ok: true,
          status: 200,
          json: async () => ({}),
        }),
      }),
    );
    renderPage(service);
    expect(screen.getByText('online-proxy-ddi')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Online-only server proxy (responses are not cached offline)',
      ),
    ).toBeInTheDocument();
  });
});
