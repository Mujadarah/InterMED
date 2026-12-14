// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import {
  canonicalPair,
  presentField,
  type DatasetStateSource,
  type DatasetUpdateState,
  type GenerationReader,
  type LocalDatasetGeneration,
  type MedicationProductDetail,
  type MedicationProductId,
} from '@intermed/domain';
import {
  datasetVersionId,
  emptyCatalogue,
  ingredient,
  join,
  product as makeProduct,
  sourceId,
} from '../../../../tests/domain/builders';
import {
  checkerSource,
  type checkInteractions,
} from '../application/interaction-checker';
import type { PreviewStore } from '../application/services';
import InteractionsPage, { Evaluation } from './InteractionsPage';

afterEach(cleanup);

type EvaluationData = Awaited<ReturnType<typeof checkInteractions>>;

const syntheticGeneration: LocalDatasetGeneration = {
  generationId: datasetVersionId,
  dataset: 'synthetic-medication-catalogue',
  version: 'synthetic-1',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: [sourceId],
  publishedAt: '2026-10-01T00:00:00.000Z',
  importedAt: '2026-10-06T00:00:00Z',
  downloadedAt: '2026-10-06T07:30:00.000Z',
  checksum: 'SYNTHETIC-CHECKSUM-NOT-A-REAL-DIGEST',
  coverage: 'Synthetic development fixture. Not for clinical use.',
  recordCounts: { products: 2 },
  synthetic: true,
};

const datasetVersion = emptyCatalogue().datasetVersions[0]!;

const fictivolinum = ingredient('AI-FICTIVOLINUM', 'Fictivolinum');
const placebexium = ingredient('AI-PLACEBEXIUM', 'Placebexium');

const productAlpha = makeProduct('SP-FICTIVOL-A', 'Fictivol Alpha');
const productBeta = makeProduct('SP-PLACEBEX-B', 'Placebex Beta');

const detailsById = new Map<MedicationProductId, MedicationProductDetail>([
  [
    productAlpha.id,
    {
      generation: syntheticGeneration,
      datasetVersion,
      product: productAlpha,
      ingredients: [
        {
          medicationIngredient: join(
            'MI-FICTIVOL-A',
            productAlpha.id,
            'Fictivolinum',
            {
              ingredientId: presentField(fictivolinum.id),
              mappingStatus: 'confirmed',
            },
          ),
          activeIngredient: fictivolinum,
        },
      ],
      atcCodes: [],
      dosageForm: null,
      manufacturers: [],
      marketingAuthorizationHolder: null,
      regulatoryDocuments: [],
      dataSource: null,
    },
  ],
  [
    productBeta.id,
    {
      generation: syntheticGeneration,
      datasetVersion,
      product: productBeta,
      ingredients: [
        {
          medicationIngredient: join(
            'MI-PLACEBEX-B',
            productBeta.id,
            'Placebexium',
            {
              ingredientId: presentField(placebexium.id),
              mappingStatus: 'confirmed',
            },
          ),
          activeIngredient: placebexium,
        },
      ],
      atcCodes: [],
      dosageForm: null,
      manufacturers: [],
      marketingAuthorizationHolder: null,
      regulatoryDocuments: [],
      dataSource: null,
    },
  ],
]);

function makeReader(): GenerationReader {
  return {
    generationId: syntheticGeneration.generationId,
    generation: syntheticGeneration,
    product: vi.fn(async () => null),
    ingredient: vi.fn(async () => null),
    productIngredients: vi.fn(async () => []),
    productDetail: vi.fn(
      async (id: MedicationProductId) => detailsById.get(id) ?? null,
    ),
    productsByNamePrefix: vi.fn(async () => []),
    ingredientsByDciPrefix: vi.fn(async () => []),
    productsByAtcCode: vi.fn(async () => []),
    productIds: vi.fn(async () => []),
    searchRecords: vi.fn(async () => []),
    searchIndexEntries: vi.fn(async () => []),
    searchRecordsByIds: vi.fn(async () => []),
    release: vi.fn(),
  };
}

function makeEvaluationData(
  overrides: Partial<EvaluationData['evaluation']> = {},
): EvaluationData {
  const pair = canonicalPair(fictivolinum.id, placebexium.id);
  return {
    products: [productAlpha, productBeta],
    ingredients: new Map([
      [fictivolinum.id, fictivolinum],
      [placebexium.id, placebexium],
    ]),
    evaluation: {
      datasetVersionId,
      selectedProductToIngredientMappings: [],
      directIngredientIds: [],
      evaluatedIngredientIds: [fictivolinum.id, placebexium.id],
      unresolvedInputs: [],
      duplicateExposure: [],
      evaluatedPairCoverage: [
        {
          pair,
          status: 'covered-no-record',
          sourceId: checkerSource.sourceId,
          sourceVersion: checkerSource.sourceVersion,
          providerId: checkerSource.providerId,
          retrievedAt: '2026-10-08T00:00:00.000Z',
          stale: false,
        },
      ],
      sourceVersions: [],
      generatedAt: '2026-10-08T00:00:00.000Z',
      status: 'no-reported-record',
      interactionIds: [],
      interactions: [],
      inactiveRecords: [],
      evidence: [],
      coverageComplete: true,
      incompleteReasons: [],
      ...overrides,
    },
  };
}

it('keeps the checking-examples polite live region persistently mounted as the same DOM node across empty, checking, loaded, and cleared states', async () => {
  const user = userEvent.setup();
  let activeState: DatasetUpdateState = { status: 'never-downloaded' };
  const listeners = new Set<() => void>();
  const dataset: DatasetStateSource = {
    getState: () => activeState,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  let resolveReader!: (reader: GenerationReader | null) => void;
  const preview: PreviewStore = {
    load: vi.fn(async () => {}),
    openReader: vi.fn(
      () =>
        new Promise<GenerationReader | null>((resolve) => {
          resolveReader = resolve;
        }),
    ),
  };

  let selection: readonly MedicationProductId[] = [];
  const setSelection = vi.fn((next: readonly MedicationProductId[]) => {
    selection = next;
  });

  const renderPage = () => (
    <MemoryRouter initialEntries={['/interactions']}>
      <InteractionsPage
        preview={preview}
        dataset={dataset}
        selection={selection}
        setSelection={setSelection}
      />
    </MemoryRouter>
  );

  const view = render(renderPage());

  // Mounted before dataset generation is loaded (empty).
  const initialStatusNodes = screen.getAllByRole('status');
  expect(initialStatusNodes).toHaveLength(2);
  const [initialStatusNode, initialCoverageNode] = initialStatusNodes as [
    HTMLElement,
    HTMLElement,
  ];
  expect(initialStatusNode).toHaveAttribute('aria-live', 'polite');
  expect(initialStatusNode).toBeEmptyDOMElement();
  expect(initialCoverageNode).toHaveAttribute('aria-live', 'polite');
  expect(initialCoverageNode).toBeEmptyDOMElement();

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
    // Dataset becomes ready with empty selection — same nodes, still empty.
    act(() => {
      activeState = { status: 'ready', generation: syntheticGeneration };
      for (const listener of listeners) listener();
    });
    expect(screen.getAllByRole('status')).toEqual([
      initialStatusNode,
      initialCoverageNode,
    ]);
    expect(initialStatusNode).toBeEmptyDOMElement();
    expect(initialCoverageNode).toBeEmptyDOMElement();

    // Products selected -> checking state announces inside the same node.
    selection = [productAlpha.id, productBeta.id];
    view.rerender(renderPage());

    expect(screen.getAllByRole('status')).toEqual([
      initialStatusNode,
      initialCoverageNode,
    ]);
    expect(initialStatusNode).toHaveTextContent('Checking examples…');
    expect(initialCoverageNode).toBeEmptyDOMElement();

    // Reader resolves -> evaluation completes, checking node returns to empty.
    await act(async () => {
      resolveReader(makeReader());
    });

    await waitFor(() => {
      expect(screen.getByText('Ingredient pairs')).toBeVisible();
    });
    expect(initialStatusNode).toBeInTheDocument();
    expect(initialStatusNode).toBeEmptyDOMElement();
    expect(screen.getAllByRole('status')).toEqual([
      initialStatusNode,
      initialCoverageNode,
    ]);

    // Clear selection -> checking node remains the exact same DOM node.
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(setSelection).toHaveBeenCalledWith([]);
    selection = [];
    view.rerender(renderPage());

    expect(screen.getAllByRole('status')).toEqual([
      initialStatusNode,
      initialCoverageNode,
    ]);
    expect(initialStatusNode).toBeEmptyDOMElement();
    expect(initialCoverageNode).toBeEmptyDOMElement();

    await Promise.resolve();
    expect(announcements).toEqual(['Checking examples…', '']);
  } finally {
    observer.disconnect();
  }
});

it('mounts the coverage polite live region empty before the first async evaluation resolves, announces the first incomplete-coverage warning on the same DOM node without duplication, and clears on reset', async () => {
  const user = userEvent.setup();
  const readyState: DatasetUpdateState = {
    status: 'ready',
    generation: syntheticGeneration,
  };
  const dataset: DatasetStateSource = {
    getState: () => readyState,
    subscribe: () => () => {},
  };

  let resolveReader!: (reader: GenerationReader | null) => void;
  const preview: PreviewStore = {
    load: vi.fn(async () => {}),
    openReader: vi.fn(
      () =>
        new Promise<GenerationReader | null>((resolve) => {
          resolveReader = resolve;
        }),
    ),
  };

  let selection: readonly MedicationProductId[] = [
    productAlpha.id,
    productBeta.id,
  ];
  const setSelection = vi.fn((next: readonly MedicationProductId[]) => {
    selection = next;
  });

  const renderPage = () => (
    <MemoryRouter initialEntries={['/interactions']}>
      <InteractionsPage
        preview={preview}
        dataset={dataset}
        selection={selection}
        setSelection={setSelection}
      />
    </MemoryRouter>
  );

  const view = render(renderPage());

  // Before the first async evaluation resolves, the coverage polite live region
  // is already mounted empty while the checking live region is active.
  const initialStatusNodes = screen.getAllByRole('status');
  expect(initialStatusNodes).toHaveLength(2);
  const [checkingNode, coverageNode] = initialStatusNodes as [
    HTMLElement,
    HTMLElement,
  ];
  expect(checkingNode).toHaveAttribute('aria-live', 'polite');
  expect(checkingNode).toHaveTextContent('Checking examples…');
  expect(coverageNode).toHaveAttribute('aria-live', 'polite');
  expect(coverageNode).toBeEmptyDOMElement();

  const coverageAnnouncements: string[] = [];
  const observer = new MutationObserver(() => {
    coverageAnnouncements.push(coverageNode.textContent ?? '');
  });
  observer.observe(coverageNode, {
    childList: true,
    characterData: true,
    subtree: true,
  });

  try {
    // First async evaluation resolves with incomplete coverage from synthetic fixtures.
    await act(async () => {
      resolveReader(makeReader());
    });

    await waitFor(() => {
      expect(coverageNode).toHaveTextContent(
        'Not all inputs or pairs were evaluated. unresolved-inputs',
      );
    });

    // Exact same coverage DOM node received the first warning, with no duplicate live region or copy.
    expect(screen.getAllByRole('status')).toEqual([checkingNode, coverageNode]);
    expect(checkingNode).toBeEmptyDOMElement();
    expect(
      screen.getAllByText(/Not all inputs or pairs were evaluated\./),
    ).toHaveLength(1);

    // Clearing selection empties the exact same coverage DOM node.
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(setSelection).toHaveBeenCalledWith([]);
    selection = [];
    view.rerender(renderPage());

    expect(screen.getAllByRole('status')).toEqual([checkingNode, coverageNode]);
    expect(coverageNode).toBeEmptyDOMElement();

    await Promise.resolve();
    expect(coverageAnnouncements).toEqual([
      'Not all inputs or pairs were evaluated. unresolved-inputs',
      '',
    ]);
  } finally {
    observer.disconnect();
  }
});

it('keeps the polite status regions empty and separate from urgent alerts when evaluation fails', async () => {
  const readyState: DatasetUpdateState = {
    status: 'ready',
    generation: syntheticGeneration,
  };
  const dataset: DatasetStateSource = {
    getState: () => readyState,
    subscribe: () => () => {},
  };
  const preview: PreviewStore = {
    load: vi.fn(async () => {}),
    openReader: vi.fn(async () => {
      throw new Error('Synthetic read failure');
    }),
  };

  render(
    <MemoryRouter initialEntries={['/interactions']}>
      <InteractionsPage
        preview={preview}
        dataset={dataset}
        selection={[productAlpha.id]}
        setSelection={vi.fn()}
      />
    </MemoryRouter>,
  );

  const statusNodes = screen.getAllByRole('status');
  expect(statusNodes).toHaveLength(2);
  for (const statusNode of statusNodes) {
    expect(statusNode).toHaveAttribute('aria-live', 'polite');
  }

  const alertNode = await screen.findByRole('alert');
  expect(alertNode).toHaveTextContent(
    'Not evaluated. Clear the selection and check the local dataset.',
  );
  expect(screen.getAllByRole('status')).toEqual(statusNodes);
  for (const statusNode of statusNodes) {
    expect(statusNode).toBeEmptyDOMElement();
    expect(statusNode).not.toBe(alertNode);
  }
});

it('persists the same polite status region node in Evaluation across complete and incomplete coverage transitions', async () => {
  const completeData = makeEvaluationData({
    coverageComplete: true,
    incompleteReasons: [],
  });
  const incompleteData = makeEvaluationData({
    coverageComplete: false,
    incompleteReasons: ['provider-pair-coverage-incomplete'],
    duplicateExposure: [
      {
        ingredientId: fictivolinum.id,
        productIds: [productAlpha.id, productBeta.id],
        directInput: false,
      },
    ],
  });
  const emptyCoverageData = makeEvaluationData({
    coverageComplete: true,
    evaluatedPairCoverage: [],
    incompleteReasons: ['no-pairs-to-evaluate'],
  });

  const view = render(<Evaluation data={completeData} />);

  const initialStatusNode = screen.getByRole('status');
  expect(initialStatusNode).toHaveAttribute('aria-live', 'polite');
  expect(initialStatusNode).toBeEmptyDOMElement();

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
    view.rerender(<Evaluation data={incompleteData} />);
    await Promise.resolve();
    expect(screen.getByRole('status')).toBe(initialStatusNode);
    expect(initialStatusNode).toHaveTextContent(
      'Not all inputs or pairs were evaluated. provider-pair-coverage-incomplete',
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Duplicate exposure to Fictivolinum',
    );

    view.rerender(<Evaluation data={emptyCoverageData} />);
    await Promise.resolve();
    expect(screen.getByRole('status')).toBe(initialStatusNode);
    expect(initialStatusNode).toHaveTextContent(
      'Not all inputs or pairs were evaluated. no-pairs-to-evaluate',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    view.rerender(<Evaluation data={completeData} />);
    await Promise.resolve();
    expect(screen.getByRole('status')).toBe(initialStatusNode);
    expect(initialStatusNode).toBeEmptyDOMElement();

    expect(announcements).toEqual([
      'Not all inputs or pairs were evaluated. provider-pair-coverage-incomplete',
      'Not all inputs or pairs were evaluated. no-pairs-to-evaluate',
      '',
    ]);
  } finally {
    observer.disconnect();
  }
});

it('sets tabIndex={0} on the search link so WebKit includes it in forward Tab traversal', () => {
  const readyState: DatasetUpdateState = {
    status: 'ready',
    generation: syntheticGeneration,
  };
  const dataset: DatasetStateSource = {
    getState: () => readyState,
    subscribe: () => () => {},
  };
  const preview: PreviewStore = {
    load: vi.fn(async () => {}),
    openReader: vi.fn(async () => null),
  };

  render(
    <MemoryRouter initialEntries={['/interactions']}>
      <InteractionsPage
        preview={preview}
        dataset={dataset}
        selection={[]}
        setSelection={vi.fn()}
      />
    </MemoryRouter>,
  );

  const searchLink = screen.getByRole('link', {
    name: 'Find a fictional product to add from its details',
  });
  expect(searchLink).toHaveAttribute('href', '/search');
  expect(searchLink).toHaveAttribute('tabindex', '0');
});
