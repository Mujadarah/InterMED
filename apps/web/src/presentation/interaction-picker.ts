import {
  createMedicationSearchIndex,
  normalizeMedicationSearchQuery,
  searchMedicationIndex,
  type GenerationReader,
  type MedicationProduct,
  type MedicationProductId,
  type MedicationSearchIndex,
  type MedicationSearchRecord,
} from '@intermed/domain';
import type { InteractionResultData } from './interaction-cards';
import {
  createDisambiguatedSearchResults,
  type DisambiguatedSearchResult,
} from './search-disambiguation';

export interface PickerCandidate {
  readonly record: MedicationSearchRecord;
  readonly productId: MedicationProductId;
  readonly commercialName: string;
  readonly ingredients: string | null;
  readonly strength: string | null;
  readonly dosageForm: string | null;
  readonly route: string | null;
  readonly sourceProductIdSuffix: string | null;
  readonly productIdSuffix: string | null;
  readonly alreadySelected: boolean;
}

export interface SelectedProductSummary {
  readonly productId: MedicationProductId;
  readonly commercialName: string;
  readonly ingredients: string | null;
  readonly strength: string | null;
  readonly dosageForm: string | null;
  readonly route: string | null;
  readonly disambiguator: string | null;
}

export interface PickerSearchOutcome {
  readonly normalizedQuery: string;
  readonly candidates: readonly PickerCandidate[];
  readonly total: number;
  readonly truncated: boolean;
}

function presentText(field: {
  readonly status: string;
  readonly value?: string;
}): string | null {
  if (field.status !== 'present') return null;
  const trimmed = field.value?.trim();
  return trimmed ? trimmed : null;
}

function recordIngredients(record: MedicationSearchRecord): string | null {
  const names = record.ingredientNames
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length > 0) return [...names].sort().join(', ');
  return presentText(record.product.originalDciText);
}

function toPickerCandidate(
  row: DisambiguatedSearchResult,
  selectedSet: ReadonlySet<MedicationProductId>,
  replacingId: MedicationProductId | null,
): PickerCandidate {
  const { record } = row.match;
  const { product } = record;
  return {
    record,
    productId: product.id,
    commercialName: product.commercialName,
    ingredients: recordIngredients(record),
    strength: presentText(product.strengthText),
    dosageForm: record.dosageFormName?.trim() || null,
    route: presentText(product.route),
    sourceProductIdSuffix: row.sourceProductIdSuffix,
    productIdSuffix: row.productIdSuffix,
    alreadySelected: selectedSet.has(product.id) && product.id !== replacingId,
  };
}

/**
 * Load searchable records from the active synthetic generation only.
 * Always releases the pinned reader and rejects non-synthetic generations.
 */
export async function loadSyntheticPickerRecords(
  openReader: () => Promise<GenerationReader | null>,
  generationId: string,
): Promise<readonly MedicationSearchRecord[]> {
  const reader = await openReader();
  if (!reader) throw new Error('No local synthetic fixture');
  try {
    if (reader.generationId !== generationId || !reader.generation.synthetic) {
      throw new Error('Synthetic generation required');
    }
    return await reader.searchRecords();
  } finally {
    reader.release();
  }
}

export function buildPickerIndex(
  records: readonly MedicationSearchRecord[],
): MedicationSearchIndex {
  return createMedicationSearchIndex(records);
}

export function searchSyntheticPicker(
  index: MedicationSearchIndex,
  query: string,
  selectedIds: readonly MedicationProductId[],
  replacingId: MedicationProductId | null,
): PickerSearchOutcome {
  const normalizedQuery = normalizeMedicationSearchQuery(query);
  if (!normalizedQuery) {
    return {
      normalizedQuery: '',
      candidates: [],
      total: 0,
      truncated: false,
    };
  }
  const page = searchMedicationIndex(index, query);
  const disambiguated = createDisambiguatedSearchResults(page.matches);
  const selectedSet = new Set(selectedIds);
  return {
    normalizedQuery,
    candidates: disambiguated.map((row) =>
      toPickerCandidate(row, selectedSet, replacingId),
    ),
    total: page.total,
    truncated: page.truncated,
  };
}

export function formatCandidateMeta(
  item: Pick<
    SelectedProductSummary,
    'ingredients' | 'strength' | 'dosageForm' | 'route'
  >,
): readonly string[] {
  const parts: string[] = [];
  if (item.ingredients) parts.push(`Active: ${item.ingredients}`);
  if (item.strength) parts.push(item.strength);
  if (item.dosageForm) parts.push(item.dosageForm);
  if (item.route) parts.push(`Route: ${item.route}`);
  return parts;
}

export function summaryFromRecord(
  record: MedicationSearchRecord,
): SelectedProductSummary {
  const { product } = record;
  return {
    productId: product.id,
    commercialName: product.commercialName,
    ingredients: recordIngredients(record),
    strength: presentText(product.strengthText),
    dosageForm: record.dosageFormName?.trim() || null,
    route: presentText(product.route),
    disambiguator: null,
  };
}

function summaryFromEvaluatedProduct(
  product: MedicationProduct,
  data: InteractionResultData,
): SelectedProductSummary {
  const mapping = data.evaluation.selectedProductToIngredientMappings.find(
    (entry) => entry.productId === product.id,
  );
  const resolvedNames = (mapping?.ingredientIds ?? [])
    .map((id) => data.ingredients.get(id)?.preferredName?.trim() ?? '')
    .filter(Boolean);
  const ingredients =
    resolvedNames.length > 0
      ? [...new Set(resolvedNames)].sort().join(', ')
      : presentText(product.originalDciText);
  return {
    productId: product.id,
    commercialName: product.commercialName,
    ingredients,
    strength: presentText(product.strengthText),
    dosageForm: null,
    route: presentText(product.route),
    disambiguator: null,
  };
}

export function buildSelectedProductSummaries(
  ids: readonly MedicationProductId[],
  recordsById: ReadonlyMap<MedicationProductId, MedicationSearchRecord>,
  knownSummaries: ReadonlyMap<MedicationProductId, SelectedProductSummary>,
  evaluatedData: InteractionResultData | null,
): readonly SelectedProductSummary[] {
  const evaluatedById = new Map<MedicationProductId, MedicationProduct>(
    (evaluatedData?.products ?? []).map((product) => [product.id, product]),
  );
  const raw = ids.map((id) => {
    const record = recordsById.get(id);
    if (record) return summaryFromRecord(record);
    const evaluated = evaluatedById.get(id);
    if (evaluated && evaluatedData) {
      return summaryFromEvaluatedProduct(evaluated, evaluatedData);
    }
    const known = knownSummaries.get(id);
    if (known) return known;
    return {
      productId: id,
      commercialName: id,
      ingredients: null,
      strength: null,
      dosageForm: null,
      route: null,
      disambiguator: null,
    };
  });

  const signatureFor = (item: SelectedProductSummary) =>
    JSON.stringify([
      item.commercialName,
      item.ingredients,
      item.strength,
      item.dosageForm,
      item.route,
    ]);
  const counts = new Map<string, number>();
  for (const item of raw) {
    const key = signatureFor(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return raw.map((item) => {
    if ((counts.get(signatureFor(item)) ?? 0) <= 1) return item;
    const sourceId =
      recordsById.get(item.productId)?.product.sourceProductId ??
      evaluatedById.get(item.productId)?.sourceProductId ??
      item.productId;
    return { ...item, disambiguator: sourceId };
  });
}

export function applyPickerSelection(
  currentIds: readonly MedicationProductId[],
  pickedId: MedicationProductId,
  replacingId: MedicationProductId | null,
): readonly MedicationProductId[] {
  if (replacingId) {
    const replaced = currentIds.map((id) =>
      id === replacingId ? pickedId : id,
    );
    return [...new Set(replaced)];
  }
  if (currentIds.includes(pickedId)) return currentIds;
  return [...currentIds, pickedId];
}

export function nextActiveOptionIndex(
  currentIndex: number,
  key: string,
  optionCount: number,
): number | null {
  if (optionCount <= 0) return null;
  if (key === 'ArrowDown') {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % optionCount;
  }
  if (key === 'ArrowUp') {
    return currentIndex < 0
      ? optionCount - 1
      : (currentIndex - 1 + optionCount) % optionCount;
  }
  if (key === 'Home') return 0;
  if (key === 'End') return optionCount - 1;
  return null;
}
