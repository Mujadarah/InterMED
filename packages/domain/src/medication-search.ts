import type { MedicationProduct } from './entities';
import type { MedicationProductId } from './ids';

/**
 * Search-only projection of one product in one pinned local generation.
 * Source entities remain verbatim; this projection is never persisted.
 */
export interface MedicationSearchRecord {
  readonly product: MedicationProduct;
  readonly ingredientNames: readonly string[];
  readonly atcCodes: readonly string[];
  readonly dosageFormName: string | null;
  readonly manufacturerNames: readonly string[];
}

/**
 * Slim, pre-folded search projection of one product in one pinned local
 * generation. Carries only the stable product identifier and folded index
 * terms so the in-memory search index does not retain full entity graphs.
 */
export interface MedicationSearchIndexEntry {
  readonly productId: MedicationProductId;
  readonly foldedCommercialName: string;
  readonly textTerms: readonly string[];
  readonly atcTerms: readonly string[];
  readonly cimTerms: readonly string[];
}

export type MedicationSearchMatchRank = 'exact' | 'prefix' | 'partial';

export interface MedicationSearchMatch {
  readonly record: MedicationSearchRecord;
  readonly rank: MedicationSearchMatchRank;
}

export interface MedicationSearchPage {
  readonly matches: readonly MedicationSearchMatch[];
  readonly total: number;
  readonly truncated: boolean;
}

export interface SlimMedicationSearchMatch {
  readonly productId: MedicationProductId;
  readonly rank: MedicationSearchMatchRank;
}

export interface SlimMedicationSearchPage {
  readonly matches: readonly SlimMedicationSearchMatch[];
  readonly total: number;
  readonly truncated: boolean;
}

interface IndexedTerms {
  readonly foldedCommercialName: string;
  readonly foldedId: string;
  readonly textTerms: readonly string[];
  readonly atcTerms: readonly string[];
  readonly cimTerms: readonly string[];
}

interface IndexedRecord extends IndexedTerms {
  readonly record: MedicationSearchRecord;
}

/** Fixed upper bound for visible candidates. */
export const MAX_MEDICATION_SEARCH_RESULTS = 50;

/**
 * Apply the same Romanian folding used by the local catalogue indexes.
 * This is an index key only; it never replaces or edits source text.
 * Direct NFD decomposition strips both legacy cedilla (U+0327) and
 * comma-below (U+0326) combining marks in one pass.
 */
export function foldForMedicationSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const NEEDS_WHITESPACE_NORMALIZATION = /^\s|\s$|\s{2,}|[\t\n\r\f\v]/;

/** Normalize surrounding and repeated whitespace on an already-folded term. */
export function normalizeFoldedSearchTerm(value: string): string {
  if (!value) return '';
  if (!NEEDS_WHITESPACE_NORMALIZATION.test(value)) return value;
  return value.trim().replace(/\s+/gu, ' ');
}

/** Fold a query or search field and normalize surrounding/repeated whitespace. */
export function normalizeMedicationSearchQuery(value: string): string {
  return normalizeFoldedSearchTerm(foldForMedicationSearch(value));
}

/** Opaque, generation-scoped in-memory search index. */
export interface MedicationSearchIndex {
  readonly size: number;
  readonly entries: readonly IndexedRecord[];
}

/** Opaque, generation-scoped slim in-memory search index storing IDs and folded terms only. */
export interface SlimMedicationSearchIndex {
  readonly size: number;
  readonly entries: readonly MedicationSearchIndexEntry[];
}

function uniqueFolded(
  values: readonly string[],
  initialFolded?: string,
  initialRaw?: string,
): readonly string[] {
  const seen = new Set<string>();
  const seenRaw = new Set<string>();
  const folded: string[] = [];
  if (initialRaw !== undefined) seenRaw.add(initialRaw);
  if (initialFolded) {
    seen.add(initialFolded);
    folded.push(initialFolded);
  }
  for (const value of values) {
    if (!value || seenRaw.has(value)) continue;
    seenRaw.add(value);
    const normalized = normalizeMedicationSearchQuery(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    folded.push(normalized);
  }
  return folded;
}

function uniquePreFolded(values: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const folded: string[] = [];
  for (const value of values) {
    if (!value) continue;
    const normalized = normalizeFoldedSearchTerm(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    folded.push(normalized);
  }
  return folded;
}

/** Project one full search record into its slim, pre-folded index entry. */
export function toMedicationSearchIndexEntry(
  record: MedicationSearchRecord,
): MedicationSearchIndexEntry {
  const foldedCommercialName = normalizeMedicationSearchQuery(
    record.product.commercialName,
  );
  const textValues =
    record.product.originalDciText.status === 'present'
      ? [
          record.product.originalDciText.value,
          ...record.ingredientNames,
          ...record.manufacturerNames,
        ]
      : [...record.ingredientNames, ...record.manufacturerNames];

  return {
    productId: record.product.id,
    foldedCommercialName,
    textTerms: uniqueFolded(
      textValues,
      foldedCommercialName,
      record.product.commercialName,
    ),
    atcTerms: uniqueFolded(record.atcCodes),
    cimTerms: uniqueFolded(
      record.product.cim.status === 'present' ? [record.product.cim.value] : [],
    ),
  };
}

/** Build a text-only index for one active local generation. */
export function createMedicationSearchIndex(
  records: readonly MedicationSearchRecord[],
): MedicationSearchIndex {
  const entries = records.map((record) => {
    const slim = toMedicationSearchIndexEntry(record);
    return {
      record,
      foldedCommercialName: slim.foldedCommercialName,
      foldedId: slim.productId,
      textTerms: slim.textTerms,
      atcTerms: slim.atcTerms,
      cimTerms: slim.cimTerms,
    };
  });
  return { size: entries.length, entries };
}

/** Build a slim ID-only index from pre-folded search entries. */
export function createSlimMedicationSearchIndex(
  entries: readonly MedicationSearchIndexEntry[],
): SlimMedicationSearchIndex {
  const normalized = entries.map((entry) => ({
    productId: entry.productId,
    foldedCommercialName: normalizeFoldedSearchTerm(entry.foldedCommercialName),
    textTerms: uniquePreFolded(entry.textTerms),
    atcTerms: uniquePreFolded(entry.atcTerms),
    cimTerms: uniquePreFolded(entry.cimTerms),
  }));
  // The tie-break order is independent of the query. Establish it once
  // so even broad matches need only the first page of each rank.
  normalized.sort(
    (left, right) =>
      compareStable(left.foldedCommercialName, right.foldedCommercialName) ||
      compareStable(left.productId, right.productId),
  );
  return { size: normalized.length, entries: normalized };
}

function compareStable(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function textMatchRank(
  terms: readonly string[],
  query: string,
  allowPartial: boolean,
): MedicationSearchMatchRank | null {
  let best: MedicationSearchMatchRank | null = null;
  for (const term of terms) {
    if (term === query) return 'exact';
    if (best !== 'prefix' && term.startsWith(query)) best = 'prefix';
    else if (allowPartial && best === null && term.includes(query))
      best = 'partial';
  }
  return best;
}

function rankOrder(rank: MedicationSearchMatchRank): number {
  switch (rank) {
    case 'exact':
      return 0;
    case 'prefix':
      return 1;
    case 'partial':
      return 2;
  }
}

function bestRank(
  left: MedicationSearchMatchRank | null,
  right: MedicationSearchMatchRank | null,
): MedicationSearchMatchRank | null {
  if (left === null) return right;
  if (right === null) return left;
  return rankOrder(left) <= rankOrder(right) ? left : right;
}

function matchEntryRank(
  entry: {
    readonly textTerms: readonly string[];
    readonly atcTerms: readonly string[];
    readonly cimTerms: readonly string[];
  },
  foldedQuery: string,
): MedicationSearchMatchRank | null {
  let rank = textMatchRank(entry.textTerms, foldedQuery, true);
  if (rank === 'exact') return 'exact';
  if (entry.atcTerms.length > 0) {
    rank = bestRank(rank, textMatchRank(entry.atcTerms, foldedQuery, false));
    if (rank === 'exact') return 'exact';
  }
  if (entry.cimTerms.length > 0) {
    rank = bestRank(rank, textMatchRank(entry.cimTerms, foldedQuery, false));
  }
  return rank;
}

function clampSearchLimit(limit: number): number {
  const requestedLimit = Number.isFinite(limit)
    ? Math.max(0, Math.floor(limit))
    : MAX_MEDICATION_SEARCH_RESULTS;
  return Math.min(MAX_MEDICATION_SEARCH_RESULTS, requestedLimit);
}

function selectTopRanked<T extends { readonly foldedCommercialName: string }>(
  entries: readonly T[],
  idOf: ((entry: T) => string) | null,
  foldedQuery: string,
  resultLimit: number,
  matchRank: (entry: T, query: string) => MedicationSearchMatchRank | null,
): {
  readonly matches: readonly {
    readonly entry: T;
    readonly rank: MedicationSearchMatchRank;
  }[];
  readonly total: number;
  readonly truncated: boolean;
} {
  const exact: T[] = [];
  const prefix: T[] = [];
  const partial: T[] = [];

  let total = 0;
  for (const entry of entries) {
    const rank = matchRank(entry, foldedQuery);
    if (!rank) continue;
    total++;
    const bucket =
      rank === 'exact' ? exact : rank === 'prefix' ? prefix : partial;
    if (idOf || bucket.length < resultLimit) bucket.push(entry);
  }

  if (total === 0 || resultLimit === 0) {
    return { matches: [], total, truncated: total > resultLimit };
  }

  const selected: {
    readonly entry: T;
    readonly rank: MedicationSearchMatchRank;
  }[] = [];

  const buckets: readonly (readonly [MedicationSearchMatchRank, T[]])[] = [
    ['exact', exact],
    ['prefix', prefix],
    ['partial', partial],
  ];

  for (const [rank, bucket] of buckets) {
    if (bucket.length === 0) continue;
    const remaining = resultLimit - selected.length;
    if (remaining <= 0) break;
    if (idOf)
      bucket.sort(
        (left, right) =>
          compareStable(
            left.foldedCommercialName,
            right.foldedCommercialName,
          ) || compareStable(idOf(left), idOf(right)),
      );
    const take = Math.min(remaining, bucket.length);
    for (let i = 0; i < take; i += 1) {
      selected.push({ entry: bucket[i]!, rank });
    }
  }

  return {
    matches: selected,
    total,
    truncated: total > resultLimit,
  };
}

/** Search folded commercial/DCI/manufacturer text and ATC/CIM prefixes locally. */
export function searchMedicationIndex(
  index: MedicationSearchIndex,
  query: string,
  limit = MAX_MEDICATION_SEARCH_RESULTS,
): MedicationSearchPage {
  const foldedQuery = normalizeMedicationSearchQuery(query);
  if (!foldedQuery) return { matches: [], total: 0, truncated: false };

  const resultLimit = clampSearchLimit(limit);
  const { matches, total, truncated } = selectTopRanked(
    index.entries,
    (entry) => entry.foldedId,
    foldedQuery,
    resultLimit,
    matchEntryRank,
  );

  return {
    matches: matches.map(({ entry, rank }) => ({ record: entry.record, rank })),
    total,
    truncated,
  };
}

/**
 * Search a slim ID-only index with the exact same ranking and tie-breaking as
 * {@link searchMedicationIndex}, returning at most `MAX_MEDICATION_SEARCH_RESULTS`
 * matched product IDs for downstream hydration.
 */
export function searchSlimMedicationIndex(
  index: SlimMedicationSearchIndex,
  query: string,
  limit = MAX_MEDICATION_SEARCH_RESULTS,
): SlimMedicationSearchPage {
  const foldedQuery = normalizeMedicationSearchQuery(query);
  if (!foldedQuery) return { matches: [], total: 0, truncated: false };

  const resultLimit = clampSearchLimit(limit);
  const { matches, total, truncated } = selectTopRanked(
    index.entries,
    null,
    foldedQuery,
    resultLimit,
    matchEntryRank,
  );

  return {
    matches: matches.map(({ entry, rank }) => ({
      productId: entry.productId,
      rank,
    })),
    total,
    truncated,
  };
}
