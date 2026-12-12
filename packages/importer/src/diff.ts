import type {
  DatasetRecordCounts,
  FieldState,
  MedicationCatalogueSnapshot,
  MedicationIngredient,
  MedicationProduct,
  UnitField,
} from '@intermed/domain';
import { compareKeys } from './keys';
import type { DiffSummary } from './core';

export interface LargeRemovalThresholds {
  largeRemovalCount: number;
  largeRemovalPercent: number;
}

export interface ProductDiff {
  diff: DiffSummary;
  largeRemovalRequired: boolean;
}

/**
 * Compile-time exhaustiveness guard for MedicationProduct fields compared by
 * `productsEqualWithoutNameAndProvenance`. Adding a field to MedicationProduct
 * causes a type error here until the comparator is explicitly updated.
 *
 * Excluded fields:
 * - `commercialName`: compared separately so name-only edits count as `renamed`.
 * - `datasetVersionId`: generation-specific provenance rewritten on every import.
 */
type ComparedProductKey = keyof Omit<
  MedicationProduct,
  'commercialName' | 'datasetVersionId'
>;

const COMPARED_PRODUCT_KEYS: Record<ComparedProductKey, true> = {
  id: true,
  sourceId: true,
  sourceProductId: true,
  cim: true,
  originalDciText: true,
  strengthText: true,
  dosageFormId: true,
  route: true,
  atcCodeIds: true,
  manufacturerIds: true,
  marketingAuthorizationHolderId: true,
  authorizationNumber: true,
  authorizationDate: true,
  authorizationStatus: true,
  presentationOrPackDescription: true,
  regulatoryDocumentIds: true,
  sourceVersion: true,
  firstSeenAt: true,
  lastSeenAt: true,
  status: true,
};
void COMPARED_PRODUCT_KEYS;

/**
 * Compile-time exhaustiveness guard for MedicationIngredient fields compared by
 * `ingredientsEqualWithoutProvenance`. Adding a field to MedicationIngredient
 * causes a type error here until the comparator is explicitly updated.
 *
 * Excluded fields:
 * - `datasetVersionId`: generation-specific provenance rewritten on every import.
 */
type ComparedIngredientKey = keyof Omit<
  MedicationIngredient,
  'datasetVersionId'
>;

const COMPARED_INGREDIENT_KEYS: Record<ComparedIngredientKey, true> = {
  id: true,
  productId: true,
  ingredientId: true,
  sourceIngredientText: true,
  strengthValue: true,
  strengthValueNormalized: true,
  strengthUnit: true,
  denominatorValue: true,
  denominatorValueNormalized: true,
  denominatorUnit: true,
  strengthOriginalText: true,
  mappingStatus: true,
  mappingVersion: true,
  sourceId: true,
  sourceRecordKey: true,
};
void COMPARED_INGREDIENT_KEYS;

/** Typed equality for FieldState<string> (including branded string IDs). */
function fieldStateEqual<T extends string>(
  a: FieldState<T>,
  b: FieldState<T>,
): boolean {
  if (a === b) return true;
  if (a.status === 'missing') return b.status === 'missing';
  if (a.status === 'unknown') {
    return b.status === 'unknown' && a.reason === b.reason;
  }
  return b.status === 'present' && a.value === b.value;
}

/** Typed equality for UnitField across all four discriminated variants. */
function unitFieldEqual(a: UnitField, b: UnitField): boolean {
  if (a === b) return true;
  if (a.status === 'missing') return b.status === 'missing';
  if (a.status === 'unknown') {
    return b.status === 'unknown' && a.reason === b.reason;
  }
  if (a.status === 'invalid') {
    return (
      b.status === 'invalid' &&
      a.sourceText === b.sourceText &&
      a.reason === b.reason
    );
  }
  return b.status === 'present' && a.sourceText === b.sourceText;
}

/** Indexed equality for readonly string arrays (including branded string IDs). */
function stringArrayEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Compare all MedicationProduct fields except commercialName and datasetVersionId. */
function productsEqualWithoutNameAndProvenance(
  a: MedicationProduct,
  b: MedicationProduct,
): boolean {
  if (a === b) return true;
  return (
    a.id === b.id &&
    a.sourceId === b.sourceId &&
    a.sourceProductId === b.sourceProductId &&
    a.sourceVersion === b.sourceVersion &&
    a.firstSeenAt === b.firstSeenAt &&
    a.lastSeenAt === b.lastSeenAt &&
    a.status === b.status &&
    fieldStateEqual(a.cim, b.cim) &&
    fieldStateEqual(a.originalDciText, b.originalDciText) &&
    fieldStateEqual(a.strengthText, b.strengthText) &&
    fieldStateEqual(a.dosageFormId, b.dosageFormId) &&
    fieldStateEqual(a.route, b.route) &&
    fieldStateEqual(
      a.marketingAuthorizationHolderId,
      b.marketingAuthorizationHolderId,
    ) &&
    fieldStateEqual(a.authorizationNumber, b.authorizationNumber) &&
    fieldStateEqual(a.authorizationDate, b.authorizationDate) &&
    fieldStateEqual(a.authorizationStatus, b.authorizationStatus) &&
    fieldStateEqual(
      a.presentationOrPackDescription,
      b.presentationOrPackDescription,
    ) &&
    stringArrayEqual(a.atcCodeIds, b.atcCodeIds) &&
    stringArrayEqual(a.manufacturerIds, b.manufacturerIds) &&
    stringArrayEqual(a.regulatoryDocumentIds, b.regulatoryDocumentIds)
  );
}

/** Compare all MedicationIngredient fields except datasetVersionId. */
function ingredientsEqualWithoutProvenance(
  a: MedicationIngredient,
  b: MedicationIngredient,
): boolean {
  if (a === b) return true;
  return (
    a.id === b.id &&
    a.productId === b.productId &&
    a.sourceIngredientText === b.sourceIngredientText &&
    a.mappingStatus === b.mappingStatus &&
    a.mappingVersion === b.mappingVersion &&
    a.sourceId === b.sourceId &&
    a.sourceRecordKey === b.sourceRecordKey &&
    fieldStateEqual(a.ingredientId, b.ingredientId) &&
    fieldStateEqual(a.strengthValue, b.strengthValue) &&
    fieldStateEqual(a.strengthValueNormalized, b.strengthValueNormalized) &&
    unitFieldEqual(a.strengthUnit, b.strengthUnit) &&
    fieldStateEqual(a.denominatorValue, b.denominatorValue) &&
    fieldStateEqual(
      a.denominatorValueNormalized,
      b.denominatorValueNormalized,
    ) &&
    unitFieldEqual(a.denominatorUnit, b.denominatorUnit) &&
    fieldStateEqual(a.strengthOriginalText, b.strengthOriginalText)
  );
}

/** Stable product key: source key plus source product id. */
export function productKey(product: MedicationProduct): string {
  return `${product.sourceId}\u001f${product.sourceProductId}`;
}

/** Group ingredient links by product identity for catalogue comparison. */
function joinsByProduct(
  joins: readonly MedicationIngredient[],
): Map<string, MedicationIngredient[]> {
  const grouped = new Map<string, MedicationIngredient[]>();
  for (const join of joins) {
    const group = grouped.get(join.productId);
    if (group) group.push(join);
    else grouped.set(join.productId, [join]);
  }
  return grouped;
}

/** Check whether joins are already non-decreasing by sourceRecordKey. */
function isSortedBySourceRecordKey(
  joins: readonly MedicationIngredient[],
): boolean {
  for (let i = 1; i < joins.length; i += 1) {
    const prev = joins[i - 1];
    const curr = joins[i];
    if (
      prev &&
      curr &&
      compareKeys(prev.sourceRecordKey, curr.sourceRecordKey) > 0
    ) {
      return false;
    }
  }
  return true;
}

/** Return joins ordered by sourceRecordKey without mutating the input array. */
function sortedJoins(
  joins: readonly MedicationIngredient[],
): readonly MedicationIngredient[] {
  if (isSortedBySourceRecordKey(joins)) return joins;
  return [...joins].sort((a, b) =>
    compareKeys(a.sourceRecordKey, b.sourceRecordKey),
  );
}

/** Compare ingredient link lists for a product with fast paths for 0, 1, and sorted lists. */
function ingredientLinksEqual(
  left: readonly MedicationIngredient[] | undefined,
  right: readonly MedicationIngredient[] | undefined,
): boolean {
  const leftLen = left ? left.length : 0;
  const rightLen = right ? right.length : 0;
  if (leftLen !== rightLen) return false;
  if (leftLen === 0) return true;
  if (!left || !right) return false;
  if (leftLen === 1) {
    const leftFirst = left[0];
    const rightFirst = right[0];
    return (
      leftFirst !== undefined &&
      rightFirst !== undefined &&
      ingredientsEqualWithoutProvenance(leftFirst, rightFirst)
    );
  }
  const leftOrdered = sortedJoins(left);
  const rightOrdered = sortedJoins(right);
  for (let i = 0; i < leftOrdered.length; i += 1) {
    const leftItem = leftOrdered[i];
    const rightItem = rightOrdered[i];
    if (
      !leftItem ||
      !rightItem ||
      !ingredientsEqualWithoutProvenance(leftItem, rightItem)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Product diff between the baseline catalogue and the candidate generation.
 *
 * Products are matched on source key plus source product id. A product counts
 * as renamed when only its commercial name differs, as changed when its
 * semantic fields or its related ingredient links differ, and the remainder is
 * added or removed. A large removal requires explicit threshold approval.
 * Without a baseline every candidate product is added. `netProducts` is the
 * candidate product count. A removal is large when at least one product is
 * removed and either inclusive threshold is reached; the percentage is 0–100
 * relative to the baseline product count.
 */
export function diffProducts(
  baseline: MedicationCatalogueSnapshot | undefined,
  candidate: MedicationCatalogueSnapshot,
  thresholds: LargeRemovalThresholds,
): ProductDiff {
  const previousProducts = new Map(
    (baseline?.products ?? []).map((product) => [productKey(product), product]),
  );
  const previousJoins = joinsByProduct(baseline?.medicationIngredients ?? []);
  const candidateJoins = joinsByProduct(candidate.medicationIngredients);
  const previousCount = previousProducts.size;

  let added = 0;
  let changed = 0;
  let renamed = 0;
  let removed = 0;
  const seen = new Set<string>();

  for (const product of candidate.products) {
    const key = productKey(product);
    seen.add(key);
    const before = previousProducts.get(key);
    if (!before) {
      added += 1;
      continue;
    }
    const unchanged =
      productsEqualWithoutNameAndProvenance(product, before) &&
      ingredientLinksEqual(
        candidateJoins.get(product.id),
        previousJoins.get(before.id),
      );
    if (!unchanged) changed += 1;
    else if (product.commercialName !== before.commercialName) renamed += 1;
  }

  for (const key of previousProducts.keys()) {
    if (!seen.has(key)) removed += 1;
  }

  const largeRemovalRequired =
    removed > 0 &&
    (removed >= thresholds.largeRemovalCount ||
      (previousCount > 0 &&
        (removed / previousCount) * 100 >= thresholds.largeRemovalPercent));

  return {
    diff: {
      added,
      changed,
      renamed,
      removed,
      netProducts: candidate.products.length,
    },
    largeRemovalRequired,
  };
}

/** Actual row counts of one sealed catalogue, used as counts provenance. */
export function catalogueCounts(
  snapshot: MedicationCatalogueSnapshot,
): DatasetRecordCounts {
  return {
    dataSources: snapshot.dataSources.length,
    datasetVersions: snapshot.datasetVersions.length,
    products: snapshot.products.length,
    activeIngredients: snapshot.activeIngredients.length,
    medicationIngredients: snapshot.medicationIngredients.length,
    atcCodes: snapshot.atcCodes.length,
    dosageForms: snapshot.dosageForms.length,
    manufacturers: snapshot.manufacturers.length,
    marketingAuthorizationHolders:
      snapshot.marketingAuthorizationHolders.length,
    regulatoryDocuments: snapshot.regulatoryDocuments.length,
  };
}
