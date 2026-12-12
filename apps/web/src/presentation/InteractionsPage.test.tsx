// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canonicalPair,
  deriveStableId,
  MISSING,
  presentField,
  type ActiveIngredient,
  type ActiveIngredientId,
  type DatasetStateSource,
  type DatasetUpdateState,
  type DatasetVersionId,
  type LocalDatasetGeneration,
  type MedicationProductId,
} from '@intermed/domain';
import type {
  InteractionCheckerService,
  InteractionCheckOutcome,
  InteractionProviderStatus,
} from '../application/interaction-checker';
import type { MedicationSearchService } from '../application/medication-search';
import { InteractionSelectionProvider } from './interaction-selection';
import { InteractionsPage } from './InteractionsPage';

afterEach(cleanup);

function mustId<
  K extends
    'DataSource' | 'DatasetVersion' | 'ActiveIngredient' | 'MedicationProduct',
>(kind: K, key: string) {
  const result = deriveStableId(kind, 'source.synthetic', key);
  if (!result.ok) throw new Error(`Invalid id ${kind}:${key}`);
  return result.id;
}

const SOURCE_ID = mustId('DataSource', 'source.synthetic.ddi');
const DATASET_VERSION_ID = mustId('DatasetVersion', 'gen-v2');
const WARFARIN_ID = mustId('ActiveIngredient', 'AI-WARFARIN');
const AMOXICILLIN_ID = mustId('ActiveIngredient', 'AI-AMOXICILLIN');
const CLAVULANIC_ID = mustId('ActiveIngredient', 'AI-CLAVULANIC');
const PRODUCT_WARFARIN = mustId('MedicationProduct', 'SP-WARFARIN');
const PRODUCT_COAMOXICLAV = mustId('MedicationProduct', 'SP-COAMOXICLAV');
const PRODUCT_AMOXICILLIN = mustId('MedicationProduct', 'SP-AMOXICILLIN');

const generation: LocalDatasetGeneration = {
  generationId: DATASET_VERSION_ID,
  dataset: 'synthetic-medication-catalogue',
  version: '2026-10-08',
  schemaVersion: 'medication-catalogue-1',
  sourceIds: [SOURCE_ID],
  publishedAt: '2026-10-08T00:00:00.000Z',
  importedAt: '2026-10-08T00:00:00.000Z',
  downloadedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
  checksum: 'synthetic-checksum',
  coverage: 'Synthetic test fixture',
  recordCounts: { products: 3 },
  synthetic: true,
};

const readyDatasetState: DatasetUpdateState = { status: 'ready', generation };
const readyDataset: DatasetStateSource = {
  getState: () => readyDatasetState,
  subscribe: () => () => {},
};

const syntheticProviderStatus: InteractionProviderStatus = {
  status: 'available',
  providerId: 'synthetic-ddi-local',
  sourceId: SOURCE_ID,
  sourceVersion: 'Synthetic DDI Fixture v1.0',
  availability: 'offline-licensed',
  rightsStatus: 'permitted',
  synthetic: true,
  clinicalReleaseApproved: false,
};

const emptySearch: MedicationSearchService = {
  search: async () => ({
    generationId: DATASET_VERSION_ID,
    results: [],
    total: 0,
    truncated: false,
    indexedProductCount: 0,
    indexDurationMilliseconds: 0,
    searchDurationMilliseconds: 0,
  }),
};

const sampleIngredients: readonly ActiveIngredient[] = [
  {
    id: WARFARIN_ID,
    preferredName: 'Warfarin',
    originalNames: ['Warfarin'],
    dci: presentField('Warfarin'),
    saltOrForm: MISSING,
    synonyms: [],
    externalMappings: [],
    sourceId: SOURCE_ID,
    sourceVersion: 'v1',
    datasetVersionId: DATASET_VERSION_ID,
    sourceRecordKey: 'AI-WARFARIN',
  },
  {
    id: AMOXICILLIN_ID,
    preferredName: 'Amoxicillin',
    originalNames: ['Amoxicillin'],
    dci: presentField('Amoxicillin'),
    saltOrForm: MISSING,
    synonyms: [],
    externalMappings: [],
    sourceId: SOURCE_ID,
    sourceVersion: 'v1',
    datasetVersionId: DATASET_VERSION_ID,
    sourceRecordKey: 'AI-AMOXICILLIN',
  },
  {
    id: CLAVULANIC_ID,
    preferredName: 'Clavulanic acid',
    originalNames: ['Clavulanic acid'],
    dci: presentField('Clavulanic acid'),
    saltOrForm: MISSING,
    synonyms: [],
    externalMappings: [],
    sourceId: SOURCE_ID,
    sourceVersion: 'v1',
    datasetVersionId: DATASET_VERSION_ID,
    sourceRecordKey: 'AI-CLAVULANIC',
  },
];

describe('InteractionsPage', () => {
  it('displays synthetic banner, product expansion, duplicate exposure, reported interaction details, and covered-no-record disclaimer', async () => {
    const pairWA = canonicalPair(WARFARIN_ID, AMOXICILLIN_ID);
    const pairWC = canonicalPair(WARFARIN_ID, CLAVULANIC_ID);
    const pairAC = canonicalPair(AMOXICILLIN_ID, CLAVULANIC_ID);

    const readyOutcome: InteractionCheckOutcome = {
      status: 'ready',
      generationId: DATASET_VERSION_ID,
      generation,
      provider: syntheticProviderStatus,
      productNames: {
        [PRODUCT_WARFARIN]: 'Warfarin Sodium 5 mg',
        [PRODUCT_COAMOXICLAV]: 'Co-Amoxiclav 875/125 mg',
        [PRODUCT_AMOXICILLIN]: 'Amoxicillin 500 mg',
      },
      ingredientNames: {
        [WARFARIN_ID]: 'Warfarin',
        [AMOXICILLIN_ID]: 'Amoxicillin',
        [CLAVULANIC_ID]: 'Clavulanic acid',
      },
      disagreements: [],
      evaluation: {
        datasetVersionId: DATASET_VERSION_ID,
        selectedProductToIngredientMappings: [
          { productId: PRODUCT_WARFARIN, ingredientIds: [WARFARIN_ID] },
          {
            productId: PRODUCT_COAMOXICLAV,
            ingredientIds: [AMOXICILLIN_ID, CLAVULANIC_ID],
          },
          { productId: PRODUCT_AMOXICILLIN, ingredientIds: [AMOXICILLIN_ID] },
        ],
        directIngredientIds: [],
        evaluatedIngredientIds: [WARFARIN_ID, AMOXICILLIN_ID, CLAVULANIC_ID],
        unresolvedInputs: [],
        duplicateExposure: [
          {
            ingredientId: AMOXICILLIN_ID,
            productIds: [PRODUCT_COAMOXICLAV, PRODUCT_AMOXICILLIN],
            directInput: false,
          },
        ],
        evaluatedPairCoverage: [
          {
            pair: pairWA,
            status: 'reported',
            providerId: 'synthetic-ddi-local',
            sourceId: SOURCE_ID,
            sourceVersion: 'Synthetic DDI Fixture v1.0',
          },
          {
            pair: pairWC,
            status: 'covered-no-record',
            providerId: 'synthetic-ddi-local',
            sourceId: SOURCE_ID,
            sourceVersion: 'Synthetic DDI Fixture v1.0',
          },
          {
            pair: pairAC,
            status: 'covered-no-record',
            providerId: 'synthetic-ddi-local',
            sourceId: SOURCE_ID,
            sourceVersion: 'Synthetic DDI Fixture v1.0',
          },
        ],
        sourceVersions: [
          {
            providerId: 'synthetic-ddi-local',
            sourceId: SOURCE_ID,
            sourceVersion: 'Synthetic DDI Fixture v1.0',
          },
        ],
        generatedAt: '2026-10-10T00:00:00.000Z',
        status: 'reported',
        interactionIds: ['syn-ddi-1'],
        interactions: [
          {
            id: 'syn-ddi-1',
            ingredientAId: pairWA[0],
            ingredientBId: pairWA[1],
            severity: 'Major',
            clinicalEffect: 'Increased anticoagulant effect and bleeding risk.',
            mechanism: 'Altered gut flora reducing vitamin K synthesis.',
            management:
              'Monitor INR closely during and after co-administration.',
            monitoring: 'INR within 3–5 days of starting or stopping.',
            alternatives:
              'Consider alternative antibiotic if clinically appropriate.',
            contextLimitations: [],
            evidenceIds: [],
            sourceId: SOURCE_ID,
            sourceVersion: 'Synthetic DDI Fixture v1.0',
            datasetVersionId: DATASET_VERSION_ID,
            lastUpdated: '2026-10-08T00:00:00.000Z',
            recordStatus: 'current',
            updateHistory: [],
          },
        ],
        inactiveRecords: [],
        evidence: [],
        coverageComplete: true,
        incompleteReasons: [],
      },
    };

    const checker: InteractionCheckerService = {
      getProviderStatus: () => syntheticProviderStatus,
      listSelectableIngredients: async () => sampleIngredients,
      evaluate: vi.fn(async () => readyOutcome),
    };

    render(
      <MemoryRouter>
        <InteractionSelectionProvider
          initialProducts={[
            { id: PRODUCT_WARFARIN, displayName: 'Warfarin Sodium 5 mg' },
            { id: PRODUCT_COAMOXICLAV, displayName: 'Co-Amoxiclav 875/125 mg' },
            { id: PRODUCT_AMOXICILLIN, displayName: 'Amoxicillin 500 mg' },
          ]}
        >
          <InteractionsPage
            dataset={readyDataset}
            search={emptySearch}
            interactionChecker={checker}
            schemaVersion={2}
          />
        </InteractionSelectionProvider>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: 'Multi-drug interaction checker' }),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Synthetic development provider · Local store v2 · Not for clinical use',
      ),
    ).toBeVisible();

    await waitFor(() => {
      expect(screen.getByText('Major (source vocabulary)')).toBeVisible();
    });

    expect(
      screen.getByText('(3 items · 3 unique ingredients · 3 pairs)'),
    ).toBeVisible();
    expect(screen.getByText('Expanded: Warfarin')).toBeVisible();
    expect(
      screen.getByText('Expanded combination: Amoxicillin + Clavulanic acid'),
    ).toBeVisible();
    expect(
      screen.getByText(/Amoxicillin appears in 2 selected products/),
    ).toBeVisible();
    expect(
      screen.getByText('Increased anticoagulant effect and bleeding risk.'),
    ).toBeVisible();
    expect(
      screen.getByText('Altered gut flora reducing vitamin K synthesis.'),
    ).toBeVisible();
    expect(
      screen.getByText(
        'No reported interaction within evaluated coverage — not proof of safety.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText('3 of 3 pairs evaluated · Local offline provider'),
    ).toBeVisible();
    // Never render a "safe" banner
    expect(
      screen.queryByText(/no interactions — safe/i),
    ).not.toBeInTheDocument();
  });

  it('allows adding direct active ingredients from the tray search and removing items', async () => {
    const user = userEvent.setup();
    const evaluate = vi.fn(
      async ({
        ingredientIds = [],
      }: {
        productIds: readonly MedicationProductId[];
        ingredientIds?: readonly ActiveIngredientId[];
      }): Promise<InteractionCheckOutcome> => ({
        status: 'ready',
        generationId: DATASET_VERSION_ID,
        generation,
        provider: syntheticProviderStatus,
        productNames: {},
        ingredientNames: {
          [WARFARIN_ID]: 'Warfarin',
          [AMOXICILLIN_ID]: 'Amoxicillin',
        },
        disagreements: [],
        evaluation: {
          datasetVersionId: DATASET_VERSION_ID,
          selectedProductToIngredientMappings: [],
          directIngredientIds: ingredientIds,
          evaluatedIngredientIds: ingredientIds,
          unresolvedInputs: [],
          duplicateExposure: [],
          evaluatedPairCoverage: [],
          sourceVersions: [],
          generatedAt: '2026-10-10T00:00:00.000Z',
          status: 'incomplete',
          interactionIds: [],
          interactions: [],
          inactiveRecords: [],
          evidence: [],
          coverageComplete: false,
          incompleteReasons: ['no-pairs-to-evaluate'],
        },
      }),
    );

    const checker: InteractionCheckerService = {
      getProviderStatus: () => syntheticProviderStatus,
      listSelectableIngredients: async () => sampleIngredients,
      evaluate,
    };

    render(
      <MemoryRouter>
        <InteractionSelectionProvider>
          <InteractionsPage
            dataset={readyDataset}
            search={emptySearch}
            interactionChecker={checker}
            schemaVersion={2}
          />
        </InteractionSelectionProvider>
      </MemoryRouter>,
    );

    const input = screen.getByLabelText('Add medication or active ingredient');
    await user.type(input, 'Warf');
    const addButton = await screen.findByRole('button', { name: 'Add' });
    await user.click(addButton);

    expect(screen.getByText('Direct active ingredient')).toBeVisible();
    const removeButton = screen.getByRole('button', {
      name: 'Remove Warfarin from interaction check',
    });
    await user.click(removeButton);

    expect(
      screen.queryByText('Direct active ingredient'),
    ).not.toBeInTheDocument();
  });

  it('surfaces pair-limit exceeded alerts, source disagreements, and unresolved inputs without silent truncation', async () => {
    const pairWA = canonicalPair(WARFARIN_ID, AMOXICILLIN_ID);
    const outcome: InteractionCheckOutcome = {
      status: 'ready',
      generationId: DATASET_VERSION_ID,
      generation,
      provider: syntheticProviderStatus,
      productNames: { [PRODUCT_WARFARIN]: 'Warfarin Sodium 5 mg' },
      ingredientNames: {
        [WARFARIN_ID]: 'Warfarin',
        [AMOXICILLIN_ID]: 'Amoxicillin',
      },
      disagreements: [
        {
          pair: pairWA,
          reasons: ['severity-terms-differ'],
          severityTerms: [
            {
              providerId: 'provider-a',
              sourceId: SOURCE_ID,
              sourceVersion: 'v1',
              severity: 'Major',
            },
            {
              providerId: 'provider-b',
              sourceId: SOURCE_ID,
              sourceVersion: 'v2',
              severity: 'Moderate',
            },
          ],
        },
      ],
      evaluation: {
        datasetVersionId: DATASET_VERSION_ID as DatasetVersionId,
        selectedProductToIngredientMappings: [],
        directIngredientIds: [WARFARIN_ID, AMOXICILLIN_ID],
        evaluatedIngredientIds: [WARFARIN_ID, AMOXICILLIN_ID],
        unresolvedInputs: [
          {
            productId: PRODUCT_WARFARIN,
            reason: 'unresolved-mapping',
          },
        ],
        duplicateExposure: [],
        evaluatedPairCoverage: [],
        sourceVersions: [],
        generatedAt: '2026-10-10T00:00:00.000Z',
        status: 'incomplete',
        interactionIds: [],
        interactions: [],
        inactiveRecords: [],
        evidence: [],
        coverageComplete: false,
        incompleteReasons: ['pair-limit-exceeded', 'unresolved-inputs'],
        pairLimit: {
          status: 'too-many-pairs',
          ingredientCount: 41,
          pairCount: 820,
          maxPairs: 780,
          pairs: [],
        },
      },
    };

    const checker: InteractionCheckerService = {
      getProviderStatus: () => syntheticProviderStatus,
      listSelectableIngredients: async () => sampleIngredients,
      evaluate: vi.fn(async () => outcome),
    };

    render(
      <MemoryRouter>
        <InteractionSelectionProvider
          initialIngredients={[
            { id: WARFARIN_ID, displayName: 'Warfarin' },
            { id: AMOXICILLIN_ID, displayName: 'Amoxicillin' },
          ]}
        >
          <InteractionsPage
            dataset={readyDataset}
            search={emptySearch}
            interactionChecker={checker}
            schemaVersion={2}
          />
        </InteractionSelectionProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Pair evaluation limit exceeded')).toBeVisible();
    });
    expect(
      screen.getByText(/820 unordered pairs exceed the maximum of 780/),
    ).toBeVisible();
    expect(screen.getByText('Unresolved inputs')).toBeVisible();
    expect(
      screen.getByText(/unmapped or unresolved active ingredient records/),
    ).toBeVisible();
  });
});
