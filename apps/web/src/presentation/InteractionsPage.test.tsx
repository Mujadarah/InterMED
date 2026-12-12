// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  deriveStableId,
  type ActiveIngredientId,
  type DataSourceId,
  type DatasetStateSource,
  type DatasetUpdateState,
  type DatasetVersionId,
  type InteractionEvaluation,
  type LocalDatasetGeneration,
  type MedicationProductId,
} from '@intermed/domain';
import {
  SYNTHETIC_INTERACTION_PROVIDER_ID,
  SYNTHETIC_INTERACTION_PROVIDER_NAME,
  SYNTHETIC_INTERACTION_SOURCE_ID,
  SYNTHETIC_INTERACTION_SOURCE_VERSION,
} from '@intermed/data-access';
import type {
  InteractionCheckOutcome,
  InteractionCheckService,
  InteractionProviderInfo,
  SelectedInteractionItem,
} from '../application/interactions';
import type { MedicationSearchService } from '../application/medication-search';
import { InteractionsPage } from './InteractionsPage';

afterEach(cleanup);

const SOURCE_KEY = 'source.synthetic';
const GENERATION_ID = deriveStableId('DatasetVersion', SOURCE_KEY, 'syn-1').ok
  ? (
      deriveStableId('DatasetVersion', SOURCE_KEY, 'syn-1') as {
        ok: true;
        id: DatasetVersionId;
      }
    ).id
  : ('' as DatasetVersionId);
const PROD_A = (
  deriveStableId('MedicationProduct', SOURCE_KEY, 'SP-A') as {
    ok: true;
    id: MedicationProductId;
  }
).id;
const PROD_B = (
  deriveStableId('MedicationProduct', SOURCE_KEY, 'SP-B') as {
    ok: true;
    id: MedicationProductId;
  }
).id;
const ING_A = (
  deriveStableId('ActiveIngredient', SOURCE_KEY, 'AI-A') as {
    ok: true;
    id: ActiveIngredientId;
  }
).id;
const ING_B = (
  deriveStableId('ActiveIngredient', SOURCE_KEY, 'AI-B') as {
    ok: true;
    id: ActiveIngredientId;
  }
).id;
const ING_C = (
  deriveStableId('ActiveIngredient', SOURCE_KEY, 'AI-C') as {
    ok: true;
    id: ActiveIngredientId;
  }
).id;

const generation: LocalDatasetGeneration = {
  generationId: GENERATION_ID,
  dataset: 'synthetic-medication-catalogue',
  version: 'synthetic-2026-10',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: [],
  publishedAt: '2026-10-06T00:00:00.000Z',
  importedAt: '2026-10-06T00:00:00.000Z',
  downloadedAt: new Date().toISOString(),
  checksum: 'syn-checksum',
  coverage: 'Synthetic fixture.',
  recordCounts: { products: 2 },
  synthetic: true,
};

const readyState: DatasetUpdateState = { status: 'ready', generation };
const readyDataset: DatasetStateSource = {
  getState: () => readyState,
  subscribe: () => () => {},
};

const providerInfo: InteractionProviderInfo = {
  descriptor: {
    providerId: SYNTHETIC_INTERACTION_PROVIDER_ID,
    sourceId: SYNTHETIC_INTERACTION_SOURCE_ID as DataSourceId,
    sourceVersion: SYNTHETIC_INTERACTION_SOURCE_VERSION,
    availability: 'offline-licensed',
    capabilities: { evaluableContextLimitations: [] },
    rightsStatus: 'permitted',
  },
  displayName: SYNTHETIC_INTERACTION_PROVIDER_NAME,
  synthetic: true,
  clinicallyApproved: false,
};

const emptySearch: MedicationSearchService = {
  search: async () => ({
    generationId: GENERATION_ID,
    results: [],
    total: 0,
    truncated: false,
    indexedProductCount: 0,
    indexDurationMilliseconds: 0,
    searchDurationMilliseconds: 0,
  }),
};

function stubService(
  evaluation: InteractionEvaluation,
): InteractionCheckService {
  const selection: readonly SelectedInteractionItem[] = [
    {
      kind: 'product',
      productId: PROD_A,
      label: 'Fictivol 500 mg',
      datasetVersionId: GENERATION_ID,
    },
    {
      kind: 'product',
      productId: PROD_B,
      label: 'Placebex Combo',
      datasetVersionId: GENERATION_ID,
    },
  ];
  const outcome: InteractionCheckOutcome = {
    kind: 'evaluated',
    evaluation,
    generation,
    provider: providerInfo,
    productNames: {
      [PROD_A]: 'Fictivol 500 mg',
      [PROD_B]: 'Placebex Combo',
    },
    ingredientNames: {
      [ING_A]: 'Fictivolinum',
      [ING_B]: 'Placebexium',
      [ING_C]: 'Synthetinum',
    },
  };
  return {
    maxItems: 40,
    maxPairs: 780,
    providerInfo: () => providerInfo,
    getSelection: () => selection,
    subscribeSelection: () => () => {},
    addProduct: () => ({ status: 'added', count: 2 }),
    addIngredient: () => ({ status: 'added', count: 2 }),
    removeItem: () => {},
    clearSelection: () => {},
    searchIngredients: async () => [],
    evaluate: async () => outcome,
  };
}

function baseEvaluation(
  overrides: Partial<InteractionEvaluation>,
): InteractionEvaluation {
  return {
    datasetVersionId: GENERATION_ID,
    selectedProductToIngredientMappings: [
      { productId: PROD_A, ingredientIds: [ING_A] },
      { productId: PROD_B, ingredientIds: [ING_B, ING_C] },
    ],
    directIngredientIds: [],
    evaluatedIngredientIds: [ING_A, ING_B, ING_C],
    unresolvedInputs: [],
    duplicateExposure: [],
    evaluatedPairCoverage: [
      {
        pair: [ING_A, ING_B],
        status: 'covered-no-record',
        providerId: SYNTHETIC_INTERACTION_PROVIDER_ID,
        sourceId: SYNTHETIC_INTERACTION_SOURCE_ID as DataSourceId,
        sourceVersion: SYNTHETIC_INTERACTION_SOURCE_VERSION,
      },
    ],
    sourceVersions: [
      {
        providerId: SYNTHETIC_INTERACTION_PROVIDER_ID,
        sourceId: SYNTHETIC_INTERACTION_SOURCE_ID as DataSourceId,
        sourceVersion: SYNTHETIC_INTERACTION_SOURCE_VERSION,
      },
    ],
    generatedAt: '2026-10-12T00:00:00.000Z',
    status: 'no-reported-record',
    interactionIds: [],
    interactions: [],
    inactiveRecords: [],
    evidence: [],
    coverageComplete: true,
    incompleteReasons: [],
    ...overrides,
  };
}

describe('InteractionsPage', () => {
  it('renders reported interactions, combination expansion, duplicate exposure, provenance, and missing-field indicators', async () => {
    const user = userEvent.setup();
    const evaluation = baseEvaluation({
      status: 'reported',
      duplicateExposure: [
        {
          ingredientId: ING_A,
          productIds: [PROD_A, PROD_B],
          directInput: false,
        },
      ],
      evaluatedPairCoverage: [
        {
          pair: [ING_A, ING_B],
          status: 'reported',
          providerId: SYNTHETIC_INTERACTION_PROVIDER_ID,
          sourceId: SYNTHETIC_INTERACTION_SOURCE_ID as DataSourceId,
          sourceVersion: SYNTHETIC_INTERACTION_SOURCE_VERSION,
        },
      ],
      interactionIds: ['syn-ix-1'],
      interactions: [
        {
          id: 'syn-ix-1',
          ingredientAId: ING_A,
          ingredientBId: ING_B,
          severity: 'Major (synthetic source term)',
          clinicalEffect: 'Fictional bleeding marker elevation.',
          management: 'Monitor fictional marker.',
          contextLimitations: [],
          evidenceIds: [],
          sourceId: SYNTHETIC_INTERACTION_SOURCE_ID as DataSourceId,
          sourceVersion: SYNTHETIC_INTERACTION_SOURCE_VERSION,
          datasetVersionId: GENERATION_ID,
          lastUpdated: '2026-10-06T00:00:00.000Z',
          recordStatus: 'current',
          updateHistory: [],
        },
      ],
    });

    render(
      <MemoryRouter>
        <InteractionsPage
          dataset={readyDataset}
          search={emptySearch}
          interactions={stubService(evaluation)}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByText(
        /Nonclinical development provider: results are synthetic and must not guide patient care/,
      ),
    ).toBeVisible();

    await user.click(
      screen.getByRole('button', { name: 'Evaluate interactions' }),
    );

    expect(
      await screen.findByText(/Status: Reported interactions/),
    ).toBeVisible();
    expect(
      screen.getByText(
        /No reported interaction within evaluated coverage is not proof of safety/,
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('heading', {
        name: /Duplicate ingredient exposure \(separate from drug–drug interactions\)/,
      }),
    ).toBeVisible();
    expect(screen.getByText(/\(combination product\)/)).toBeVisible();
    expect(
      screen.getByRole('heading', { name: 'Fictivolinum + Placebexium' }),
    ).toBeVisible();
    expect(screen.getByText('Major (synthetic source term)')).toBeVisible();
    expect(
      screen.getAllByText('Not provided by source').length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/synthetic-2026-10/).length).toBeGreaterThan(0);
  });

  it('renders honest no-reported-record state without safe wording', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <InteractionsPage
          dataset={readyDataset}
          search={emptySearch}
          interactions={stubService(baseEvaluation({}))}
        />
      </MemoryRouter>,
    );

    await user.click(
      screen.getByRole('button', { name: 'Evaluate interactions' }),
    );

    expect(
      await screen.findByText(
        /Status: No reported interaction within evaluated coverage/,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/Absence of a reported record is not proof of safety/),
    ).toBeVisible();
  });

  it('renders explicit incomplete coverage and pair limit exceeded without silent truncation', async () => {
    const user = userEvent.setup();
    const evaluation = baseEvaluation({
      status: 'incomplete',
      coverageComplete: false,
      evaluatedPairCoverage: [],
      incompleteReasons: ['pair-limit-exceeded'],
      pairLimit: {
        status: 'too-many-pairs',
        ingredientCount: 41,
        pairCount: 820,
        maxPairs: 780,
        pairs: [],
      },
    });
    render(
      <MemoryRouter>
        <InteractionsPage
          dataset={readyDataset}
          search={emptySearch}
          interactions={stubService(evaluation)}
        />
      </MemoryRouter>,
    );

    await user.click(
      screen.getByRole('button', { name: 'Evaluate interactions' }),
    );

    expect(
      await screen.findByText(/Status: Incomplete coverage/),
    ).toBeVisible();
    expect(
      screen.getByText(/Evaluation stopped without silently truncating pairs/),
    ).toBeVisible();
  });

  it('renders explicit unavailable state when offline with an online-only provider', async () => {
    const user = userEvent.setup();
    const evaluation = baseEvaluation({
      status: 'unavailable',
      coverageComplete: false,
      evaluatedPairCoverage: [],
      unavailableReason: 'online-required',
    });
    render(
      <MemoryRouter>
        <InteractionsPage
          dataset={readyDataset}
          search={emptySearch}
          interactions={stubService(evaluation)}
        />
      </MemoryRouter>,
    );

    await user.click(
      screen.getByRole('button', { name: 'Evaluate interactions' }),
    );

    expect(await screen.findByText(/Status: Unavailable/)).toBeVisible();
    expect(
      screen.getByText(
        /requires an online connection while the device is offline/,
      ),
    ).toBeVisible();
  });
});
