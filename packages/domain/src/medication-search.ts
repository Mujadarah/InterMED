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
  return { size: normalized.length, entries: normalized };
}

function compareStable(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

const RANK_EXACT = 0;
const RANK_PREFIX = 1;
const RANK_PARTIAL = 2;
const RANK_NONE = 3;

type NumericMatchRank = 0 | 1 | 2 | 3;

interface SearchableEntry {
  readonly foldedCommercialName: string;
  readonly textTerms: readonly string[];
  readonly atcTerms: readonly string[];
  readonly cimTerms: readonly string[];
}

function matchEntryNumericRank(
  entry: SearchableEntry,
  foldedQuery: string,
  queryLength: number,
  firstCharCode: number,
): NumericMatchRank {
  let best: NumericMatchRank = RANK_NONE;
  const textTerms = entry.textTerms;
  for (let i = 0; i < textTerms.length; i += 1) {
    const term = textTerms[i]!;
    const pos = term.indexOf(foldedQuery);
    if (pos === -1) continue;
    if (pos === 0) {
      if (term.length === queryLength) return RANK_EXACT;
      best = RANK_PREFIX;
    } else if (best === RANK_NONE) {
      best = RANK_PARTIAL;
    }
  }

  const atcTerms = entry.atcTerms;
  if (atcTerms.length > 0) {
    if (best === RANK_PREFIX) {
      for (let i = 0; i < atcTerms.length; i += 1) {
        if (atcTerms[i] === foldedQuery) return RANK_EXACT;
      }
    } else {
      for (let i = 0; i < atcTerms.length; i += 1) {
        const term = atcTerms[i]!;
        if (
          term.charCodeAt(0) === firstCharCode &&
          term.startsWith(foldedQuery)
        ) {
          if (term.length === queryLength) return RANK_EXACT;
          best = RANK_PREFIX;
        }
      }
    }
  }

  const cimTerms = entry.cimTerms;
  if (cimTerms.length > 0) {
    if (best === RANK_PREFIX) {
      for (let i = 0; i < cimTerms.length; i += 1) {
        if (cimTerms[i] === foldedQuery) return RANK_EXACT;
      }
    } else {
      for (let i = 0; i < cimTerms.length; i += 1) {
        const term = cimTerms[i]!;
        if (
          term.charCodeAt(0) === firstCharCode &&
          term.startsWith(foldedQuery)
        ) {
          if (term.length === queryLength) return RANK_EXACT;
          best = RANK_PREFIX;
        }
      }
    }
  }

  return best;
}

function entryMatchesAny(
  entry: SearchableEntry,
  foldedQuery: string,
  firstCharCode: number,
): boolean {
  const textTerms = entry.textTerms;
  for (let i = 0; i < textTerms.length; i += 1) {
    if (textTerms[i]!.indexOf(foldedQuery) !== -1) return true;
  }
  const atcTerms = entry.atcTerms;
  for (let i = 0; i < atcTerms.length; i += 1) {
    const term = atcTerms[i]!;
    if (term.charCodeAt(0) === firstCharCode && term.startsWith(foldedQuery))
      return true;
  }
  const cimTerms = entry.cimTerms;
  for (let i = 0; i < cimTerms.length; i += 1) {
    const term = cimTerms[i]!;
    if (term.charCodeAt(0) === firstCharCode && term.startsWith(foldedQuery))
      return true;
  }
  return false;
}

function compareEntries<T extends { readonly foldedCommercialName: string }>(
  left: T,
  right: T,
  idOf: (entry: T) => string,
): number {
  const nameOrder = compareStable(
    left.foldedCommercialName,
    right.foldedCommercialName,
  );
  return nameOrder !== 0 ? nameOrder : compareStable(idOf(left), idOf(right));
}

function isStrictlyBetter<T extends { readonly foldedCommercialName: string }>(
  candidate: T,
  currentWorst: T,
  idOf: (entry: T) => string,
): boolean {
  if (candidate.foldedCommercialName !== currentWorst.foldedCommercialName) {
    return candidate.foldedCommercialName < currentWorst.foldedCommercialName;
  }
  return idOf(candidate) < idOf(currentWorst);
}

function siftDownMaxHeap<T extends { readonly foldedCommercialName: string }>(
  heap: T[],
  startIndex: number,
  idOf: (entry: T) => string,
): void {
  const len = heap.length;
  let idx = startIndex;
  const item = heap[idx]!;
  while (true) {
    const leftIdx = (idx << 1) + 1;
    if (leftIdx >= len) break;
    const rightIdx = leftIdx + 1;
    let largestIdx = leftIdx;
    if (
      rightIdx < len &&
      compareEntries(heap[rightIdx]!, heap[leftIdx]!, idOf) > 0
    ) {
      largestIdx = rightIdx;
    }
    if (compareEntries(heap[largestIdx]!, item, idOf) <= 0) break;
    heap[idx] = heap[largestIdx]!;
    idx = largestIdx;
  }
  heap[idx] = item;
}

function pushBoundedTopK<T extends { readonly foldedCommercialName: string }>(
  heap: T[],
  entry: T,
  limit: number,
  idOf: (entry: T) => string,
): void {
  if (heap.length < limit) {
    heap.push(entry);
    if (heap.length === limit) {
      for (let i = (limit >> 1) - 1; i >= 0; i -= 1) {
        siftDownMaxHeap(heap, i, idOf);
      }
    }
    return;
  }
  if (isStrictlyBetter(entry, heap[0]!, idOf)) {
    heap[0] = entry;
    siftDownMaxHeap(heap, 0, idOf);
  }
}

function clampSearchLimit(limit: number): number {
  const requestedLimit = Number.isFinite(limit)
    ? Math.max(0, Math.floor(limit))
    : MAX_MEDICATION_SEARCH_RESULTS;
  return Math.min(MAX_MEDICATION_SEARCH_RESULTS, requestedLimit);
}

function selectTopRanked<T extends SearchableEntry>(
  entries: readonly T[],
  idOf: (entry: T) => string,
  foldedQuery: string,
  resultLimit: number,
): {
  readonly matches: readonly {
    readonly entry: T;
    readonly rank: MedicationSearchMatchRank;
  }[];
  readonly total: number;
  readonly truncated: boolean;
} {
  const queryLength = foldedQuery.length;
  const firstCharCode = foldedQuery.charCodeAt(0);

  if (resultLimit === 0) {
    let total = 0;
    for (let i = 0; i < entries.length; i += 1) {
      if (entryMatchesAny(entries[i]!, foldedQuery, firstCharCode)) total += 1;
    }
    return { matches: [], total, truncated: total > 0 };
  }

  const exact: T[] = [];
  const prefix: T[] = [];
  const partial: T[] = [];

  let total = 0;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (
      exact.length === resultLimit &&
      !isStrictlyBetter(entry, exact[0]!, idOf)
    ) {
      if (entryMatchesAny(entry, foldedQuery, firstCharCode)) total += 1;
      continue;
    }

    const rank = matchEntryNumericRank(
      entry,
      foldedQuery,
      queryLength,
      firstCharCode,
    );
    if (rank === RANK_NONE) continue;
    total += 1;

    if (rank === RANK_EXACT) {
      pushBoundedTopK(exact, entry, resultLimit, idOf);
    } else if (rank === RANK_PREFIX) {
      if (exact.length < resultLimit) {
        pushBoundedTopK(prefix, entry, resultLimit, idOf);
      }
    } else if (exact.length + prefix.length < resultLimit) {
      pushBoundedTopK(partial, entry, resultLimit, idOf);
    }
  }

  if (total === 0) {
    return { matches: [], total: 0, truncated: false };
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

  const compareTieBreak = (left: T, right: T): number =>
    compareEntries(left, right, idOf);

  for (const [rank, bucket] of buckets) {
    if (bucket.length === 0) continue;
    const remaining = resultLimit - selected.length;
    if (remaining <= 0) break;
    bucket.sort(compareTieBreak);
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
    (entry) => entry.productId,
    foldedQuery,
    resultLimit,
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
