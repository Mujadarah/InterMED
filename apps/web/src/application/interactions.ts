import {
  evaluateInteractions,
  foldForMedicationSearch,
  MEDICATION_CATALOGUE_SCHEMA_VERSION,
  MISSING,
  normalizeMedicationSearchQuery,
  presentField,
  type ActiveIngredient,
  type ActiveIngredientId,
  type DataSourceId,
  type DatasetRecordCounts,
  type DatasetVersion,
  type DatasetVersionId,
  type DrugInteractionProvider,
  type GenerationReader,
  type InteractionEvaluation,
  type LocalDatasetGeneration,
  type MedicationCatalogueSnapshot,
  type MedicationIngredient,
  type MedicationProduct,
  type MedicationProductId,
  type ProviderDescriptor,
} from '@intermed/domain';

export const MIN_INTERACTION_ITEMS = 2;
export const MAX_INTERACTION_ITEMS = 40;
/** 40 distinct substances produce 40 * 39 / 2 = 780 unique pairs. */
export const DEFAULT_MAX_INTERACTION_PAIRS = 780;

export type SelectedInteractionItem =
  | {
      readonly kind: 'product';
      readonly productId: MedicationProductId;
      readonly label: string;
      readonly datasetVersionId: DatasetVersionId | null;
    }
  | {
      readonly kind: 'ingredient';
      readonly ingredientId: ActiveIngredientId;
      readonly label: string;
      readonly datasetVersionId: DatasetVersionId | null;
    };

export interface InteractionProviderInfo {
  readonly descriptor: ProviderDescriptor;
  readonly displayName: string;
  readonly synthetic: boolean;
  readonly clinicallyApproved: boolean;
}

export type AddSelectionResult =
  | { readonly status: 'added'; readonly count: number }
  | { readonly status: 'already-selected'; readonly count: number }
  | { readonly status: 'limit-reached'; readonly count: number }
  | { readonly status: 'unavailable'; readonly count: number };

export interface IngredientSearchMatch {
  readonly ingredient: ActiveIngredient;
}

export type InteractionCheckOutcome =
  | {
      readonly kind: 'evaluated';
      readonly evaluation: InteractionEvaluation;
      readonly generation: LocalDatasetGeneration;
      readonly provider: InteractionProviderInfo;
      readonly productNames: Readonly<Record<string, string>>;
      readonly ingredientNames: Readonly<Record<string, string>>;
    }
  | { readonly kind: 'no-dataset' }
  | { readonly kind: 'dataset-changed' };

export interface InteractionCheckService {
  readonly maxItems: number;
  readonly maxPairs: number;
  providerInfo(): InteractionProviderInfo | null;
  getSelection(): readonly SelectedInteractionItem[];
  subscribeSelection(listener: () => void): () => void;
  addProduct(input: {
    readonly productId: MedicationProductId;
    readonly label: string;
    readonly datasetVersionId: DatasetVersionId | null;
  }): AddSelectionResult;
  addIngredient(input: {
    readonly ingredientId: ActiveIngredientId;
    readonly label: string;
    readonly datasetVersionId: DatasetVersionId | null;
  }): AddSelectionResult;
  removeItem(kind: 'product' | 'ingredient', id: string): void;
  clearSelection(): void;
  searchIngredients(query: string): Promise<readonly IngredientSearchMatch[]>;
  evaluate(options?: {
    readonly online?: boolean;
  }): Promise<InteractionCheckOutcome>;
}

export interface InteractionCheckDependencies {
  readonly activeGenerationId: () => string | null;
  readonly openReader: () => Promise<GenerationReader | null>;
  readonly provider: DrugInteractionProvider;
  readonly providerDisplayName: string;
  readonly synthetic: boolean;
  readonly clinicallyApproved: boolean;
  readonly maxItems?: number;
  readonly maxPairs?: number;
  readonly now?: () => string;
}

const EMPTY_COUNTS: DatasetRecordCounts = {
  dataSources: 0,
  datasetVersions: 0,
  products: 0,
  activeIngredients: 0,
  medicationIngredients: 0,
  atcCodes: 0,
  dosageForms: 0,
  manufacturers: 0,
  marketingAuthorizationHolders: 0,
  regulatoryDocuments: 0,
};

function datasetVersionFromGeneration(
  generation: LocalDatasetGeneration,
): DatasetVersion {
  return {
    id: generation.generationId as DatasetVersionId,
    dataset: generation.dataset,
    sourceIds: generation.sourceIds as readonly DataSourceId[],
    upstreamVersion: MISSING,
    version: generation.version,
    publishedAt:
      generation.publishedAt !== null
        ? presentField(generation.publishedAt)
        : MISSING,
    upstreamPublishedAt: MISSING,
    importedAt: generation.importedAt,
    checksum: generation.checksum,
    schemaVersion: MEDICATION_CATALOGUE_SCHEMA_VERSION,
    minimumClientVersion: '0.0.0',
    recordCounts: EMPTY_COUNTS,
    coverage: generation.coverage,
    rightsApprovalReference: 'not-approved',
    clinicalReviewReference: 'not-reviewed',
    previousVersionId: MISSING,
    status: 'published',
  };
}

function itemKey(item: SelectedInteractionItem): string {
  return item.kind === 'product'
    ? `product:${item.productId}`
    : `ingredient:${item.ingredientId}`;
}

function matchesIngredientQuery(
  ingredient: ActiveIngredient,
  foldedQuery: string,
): boolean {
  if (foldForMedicationSearch(ingredient.preferredName).includes(foldedQuery))
    return true;
  if (
    ingredient.dci.status === 'present' &&
    foldForMedicationSearch(ingredient.dci.value).includes(foldedQuery)
  )
    return true;
  return ingredient.synonyms.some((synonym) =>
    foldForMedicationSearch(synonym).includes(foldedQuery),
  );
}

/**
 * Ephemeral in-memory interaction check service.
 * Selected medications and active ingredients live only in memory for the
 * active browser session and are never persisted to IndexedDB, localStorage,
 * sessionStorage, or any remote server.
 */
export function createInteractionCheckService(
  dependencies: InteractionCheckDependencies,
): InteractionCheckService {
  const maxItems = dependencies.maxItems ?? MAX_INTERACTION_ITEMS;
  const maxPairs = dependencies.maxPairs ?? DEFAULT_MAX_INTERACTION_PAIRS;
  const listeners = new Set<() => void>();
  let selection: readonly SelectedInteractionItem[] = [];
  let cachedIngredients: {
    readonly generationId: string;
    readonly items: readonly ActiveIngredient[];
  } | null = null;

  function notify(): void {
    for (const listener of [...listeners]) listener();
  }

  function providerInfo(): InteractionProviderInfo {
    return {
      descriptor: dependencies.provider.describe(),
      displayName: dependencies.providerDisplayName,
      synthetic: dependencies.synthetic,
      clinicallyApproved: dependencies.clinicallyApproved,
    };
  }

  function addItem(item: SelectedInteractionItem): AddSelectionResult {
    const key = itemKey(item);
    if (selection.some((existing) => itemKey(existing) === key))
      return { status: 'already-selected', count: selection.length };
    if (selection.length >= maxItems)
      return { status: 'limit-reached', count: selection.length };
    selection = [...selection, item];
    notify();
    return { status: 'added', count: selection.length };
  }

  async function loadIngredientsFor(
    generationId: string,
  ): Promise<readonly ActiveIngredient[]> {
    if (cachedIngredients?.generationId === generationId)
      return cachedIngredients.items;
    const reader = await dependencies.openReader();
    if (!reader) return [];
    try {
      if (
        reader.generationId !== generationId ||
        dependencies.activeGenerationId() !== generationId
      )
        return [];
      const items = await reader.ingredientsByDciPrefix('');
      if (dependencies.activeGenerationId() !== generationId) return [];
      cachedIngredients = { generationId, items };
      return items;
    } finally {
      reader.release();
    }
  }

  return {
    maxItems,
    maxPairs,
    providerInfo,
    getSelection: () => selection,
    subscribeSelection: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    addProduct: (input) =>
      addItem({
        kind: 'product',
        productId: input.productId,
        label: input.label,
        datasetVersionId: input.datasetVersionId,
      }),
    addIngredient: (input) =>
      addItem({
        kind: 'ingredient',
        ingredientId: input.ingredientId,
        label: input.label,
        datasetVersionId: input.datasetVersionId,
      }),
    removeItem: (kind, id) => {
      const targetKey = `${kind}:${id}`;
      const next = selection.filter((item) => itemKey(item) !== targetKey);
      if (next.length === selection.length) return;
      selection = next;
      notify();
    },
    clearSelection: () => {
      if (selection.length === 0) return;
      selection = [];
      notify();
    },
    searchIngredients: async (query) => {
      const normalized = normalizeMedicationSearchQuery(query);
      if (!normalized) return [];
      const generationId = dependencies.activeGenerationId();
      if (!generationId) return [];
      const folded = foldForMedicationSearch(normalized);
      const ingredients = await loadIngredientsFor(generationId);
      return ingredients
        .filter((ingredient) => matchesIngredientQuery(ingredient, folded))
        .slice(0, 12)
        .map((ingredient) => ({ ingredient }));
    },
    evaluate: async (options = {}) => {
      const generationId = dependencies.activeGenerationId();
      if (!generationId) return { kind: 'no-dataset' };
      const reader = await dependencies.openReader();
      if (!reader) return { kind: 'no-dataset' };

      try {
        if (
          reader.generationId !== generationId ||
          dependencies.activeGenerationId() !== generationId
        )
          return { kind: 'dataset-changed' };

        const productIds = selection
          .filter(
            (
              item,
            ): item is Extract<SelectedInteractionItem, { kind: 'product' }> =>
              item.kind === 'product',
          )
          .map((item) => item.productId);
        const directIngredientIds = selection
          .filter(
            (
              item,
            ): item is Extract<
              SelectedInteractionItem,
              { kind: 'ingredient' }
            > => item.kind === 'ingredient',
          )
          .map((item) => item.ingredientId);

        const products: MedicationProduct[] = [];
        const medicationIngredients: MedicationIngredient[] = [];
        const ingredientById = new Map<ActiveIngredientId, ActiveIngredient>();
        const productNames: Record<string, string> = {};
        const ingredientNames: Record<string, string> = {};

        for (const item of selection) {
          if (item.kind === 'product')
            productNames[item.productId] = item.label;
          else ingredientNames[item.ingredientId] = item.label;
        }

        for (const productId of productIds) {
          const [product, joins] = await Promise.all([
            reader.product(productId),
            reader.productIngredients(productId),
          ]);
          if (product) {
            products.push(product);
            productNames[product.id] = product.commercialName;
          }
          for (const join of joins) {
            medicationIngredients.push(join);
            if (
              join.ingredientId.status === 'present' &&
              !ingredientById.has(join.ingredientId.value)
            ) {
              const linked = await reader.ingredient(join.ingredientId.value);
              if (linked) {
                ingredientById.set(linked.id, linked);
                ingredientNames[linked.id] = linked.preferredName;
              }
            }
          }
        }

        for (const ingredientId of directIngredientIds) {
          if (ingredientById.has(ingredientId)) continue;
          const direct = await reader.ingredient(ingredientId);
          if (direct) {
            ingredientById.set(direct.id, direct);
            ingredientNames[direct.id] = direct.preferredName;
          }
        }

        if (dependencies.activeGenerationId() !== generationId)
          return { kind: 'dataset-changed' };

        const datasetVersion = datasetVersionFromGeneration(reader.generation);
        const snapshot: MedicationCatalogueSnapshot = {
          dataSources: [],
          datasetVersions: [datasetVersion],
          products,
          activeIngredients: [...ingredientById.values()],
          medicationIngredients,
          atcCodes: [],
          dosageForms: [],
          manufacturers: [],
          marketingAuthorizationHolders: [],
          regulatoryDocuments: [],
        };

        const evaluation = await evaluateInteractions(
          {
            snapshot,
            productIds,
            ingredientIds: directIngredientIds,
            datasetVersionId: datasetVersion.id,
          },
          dependencies.provider,
          {
            online: options.online ?? true,
            maxPairs,
            ...(dependencies.now ? { now: dependencies.now } : {}),
          },
        );

        return {
          kind: 'evaluated',
          evaluation,
          generation: reader.generation,
          provider: providerInfo(),
          productNames,
          ingredientNames,
        };
      } finally {
        reader.release();
      }
    },
  };
}

const EMPTY_SELECTION: readonly SelectedInteractionItem[] = [];

/** Used only for injected state-only test setups that provide no local reader. */
export const unavailableInteractionCheck: InteractionCheckService = {
  maxItems: MAX_INTERACTION_ITEMS,
  maxPairs: DEFAULT_MAX_INTERACTION_PAIRS,
  providerInfo: () => null,
  getSelection: () => EMPTY_SELECTION,
  subscribeSelection: () => () => {},
  addProduct: () => ({ status: 'unavailable', count: 0 }),
  addIngredient: () => ({ status: 'unavailable', count: 0 }),
  removeItem: () => {},
  clearSelection: () => {},
  searchIngredients: async () => [],
  evaluate: async () => ({ kind: 'no-dataset' }),
};
