// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import {
  canonicalPair,
  deriveStableId,
  MISSING,
  presentField,
  type DataSourceId,
  type DatasetStateSource,
  type DatasetUpdateState,
  type DrugInteraction,
  type GenerationReader,
  type InteractionEvidence,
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

function mustTestSourceId(key: string): DataSourceId {
  const derived = deriveStableId('DataSource', 'intermed', key);
  if (!derived.ok) throw new Error('Invalid test source key');
  return derived.id;
}

function makeInteractionRecord(
  overrides: Partial<DrugInteraction> = {},
): DrugInteraction {
  const [ingredientAId, ingredientBId] = canonicalPair(
    fictivolinum.id,
    placebexium.id,
  );
  return {
    id: 'syn-ddi-card-1',
    ingredientAId,
    ingredientBId,
    severity: 'Fixture band A',
    clinicalEffect: 'Fictional consequence for card display.',
    contextLimitations: [],
    evidenceIds: ['syn-ev-1'],
    sourceId: checkerSource.sourceId,
    sourceVersion: checkerSource.sourceVersion,
    datasetVersionId,
    lastUpdated: '2026-10-08T00:00:00.000Z',
    recordStatus: 'current',
    updateHistory: [],
    ...overrides,
  };
}

function makeEvidenceItem(
  overrides: Partial<InteractionEvidence> = {},
): InteractionEvidence {
  return {
    id: 'syn-ev-1',
    interactionId: 'syn-ddi-card-1',
    sourceId: checkerSource.sourceId,
    title: 'Synthetic citation 101',
    organization: 'Fictional Review Board',
    publicationDate: '2026-09-01',
    sourceVersion: checkerSource.sourceVersion,
    retrievedAt: '2026-10-08T00:00:00.000Z',
    reviewStatus: 'unreviewed',
    ...overrides,
  };
}

it('renders drug pair, route only when provided, severity, and concise consequence without inferring missing fields', () => {
  const pair = canonicalPair(fictivolinum.id, placebexium.id);
  const record = makeInteractionRecord();
  const base = makeEvaluationData({
    status: 'reported',
    evaluatedPairCoverage: [
      {
        pair,
        status: 'reported',
        sourceId: checkerSource.sourceId,
        sourceVersion: checkerSource.sourceVersion,
        providerId: checkerSource.providerId,
      },
    ],
    selectedProductToIngredientMappings: [
      { productId: productAlpha.id, ingredientIds: [fictivolinum.id] },
      { productId: productBeta.id, ingredientIds: [placebexium.id] },
    ],
    interactions: [record],
  });

  // Both products provide the same route -> displayed cleanly.
  const withRoute = {
    ...base,
    products: [
      { ...productAlpha, route: presentField('oral-fictional') },
      { ...productBeta, route: presentField('oral-fictional') },
    ],
  };
  const view = render(<Evaluation data={withRoute} />);
  expect(
    screen.getByRole('heading', {
      level: 3,
      name: 'Fictivolinum + Placebexium',
    }),
  ).toBeVisible();
  expect(screen.getByText('Route: oral-fictional')).toBeVisible();
  expect(screen.getByText(/Severity: Fixture band A/)).toBeVisible();
  expect(
    screen.getByText('Fictional consequence for card display.', {
      selector: 'p.interaction-consequence',
    }),
  ).toBeVisible();

  // Only one product provides a route -> attributed only to that ingredient, never inferred for the other.
  view.rerender(
    <Evaluation
      data={{
        ...base,
        products: [
          { ...productAlpha, route: presentField('oral-fictional') },
          { ...productBeta, route: MISSING },
        ],
      }}
    />,
  );
  expect(screen.getByText('Route: Fictivolinum: oral-fictional')).toBeVisible();

  // Neither product provides a route, and severity/consequence are omitted -> none inferred.
  const minimalRecord: DrugInteraction = {
    id: 'syn-ddi-minimal',
    ingredientAId: pair[0],
    ingredientBId: pair[1],
    contextLimitations: [],
    evidenceIds: [],
    sourceId: checkerSource.sourceId,
    sourceVersion: checkerSource.sourceVersion,
    datasetVersionId,
    lastUpdated: '2026-10-08T00:00:00.000Z',
    recordStatus: 'current',
    updateHistory: [],
  };
  view.rerender(
    <Evaluation
      data={{
        ...base,
        products: [
          { ...productAlpha, route: MISSING },
          { ...productBeta, route: MISSING },
        ],
        evaluation: {
          ...base.evaluation,
          interactions: [minimalRecord],
          evidence: [],
        },
      }}
    />,
  );
  expect(screen.queryByText(/Route:/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Severity:/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /evidence details/i }),
  ).not.toBeInTheDocument();
});

it('toggles expandable evidence details via keyboard, separates evidence quality from severity, and omits unsupplied fields', async () => {
  const user = userEvent.setup();
  const pair = canonicalPair(fictivolinum.id, placebexium.id);
  const fullRecord = makeInteractionRecord({
    severity: 'Fixture band A',
    evidenceLevel: 'Synthetic grade II',
    mechanism: 'Fictional enzyme pathway overlap.',
    clinicalEffect: 'Fictional consequence for card display.',
  });
  const citation = makeEvidenceItem();
  const data = makeEvaluationData({
    status: 'reported',
    evaluatedPairCoverage: [
      {
        pair,
        status: 'reported',
        sourceId: checkerSource.sourceId,
        sourceVersion: checkerSource.sourceVersion,
        providerId: checkerSource.providerId,
      },
    ],
    interactions: [fullRecord],
    evidence: [citation],
  });

  const view = render(<Evaluation data={data} />);
  const toggle = screen.getByRole('button', {
    name: 'Show evidence details for Fictivolinum + Placebexium',
  });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const panelId = toggle.getAttribute('aria-controls');
  expect(panelId).toBeTruthy();
  const panel = document.getElementById(panelId!);
  expect(panel).not.toBeNull();
  expect(panel).toHaveAttribute('hidden');

  toggle.focus();
  await user.keyboard('{Enter}');
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(panel).not.toHaveAttribute('hidden');
  expect(panel).toHaveTextContent('Evidence quality');
  expect(panel).toHaveTextContent('Synthetic grade II');
  expect(panel).not.toHaveTextContent('Fixture band A');
  expect(panel).toHaveTextContent('Mechanism');
  expect(panel).toHaveTextContent('Fictional enzyme pathway overlap.');
  expect(panel).toHaveTextContent('Synthetic citation 101');
  expect(panel).toHaveTextContent('Fictional Review Board');

  await user.keyboard(' ');
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(panel).toHaveAttribute('hidden');

  // Rerender without evidenceLevel or mechanism -> omitted rather than inferred.
  view.rerender(
    <Evaluation
      data={{
        ...data,
        evaluation: {
          ...data.evaluation,
          interactions: [makeInteractionRecord()],
          evidence: [citation],
        },
      }}
    />,
  );
  await user.click(toggle);
  expect(panel).not.toHaveTextContent('Evidence quality');
  expect(panel).not.toHaveTextContent('Mechanism');
  expect(panel).toHaveTextContent('Synthetic citation 101');
});

it('distinguishes no interaction found, not assessed (without green reassurance), multi-source disagreement, and single-source inconsistency', () => {
  const pair = canonicalPair(fictivolinum.id, placebexium.id);
  const secondSourceId = mustTestSourceId('source.synthetic.ddi.second');

  // 1. Evaluated covered-no-record with matching fresh source -> "No interaction found in checked sources".
  const view = render(<Evaluation data={makeEvaluationData()} />);
  expect(
    screen.getByText('No interaction found in checked sources'),
  ).toBeVisible();
  expect(screen.queryByText('Not assessed')).not.toBeInTheDocument();

  // 2. Stale covered-no-record -> falls back to "Not assessed" with neutral non-green state attribute/class.
  view.rerender(
    <Evaluation
      data={makeEvaluationData({
        evaluatedPairCoverage: [
          {
            pair,
            status: 'covered-no-record',
            sourceId: checkerSource.sourceId,
            sourceVersion: checkerSource.sourceVersion,
            providerId: checkerSource.providerId,
            stale: true,
          },
        ],
      })}
    />,
  );
  const notAssessedBadge = screen.getByText('Not assessed');
  expect(notAssessedBadge).toBeVisible();
  expect(notAssessedBadge).toHaveClass('interaction-state-badge--not-assessed');
  expect(notAssessedBadge.className).not.toMatch(/green|safe|success/i);
  expect(
    screen.queryByText('No interaction found in checked sources'),
  ).not.toBeInTheDocument();

  // 3. Multi-source disagreement (>=2 distinct sourceIds) -> "Sources disagree".
  view.rerender(
    <Evaluation
      data={makeEvaluationData({
        disagreements: [
          {
            pair,
            reasons: ['severity-terms-differ'],
            severityTerms: [
              {
                providerId: checkerSource.providerId,
                sourceId: checkerSource.sourceId,
                sourceVersion: 'v1',
                severity: 'Fixture band A',
              },
              {
                providerId: 'synthetic-ddi-second',
                sourceId: secondSourceId,
                sourceVersion: 'v2',
                severity: 'Fixture band B',
              },
            ],
          },
        ],
      })}
    />,
  );
  expect(screen.getByText('Sources disagree')).toBeVisible();
  expect(
    screen.queryByText('Single-source inconsistency'),
  ).not.toBeInTheDocument();

  // 4. Single-source differing terms (same sourceId) -> NOT conflated with "Sources disagree".
  view.rerender(
    <Evaluation
      data={makeEvaluationData({
        disagreements: [
          {
            pair,
            reasons: ['severity-terms-differ'],
            severityTerms: [
              {
                providerId: checkerSource.providerId,
                sourceId: checkerSource.sourceId,
                sourceVersion: 'v1',
                severity: 'Fixture band A',
              },
              {
                providerId: checkerSource.providerId,
                sourceId: checkerSource.sourceId,
                sourceVersion: 'v2',
                severity: 'Fixture band B',
              },
            ],
          },
        ],
      })}
    />,
  );
  expect(screen.getByText('Single-source inconsistency')).toBeVisible();
  expect(screen.queryByText('Sources disagree')).not.toBeInTheDocument();
});

it('labels each conflicting evidence block by source even when source versions match', async () => {
  const user = userEvent.setup();
  const pair = canonicalPair(fictivolinum.id, placebexium.id);
  const alpha = mustTestSourceId('source.synthetic.ddi.alpha');
  const beta = mustTestSourceId('source.synthetic.ddi.beta');
  const data = makeEvaluationData({
    status: 'reported',
    interactions: [
      makeInteractionRecord({
        id: 'alpha-record',
        sourceId: alpha,
        sourceVersion: 'v1',
        mechanism: 'Alpha fictional mechanism',
        evidenceIds: ['alpha-citation'],
      }),
      makeInteractionRecord({
        id: 'beta-record',
        sourceId: beta,
        sourceVersion: 'v1',
        severity: 'Fixture band B',
        mechanism: 'Beta fictional mechanism',
        evidenceIds: ['beta-citation'],
      }),
    ],
    evidence: [
      makeEvidenceItem({
        id: 'alpha-citation',
        interactionId: 'alpha-record',
        sourceId: alpha,
        sourceVersion: 'v1',
        title: 'Alpha fictional citation',
      }),
      makeEvidenceItem({
        id: 'beta-citation',
        interactionId: 'beta-record',
        sourceId: beta,
        sourceVersion: 'v1',
        title: 'Beta fictional citation',
      }),
    ],
    disagreements: [
      {
        pair,
        reasons: ['severity-terms-differ'],
        severityTerms: [
          {
            providerId: 'alpha',
            sourceId: alpha,
            sourceVersion: 'v1',
            severity: 'Fixture band A',
          },
          {
            providerId: 'beta',
            sourceId: beta,
            sourceVersion: 'v1',
            severity: 'Fixture band B',
          },
        ],
      },
    ],
  });
  render(<Evaluation data={data} />);
  expect(screen.getByText('Sources disagree')).toBeVisible();
  const alphaLabel = /source\.synthetic\.ddi\.alpha.*v1/;
  const betaLabel = /source\.synthetic\.ddi\.beta.*v1/;
  expect(
    screen.queryByRole('group', { name: alphaLabel }),
  ).not.toBeInTheDocument();
  await user.click(
    screen.getByRole('button', { name: /show evidence details/i }),
  );
  const alphaEvidence = within(screen.getByRole('group', { name: alphaLabel }));
  const betaEvidence = within(screen.getByRole('group', { name: betaLabel }));
  expect(alphaEvidence.getByText('Alpha fictional mechanism')).toBeVisible();
  expect(alphaEvidence.getByText(/Alpha fictional citation/)).toBeVisible();
  expect(
    alphaEvidence.queryByText(/Beta fictional citation/),
  ).not.toBeInTheDocument();
  expect(betaEvidence.getByText('Beta fictional mechanism')).toBeVisible();
  expect(betaEvidence.getByText(/Beta fictional citation/)).toBeVisible();
  expect(
    betaEvidence.queryByText(/Alpha fictional citation/),
  ).not.toBeInTheDocument();
});
