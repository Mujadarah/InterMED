// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  DatasetStateSource,
  DatasetUpdateState,
  LocalDatasetGeneration,
} from '@intermed/domain';
import type { DatasetUpdateService } from '../application/dataset-update';
import { DatasetStatus } from './DatasetStatus';

afterEach(cleanup);

const generation: LocalDatasetGeneration = {
  generationId: 'dv\u001fsource.synthetic\u001fsynthetic-beta',
  dataset: 'synthetic-medication-catalogue',
  version: 'synthetic-beta',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: ['ds\u001fintermed\u001fsource.synthetic'],
  publishedAt: '2026-10-01T00:00:00.000Z',
  importedAt: '2026-10-01T00:00:00Z',
  downloadedAt: '2026-10-02T07:30:00.000Z',
  checksum: 'SYNTHETIC-CHECKSUM-NOT-A-REAL-DIGEST',
  coverage: 'Synthetic development fixture. Not for clinical use.',
  recordCounts: { products: 2 },
  synthetic: true,
};

function source(state: DatasetUpdateState): DatasetStateSource {
  return { getState: () => state, subscribe: () => () => {} };
}

it('shows never-downloaded in default mode and offers no download action', () => {
  render(<DatasetStatus dataset={source({ status: 'never-downloaded' })} />);
  expect(
    screen.getByRole('heading', { name: 'Local medication dataset' }),
  ).toBeVisible();
  expect(screen.getByTestId('dataset-section')).toHaveAttribute(
    'data-dataset-state',
    'never-downloaded',
  );
  expect(
    screen.getByText(/No medication dataset has been downloaded/),
  ).toBeVisible();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.queryByText(/not for clinical use/i)).not.toBeInTheDocument();
});

it('labels a synthetic active generation as not for clinical use', () => {
  render(<DatasetStatus dataset={source({ status: 'ready', generation })} />);
  expect(screen.getByTestId('dataset-section')).toHaveAttribute(
    'data-dataset-state',
    'ready',
  );
  expect(screen.getByText('synthetic-beta')).toBeVisible();
  expect(
    screen.getByText('Synthetic development data — not for clinical use.'),
  ).toBeVisible();
  expect(screen.getByText('2026-10-02T07:30:00.000Z')).toBeVisible();
  expect(screen.getByText(/ago|today/)).toBeVisible();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('does not label a non-synthetic generation as synthetic', () => {
  render(
    <DatasetStatus
      dataset={source({
        status: 'ready',
        generation: { ...generation, synthetic: false },
      })}
    />,
  );
  expect(
    screen.queryByText('Synthetic development data — not for clinical use.'),
  ).not.toBeInTheDocument();
  expect(screen.getByText('synthetic-beta')).toBeVisible();
});

it.each([
  [
    'checking',
    {
      status: 'checking',
      generation: null,
    } as DatasetUpdateState,
    /Checking for a published dataset update/,
  ],
  [
    'update-available',
    {
      status: 'update-available',
      generation: null,
      candidate: {
        generationId: 'dv\u001fsource.synthetic\u001fsynthetic-gamma',
        version: 'synthetic-gamma',
        publishedAt: null,
      },
    } as DatasetUpdateState,
    /newer dataset \(synthetic-gamma\) is published/,
  ],
  [
    'downloading',
    {
      status: 'downloading',
      generation: null,
      candidate: {
        generationId: 'dv\u001fsource.synthetic\u001fsynthetic-gamma',
        version: 'synthetic-gamma',
        publishedAt: null,
      },
    } as DatasetUpdateState,
    /Downloading dataset synthetic-gamma/,
  ],
  [
    'staging',
    {
      status: 'staging',
      generation: null,
      candidate: {
        generationId: 'dv\u001fsource.synthetic\u001fsynthetic-gamma',
        version: 'synthetic-gamma',
        publishedAt: null,
      },
    } as DatasetUpdateState,
    /Preparing dataset synthetic-gamma/,
  ],
  [
    'update-failed',
    {
      status: 'update-failed',
      reason: 'checksum-mismatch',
      generation: null,
    } as DatasetUpdateState,
    /download was corrupted/,
  ],
  [
    'storage-quota',
    { status: 'storage-quota', generation: null } as DatasetUpdateState,
    /storage is full/,
  ],
  [
    'evicted',
    {
      status: 'evicted',
      generationId: 'dv\u001fsource.synthetic\u001fsynthetic-beta',
    } as DatasetUpdateState,
    /missing from this browser/,
  ],
  [
    'unsupported-schema',
    { status: 'unsupported-schema' } as DatasetUpdateState,
    /written by a newer version of this app/,
  ],
  [
    'reload-required',
    { status: 'reload-required' } as DatasetUpdateState,
    /changed by another tab or a newer app version/,
  ],
  [
    'storage-unavailable',
    { status: 'storage-unavailable' } as DatasetUpdateState,
    /does not expose a local database/,
  ],
  [
    'storage-restricted',
    { status: 'storage-restricted' } as DatasetUpdateState,
    /restricts local storage/,
  ],
  [
    'opening',
    { status: 'opening' } as DatasetUpdateState,
    /Opening the local dataset/,
  ],
] as const)('explains the %s state in plain wording', (status, state, text) => {
  render(<DatasetStatus dataset={source(state)} />);
  expect(screen.getByTestId('dataset-section')).toHaveAttribute(
    'data-dataset-state',
    status,
  );
  expect(screen.getByText(text)).toBeVisible();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('keeps the previously downloaded dataset visible and explains failures', () => {
  render(
    <DatasetStatus
      dataset={source({
        status: 'update-failed',
        reason: 'integrity-failed',
        generation,
      })}
    />,
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    /failed its integrity checks/,
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    /previously downloaded dataset is kept/,
  );
  expect(screen.getByText('synthetic-beta')).toBeVisible();
});

it('never claims that local storage is permanent', () => {
  render(<DatasetStatus dataset={source({ status: 'never-downloaded' })} />);
  expect(
    screen.getByText(/Persistent storage is requested as best effort only/),
  ).toBeVisible();
  expect(screen.getByText(/can still be evicted or restricted/)).toBeVisible();
});

it('reacts to store changes and unsubscribes on unmount', () => {
  let state: DatasetUpdateState = { status: 'never-downloaded' };
  const listeners = new Set<() => void>();
  const dataset: DatasetStateSource = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const view = render(<DatasetStatus dataset={dataset} />);
  expect(screen.getByTestId('dataset-section')).toHaveAttribute(
    'data-dataset-state',
    'never-downloaded',
  );
  act(() => {
    state = { status: 'ready', generation };
    for (const listener of listeners) listener();
  });
  expect(screen.getByTestId('dataset-section')).toHaveAttribute(
    'data-dataset-state',
    'ready',
  );
  view.unmount();
  expect(listeners.size).toBe(0);
});

function mockUpdates(
  overrides: Partial<DatasetUpdateService> = {},
): DatasetUpdateService {
  return {
    available: true,
    checkForUpdate: vi.fn(async (): Promise<DatasetUpdateState> => ({
      status: 'ready',
      generation,
    })),
    downloadAndActivate: vi.fn(async (): Promise<DatasetUpdateState> => ({
      status: 'ready',
      generation,
    })),
    ...overrides,
  };
}

it.each([
  [
    'never-downloaded',
    { status: 'never-downloaded' } as DatasetUpdateState,
    'Download dataset',
    'downloadAndActivate',
  ],
  [
    'evicted',
    {
      status: 'evicted',
      generationId: generation.generationId,
    } as DatasetUpdateState,
    'Restore dataset',
    'downloadAndActivate',
  ],
  [
    'ready',
    { status: 'ready', generation } as DatasetUpdateState,
    'Check for updates',
    'checkForUpdate',
  ],
  [
    'update-available with active generation',
    {
      status: 'update-available',
      generation,
      candidate: {
        generationId: 'dv\u001fsource.synthetic\u001fsynthetic-gamma',
        version: 'synthetic-gamma',
        publishedAt: null,
      },
    } as DatasetUpdateState,
    'Update dataset',
    'downloadAndActivate',
  ],
  [
    'update-failed',
    {
      status: 'update-failed',
      reason: 'bundle-unavailable',
      generation: null,
    } as DatasetUpdateState,
    'Retry download',
    'downloadAndActivate',
  ],
  [
    'storage-quota',
    {
      status: 'storage-quota',
      generation: null,
    } as DatasetUpdateState,
    'Retry download',
    'downloadAndActivate',
  ],
] as const)(
  'renders and invokes %s lifecycle control (%s)',
  async (_label, state, buttonName, method) => {
    const user = userEvent.setup();
    const updates = mockUpdates();
    render(<DatasetStatus dataset={source(state)} updates={updates} />);

    const button = screen.getByRole('button', { name: buttonName });
    expect(button).toBeVisible();
    await user.click(button);
    expect(updates[method]).toHaveBeenCalledOnce();
  },
);

it('retains the focused update button across busy and ready states', async () => {
  const user = userEvent.setup();
  let active: DatasetUpdateState = { status: 'ready', generation };
  let listener = () => {};
  const dataset: DatasetStateSource = {
    getState: () => active,
    subscribe: (next) => {
      listener = next;
      return () => {};
    },
  };
  let finish!: (value: DatasetUpdateState) => void;
  const updates = mockUpdates({
    checkForUpdate: vi.fn(() => {
      active = { status: 'checking', generation };
      listener();
      return new Promise<DatasetUpdateState>((resolve) => {
        finish = resolve;
      });
    }),
  });
  render(<DatasetStatus dataset={dataset} updates={updates} />);
  const button = screen.getByRole('button', { name: 'Check for updates' });
  await user.click(button);
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute('aria-disabled', 'true');
  await user.keyboard('{Enter}');
  expect(updates.checkForUpdate).toHaveBeenCalledOnce();
  await act(async () => {
    active = { status: 'ready', generation };
    listener();
    finish(active);
  });
  expect(button).toHaveFocus();
  expect(button).not.toHaveAttribute('aria-disabled', 'true');
});

it.each([
  [
    'storage-unavailable',
    { status: 'storage-unavailable' } as DatasetUpdateState,
  ],
  [
    'storage-restricted',
    { status: 'storage-restricted' } as DatasetUpdateState,
  ],
  [
    'unsupported-schema',
    { status: 'unsupported-schema' } as DatasetUpdateState,
  ],
  ['reload-required', { status: 'reload-required' } as DatasetUpdateState],
  ['opening', { status: 'opening' } as DatasetUpdateState],
  ['checking', { status: 'checking', generation: null } as DatasetUpdateState],
  [
    'downloading',
    {
      status: 'downloading',
      generation: null,
      candidate: {
        generationId: 'dv\u001fsource.synthetic\u001fsynthetic-gamma',
        version: 'synthetic-gamma',
        publishedAt: null,
      },
    } as DatasetUpdateState,
  ],
  [
    'staging',
    {
      status: 'staging',
      generation: null,
      candidate: {
        generationId: 'dv\u001fsource.synthetic\u001fsynthetic-gamma',
        version: 'synthetic-gamma',
        publishedAt: null,
      },
    } as DatasetUpdateState,
  ],
] as const)(
  'hides download controls when status is %s even when update service is available',
  (_label, state) => {
    render(<DatasetStatus dataset={source(state)} updates={mockUpdates()} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  },
);

it('announces when a manual update check finds the active dataset is up to date', async () => {
  const user = userEvent.setup();
  const updates = mockUpdates({
    checkForUpdate: vi.fn(async (): Promise<DatasetUpdateState> => ({
      status: 'ready',
      generation,
    })),
  });
  render(
    <DatasetStatus
      dataset={source({ status: 'ready', generation })}
      updates={updates}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Check for updates' }));
  expect(await screen.findByRole('status')).toHaveTextContent(
    /already up to date/i,
  );
});

it.each([
  [
    'update-failed',
    {
      status: 'update-failed',
      reason: 'bundle-unavailable',
      generation: null,
    } as DatasetUpdateState,
    /dataset download failed/,
  ],
  [
    'storage-quota',
    {
      status: 'storage-quota',
      generation: null,
    } as DatasetUpdateState,
    /storage is full/,
  ],
] as const)(
  'keeps an empty polite status region mounted during %s while announcing the urgent error separately',
  (_label, state, alertPattern) => {
    render(<DatasetStatus dataset={source(state)} updates={mockUpdates()} />);

    const statusRegion = screen.getByRole('status');
    expect(statusRegion).toHaveAttribute('aria-live', 'polite');
    expect(statusRegion).toBeEmptyDOMElement();

    const alertRegion = screen.getByRole('alert');
    expect(alertRegion).toHaveTextContent(alertPattern);
    expect(statusRegion).not.toBe(alertRegion);
  },
);

it('reuses the same pre-mounted polite status region across async retry updates and announces each transition once', async () => {
  const user = userEvent.setup();
  let active: DatasetUpdateState = {
    status: 'update-failed',
    reason: 'bundle-unavailable',
    generation,
  };
  let listener = () => {};
  const dataset: DatasetStateSource = {
    getState: () => active,
    subscribe: (next) => {
      listener = next;
      return () => {};
    },
  };
  const candidate = {
    generationId: 'dv\u001fsource.synthetic\u001fsynthetic-gamma',
    version: 'synthetic-gamma',
    publishedAt: null,
  };
  let finish!: (value: DatasetUpdateState) => void;
  const updates = mockUpdates({
    downloadAndActivate: vi.fn(() => {
      active = { status: 'downloading', generation, candidate };
      listener();
      return new Promise<DatasetUpdateState>((resolve) => {
        finish = resolve;
      });
    }),
  });

  render(<DatasetStatus dataset={dataset} updates={updates} />);

  const initialStatusNode = screen.getByRole('status');
  expect(initialStatusNode).toHaveAttribute('aria-live', 'polite');
  expect(initialStatusNode).toBeEmptyDOMElement();
  expect(screen.getByRole('alert')).toHaveTextContent(
    /dataset download failed/,
  );

  const announcements: string[] = [];
  const observer = new MutationObserver(() => {
    announcements.push(initialStatusNode.textContent ?? '');
  });
  observer.observe(initialStatusNode, {
    childList: true,
    characterData: true,
    subtree: true,
  });

  try {
    await user.click(screen.getByRole('button', { name: 'Retry download' }));

    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toBe(initialStatusNode);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(initialStatusNode).toHaveTextContent(
      'Downloading dataset synthetic-gamma. The active dataset stays usable.',
    );

    await act(async () => {
      active = { status: 'staging', generation, candidate };
      listener();
    });
    expect(screen.getByRole('status')).toBe(initialStatusNode);
    expect(initialStatusNode).toHaveTextContent(
      'Preparing dataset synthetic-gamma. It becomes active only after validation.',
    );

    await act(async () => {
      active = { status: 'ready', generation };
      listener();
      finish(active);
    });
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toBe(initialStatusNode);
    expect(initialStatusNode).toHaveTextContent(
      'A downloaded medication dataset is active.',
    );

    // Flush any queued MutationObserver records.
    await Promise.resolve();
    expect(announcements).toEqual([
      'Downloading dataset synthetic-gamma. The active dataset stays usable.',
      'Preparing dataset synthetic-gamma. It becomes active only after validation.',
      'A downloaded medication dataset is active.',
    ]);
  } finally {
    observer.disconnect();
  }
});

it('persists the same polite status region node across ready -> update-failed -> ready without stale status text', () => {
  let active: DatasetUpdateState = { status: 'ready', generation };
  let listener = () => {};
  const dataset: DatasetStateSource = {
    getState: () => active,
    subscribe: (next) => {
      listener = next;
      return () => {};
    },
  };

  render(<DatasetStatus dataset={dataset} updates={mockUpdates()} />);

  const statusNode = screen.getByRole('status');
  expect(statusNode).toHaveTextContent(
    'A downloaded medication dataset is active.',
  );

  act(() => {
    active = {
      status: 'update-failed',
      reason: 'checksum-mismatch',
      generation,
    };
    listener();
  });
  expect(screen.getByRole('status')).toBe(statusNode);
  expect(statusNode).toBeEmptyDOMElement();
  expect(screen.getByRole('alert')).toHaveTextContent(/download was corrupted/);

  act(() => {
    active = { status: 'ready', generation };
    listener();
  });
  expect(screen.getByRole('status')).toBe(statusNode);
  expect(statusNode).toHaveTextContent(
    'A downloaded medication dataset is active.',
  );
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('distinguishes InterMED publication date from device download time and notes offline usability in hosted Shell Test', () => {
  vi.stubEnv('MODE', 'shell-test-anmdmr');
  try {
    render(<DatasetStatus dataset={source({ status: 'ready', generation })} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      /saved medication catalogue is active on this device and usable offline/i,
    );
    const terms = Array.from(document.querySelectorAll('dt')).map((dt) => [
      dt.textContent,
      dt.nextElementSibling?.textContent,
    ]);
    expect(terms).toEqual(
      expect.arrayContaining([
        ['Dataset version', 'synthetic-beta'],
        ['InterMED published date', '2026-10-01T00:00:00.000Z'],
        ['Downloaded', '2026-10-02T07:30:00.000Z'],
        ['Offline availability', 'Saved on this device — usable offline'],
      ]),
    );
    expect(screen.queryByText(/official source/i)).not.toBeInTheDocument();
    expect(
      screen.getByText('Downloaded on this device').nextElementSibling
        ?.textContent,
    ).toMatch(/ago|today/);
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([
  ['null', null],
  ['blank', '   '],
  ['unparseable', 'not-a-valid-date'],
] as const)(
  'does not infer InterMED publication date from download or import timestamps when publishedAt is %s',
  (_label, publishedAt) => {
    vi.stubEnv('MODE', 'shell-test-anmdmr');
    try {
      render(
        <DatasetStatus
          dataset={source({
            status: 'ready',
            generation: { ...generation, publishedAt },
          })}
        />,
      );
      const publishedDateTerm = screen.getByText('InterMED published date');
      expect(publishedDateTerm.nextElementSibling).toHaveTextContent(
        'Not available',
      );
      expect(publishedDateTerm.nextElementSibling).not.toHaveTextContent(
        generation.downloadedAt,
      );
      expect(publishedDateTerm.nextElementSibling).not.toHaveTextContent(
        generation.importedAt,
      );
      expect(screen.queryByText(/official source/i)).not.toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

it.each([
  [
    'checking with saved catalogue',
    { status: 'checking', generation } as DatasetUpdateState,
    'status',
  ],
  [
    'update-available with saved catalogue',
    {
      status: 'update-available',
      generation,
      candidate: {
        generationId: 'dv\u001fsource.synthetic\u001fsynthetic-gamma',
        version: 'synthetic-gamma',
        publishedAt: '2026-10-05T00:00:00.000Z',
      },
    } as DatasetUpdateState,
    'status',
  ],
  [
    'downloading with saved catalogue',
    {
      status: 'downloading',
      generation,
      candidate: {
        generationId: 'dv\u001fsource.synthetic\u001fsynthetic-gamma',
        version: 'synthetic-gamma',
        publishedAt: null,
      },
    } as DatasetUpdateState,
    'status',
  ],
  [
    'staging with saved catalogue',
    {
      status: 'staging',
      generation,
      candidate: {
        generationId: 'dv\u001fsource.synthetic\u001fsynthetic-gamma',
        version: 'synthetic-gamma',
        publishedAt: null,
      },
    } as DatasetUpdateState,
    'status',
  ],
  [
    'update-failed with saved catalogue',
    {
      status: 'update-failed',
      reason: 'bundle-unavailable',
      generation,
    } as DatasetUpdateState,
    'alert',
  ],
  [
    'storage-quota with saved catalogue',
    { status: 'storage-quota', generation } as DatasetUpdateState,
    'alert',
  ],
] as const)(
  'makes clear the saved catalogue stays usable offline during %s in hosted Shell Test',
  (_label, state, regionRole) => {
    vi.stubEnv('MODE', 'shell-test-anmdmr');
    try {
      render(<DatasetStatus dataset={source(state)} />);
      expect(screen.getByRole(regionRole)).toHaveTextContent(/usable offline/i);
      expect(
        screen.getByText('Offline availability').nextElementSibling,
      ).toHaveTextContent('Saved on this device — usable offline');
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

it('does not claim offline usability when no catalogue is saved in hosted Shell Test', () => {
  vi.stubEnv('MODE', 'shell-test-anmdmr');
  try {
    render(<DatasetStatus dataset={source({ status: 'never-downloaded' })} />);
    expect(screen.queryByText(/usable offline/i)).not.toBeInTheDocument();
  } finally {
    vi.unstubAllEnvs();
  }
});
