/**
 * Generation-scoped persisted search index builder and query engine.
 *
 * Packs pre-folded entries sorted by `(foldedCommercialName, productId)` into
 * `searchEntries` blocks and indexes 1-/2-/3-grams into `searchTokens` using
 * hybrid `Uint32Array` lists and `Uint8Array` bitsets.
 */
import {
  MAX_MEDICATION_SEARCH_RESULTS,
  normalizeFoldedSearchTerm,
  normalizeMedicationSearchQuery,
  type ActiveIngredient,
  type ATCCode,
  type Manufacturer,
  type MedicationIngredient,
  type MedicationProduct,
  type MedicationProductId,
  type MedicationSearchIndexEntry,
  type SlimMedicationSearchMatch,
  type SlimMedicationSearchPage,
} from '@intermed/domain';
import Dexie from 'dexie';
import { foldFieldForIndex, foldForIndex } from './fold';
import type {
  LocalDatasetDatabase,
  SearchEntryBlockRow,
  SearchTokenRow,
} from './schema';

export const SEARCH_ENTRY_BLOCK_SIZE = 256;

export interface SearchIndexLookupMaps {
  readonly manufacturerById: ReadonlyMap<string, string>;
  readonly atcById: ReadonlyMap<string, string>;
  readonly ingredientTermsById: ReadonlyMap<string, readonly string[]>;
}

const EMPTY_PAGE: SlimMedicationSearchPage = {
  matches: [],
  total: 0,
  truncated: false,
};

export function buildLookupMaps(
  manufacturers: readonly Manufacturer[],
  atcCodes: readonly ATCCode[],
  ingredients: readonly ActiveIngredient[],
): SearchIndexLookupMaps {
  const manufacturerById = new Map<string, string>();
  for (const item of manufacturers) {
    const v = normalizeFoldedSearchTerm(foldForIndex(item.name));
    if (v) manufacturerById.set(item.id, v);
  }
  const atcById = new Map<string, string>();
  for (const item of atcCodes) {
    const v = normalizeMedicationSearchQuery(item.code);
    if (v) atcById.set(item.id, v);
  }
  const ingredientTermsById = new Map<string, readonly string[]>();
  for (const item of ingredients) {
    const p = normalizeFoldedSearchTerm(foldForIndex(item.preferredName));
    const d = normalizeFoldedSearchTerm(foldFieldForIndex(item.dci));
    ingredientTermsById.set(
      item.id,
      p && d && d !== p ? [p, d] : p ? [p] : d ? [d] : [],
    );
  }
  return { manufacturerById, atcById, ingredientTermsById };
}

export function buildProductSearchEntry(
  product: MedicationProduct,
  links: readonly MedicationIngredient[],
  maps: SearchIndexLookupMaps,
  foldSource: (raw: string) => string,
): MedicationSearchIndexEntry {
  const foldedCommercialName = normalizeFoldedSearchTerm(
    foldForIndex(product.commercialName),
  );
  const textSet = new Set<string>();
  const add = (v: string | undefined): void => {
    if (v) textSet.add(v);
  };
  add(foldedCommercialName);
  add(normalizeFoldedSearchTerm(foldFieldForIndex(product.originalDciText)));
  for (const link of links) {
    if (link.sourceIngredientText) add(foldSource(link.sourceIngredientText));
    if (link.ingredientId.status === 'present') {
      const terms = maps.ingredientTermsById.get(link.ingredientId.value);
      if (terms) for (const t of terms) add(t);
    }
  }
  for (const id of product.manufacturerIds) add(maps.manufacturerById.get(id));

  const atcSet = new Set<string>();
  for (const id of product.atcCodeIds) {
    const code = maps.atcById.get(id);
    if (code) atcSet.add(code);
  }
  const cim =
    product.cim.status === 'present'
      ? normalizeMedicationSearchQuery(product.cim.value)
      : '';
  return {
    productId: product.id,
    foldedCommercialName,
    textTerms: [...textSet],
    atcTerms: [...atcSet],
    cimTerms: cim ? [cim] : [],
  };
}

export function buildSearchEntries(
  products: readonly MedicationProduct[],
  links: readonly MedicationIngredient[],
  maps: SearchIndexLookupMaps,
): MedicationSearchIndexEntry[] {
  const linksByProduct = new Map<string, MedicationIngredient[]>();
  for (const link of links) {
    const list = linksByProduct.get(link.productId);
    if (list) list.push(link);
    else linksByProduct.set(link.productId, [link]);
  }
  const cache = new Map<string, string>();
  const foldSource = (raw: string): string => {
    let v = cache.get(raw);
    if (v === undefined) {
      v = normalizeMedicationSearchQuery(raw);
      cache.set(raw, v);
    }
    return v;
  };
  return products.map((p) =>
    buildProductSearchEntry(
      p,
      linksByProduct.get(p.id) ?? [],
      maps,
      foldSource,
    ),
  );
}

export function buildPersistedSearchIndex(
  generationId: string,
  products: readonly MedicationProduct[],
  links: readonly MedicationIngredient[],
  maps: SearchIndexLookupMaps,
): {
  readonly entryBlocks: readonly SearchEntryBlockRow[];
  readonly tokenRows: readonly SearchTokenRow[];
} {
  if (products.length === 0) return { entryBlocks: [], tokenRows: [] };

  const entries = buildSearchEntries(products, links, maps);
  entries.sort((a, b) =>
    a.foldedCommercialName < b.foldedCommercialName
      ? -1
      : a.foldedCommercialName > b.foldedCommercialName
        ? 1
        : a.productId < b.productId
          ? -1
          : a.productId > b.productId
            ? 1
            : 0,
  );

  const entryBlocks: SearchEntryBlockRow[] = [];
  for (let i = 0; i < entries.length; i += SEARCH_ENTRY_BLOCK_SIZE) {
    entryBlocks.push({
      generationId,
      blockId: i / SEARCH_ENTRY_BLOCK_SIZE,
      packed: entries
        .slice(i, i + SEARCH_ENTRY_BLOCK_SIZE)
        .map(
          (e) =>
            `${e.productId}\t${e.textTerms.join('\r')}\t${e.atcTerms.join('\r')}\t${e.cimTerms.join('\r')}`,
        )
        .join('\n'),
    });
  }

  const postings = new Map<string, number[]>();
  const seen = new Set<string>();
  for (let ord = 0; ord < entries.length; ord += 1) {
    seen.clear();
    const e = entries[ord]!;
    for (const terms of [e.textTerms, e.atcTerms, e.cimTerms]) {
      for (const term of terms) {
        for (let i = 0; i < term.length; i += 1) {
          seen.add(term.slice(i, i + 1));
          if (i + 2 <= term.length) seen.add(term.slice(i, i + 2));
          if (i + 3 <= term.length) seen.add(term.slice(i, i + 3));
        }
      }
    }
    for (const gram of seen) {
      const list = postings.get(gram);
      if (list) list.push(ord);
      else postings.set(gram, [ord]);
    }
  }

  const bitsetBytes = Math.ceil(entries.length / 8);
  const tokenRows: SearchTokenRow[] = [];
  for (const [gram, ordinals] of postings) {
    if (ordinals.length * 4 > bitsetBytes) {
      const bits = new Uint8Array(bitsetBytes);
      for (const ord of ordinals)
        bits[ord >> 3] = (bits[ord >> 3] ?? 0) | (1 << (ord & 7));
      tokenRows.push({ generationId, gram, data: bits });
    } else {
      tokenRows.push({
        generationId,
        gram,
        data: Uint32Array.from(ordinals),
      });
    }
  }
  return { entryBlocks, tokenRows };
}

function matchLineRank(
  line: string,
  t1: number,
  t2: number,
  t3: number,
  q: string,
  qLen: number,
): number {
  let best = 3;
  for (
    let pos = line.indexOf(q, t1 + 1);
    pos !== -1 && pos < t2;
    pos = line.indexOf(q, pos + 1)
  ) {
    if (pos === t1 + 1 || line.charCodeAt(pos - 1) === 13) {
      const after = pos + qLen;
      if (after === t2 || line.charCodeAt(after) === 13) return 0;
      best = 1;
    } else if (best === 3) {
      best = 2;
    }
  }
  for (const [start, end] of [
    [t2 + 1, t3],
    [t3 + 1, line.length],
  ] as const) {
    for (let s = start; s < end;) {
      if (line.startsWith(q, s)) {
        const after = s + qLen;
        if (after === end || line.charCodeAt(after) === 13) return 0;
        if (best > 1) best = 1;
      }
      const sep = line.indexOf('\r', s);
      if (sep === -1 || sep >= end) break;
      s = sep + 1;
    }
  }
  return best;
}

function intersectPostings(rows: readonly SearchTokenRow[]): number[] {
  const lists: Uint32Array[] = [];
  const bits: Uint8Array[] = [];
  for (const { data } of rows)
    (data instanceof Uint8Array ? bits : lists).push(data as never);
  if (lists.length > 0) {
    lists.sort((a, b) => a.length - b.length);
    let cur = Array.from(lists[0]!);
    for (let k = 1; k < lists.length && cur.length > 0; k += 1) {
      const right = lists[k]!;
      const next: number[] = [];
      for (let i = 0, j = 0; i < cur.length && j < right.length;) {
        if (cur[i] === right[j]) {
          next.push(cur[i]!);
          i += 1;
          j += 1;
        } else if (cur[i]! < right[j]!) i += 1;
        else j += 1;
      }
      cur = next;
    }
    return bits.length > 0
      ? cur.filter((o) =>
          bits.every((b) => ((b[o >> 3] ?? 0) & (1 << (o & 7))) !== 0),
        )
      : cur;
  }
  const out: number[] = [];
  const first = bits[0]!;
  for (let i = 0; i < first.length; i += 1) {
    let byte = first[i]!;
    for (let b = 1; b < bits.length && byte !== 0; b += 1)
      byte &= bits[b]![i] ?? 0;
    for (let bit = 0; byte !== 0; bit += 1, byte >>= 1)
      if (byte & 1) out.push((i << 3) + bit);
  }
  return out;
}

function scoreSortedCandidates(
  ordinals: readonly number[],
  blockById: ReadonlyMap<number, SearchEntryBlockRow>,
  q: string,
  limit: number,
): SlimMedicationSearchPage {
  const cap = Math.min(
    MAX_MEDICATION_SEARCH_RESULTS,
    Number.isFinite(limit)
      ? Math.max(0, Math.floor(limit))
      : MAX_MEDICATION_SEARCH_RESULTS,
  );
  const b0: MedicationProductId[] = [];
  const b1: MedicationProductId[] = [];
  const b2: MedicationProductId[] = [];
  let total = 0;
  let curBlock = -1;
  let lines: string[] = [];

  for (const ord of ordinals) {
    const blockId = ord >> 8;
    if (blockId !== curBlock) {
      curBlock = blockId;
      lines = blockById.get(blockId)?.packed.split('\n') ?? [];
    }
    const line = lines[ord & 255];
    if (!line) continue;
    const t1 = line.indexOf('\t');
    const t2 = line.indexOf('\t', t1 + 1);
    const t3 = line.indexOf('\t', t2 + 1);
    const rank = matchLineRank(line, t1, t2, t3, q, q.length);
    if (rank === 3) continue;
    total += 1;
    if (cap === 0) continue;
    if (rank === 0 && b0.length < cap)
      b0.push(line.slice(0, t1) as MedicationProductId);
    else if (rank === 1 && b0.length + b1.length < cap)
      b1.push(line.slice(0, t1) as MedicationProductId);
    else if (rank === 2 && b0.length + b1.length + b2.length < cap)
      b2.push(line.slice(0, t1) as MedicationProductId);
  }

  if (total === 0) return EMPTY_PAGE;
  const matches: SlimMedicationSearchMatch[] = [];
  for (const [rank, ids] of [
    ['exact', b0],
    ['prefix', b1],
    ['partial', b2],
  ] as const) {
    for (const productId of ids) {
      if (matches.length >= cap) break;
      matches.push({ productId, rank });
    }
  }
  return { matches, total, truncated: total > cap };
}

export async function queryPersistedSearchIndex(
  db: LocalDatasetDatabase,
  generationId: string,
  query: string,
  limit = MAX_MEDICATION_SEARCH_RESULTS,
  expectedProductCount?: number,
): Promise<SlimMedicationSearchPage | null> {
  const q = normalizeMedicationSearchQuery(query);
  if (!q || expectedProductCount === 0) return EMPTY_PAGE;

  return Dexie.ignoreTransaction(() =>
    db.transaction(
      'r',
      [db.searchEntries, db.searchTokens],
      async (): Promise<SlimMedicationSearchPage | null> => {
        const firstBlock = await db.searchEntries.get([generationId, 0]);
        if (!firstBlock) return null;

        const grams =
          q.length <= 2
            ? [q]
            : [
                ...new Set(
                  Array.from({ length: q.length - 2 }, (_, i) =>
                    q.slice(i, i + 3),
                  ),
                ),
              ];
        const rows = await db.searchTokens.bulkGet(
          grams.map((g): [string, string] => [generationId, g]),
        );
        if (rows.some((r) => !r)) return EMPTY_PAGE;

        const ordinals = intersectPostings(rows as SearchTokenRow[]);
        if (ordinals.length === 0) return EMPTY_PAGE;

        const missing: number[] = [];
        let last = 0;
        for (const ord of ordinals) {
          const b = ord >> 8;
          if (b !== last) {
            missing.push(b);
            last = b;
          }
        }
        const blockById = new Map<number, SearchEntryBlockRow>([
          [0, firstBlock],
        ]);
        if (missing.length > 0) {
          const fetched = await db.searchEntries.bulkGet(
            missing.map((b): [string, number] => [generationId, b]),
          );
          for (const block of fetched)
            if (block) blockById.set(block.blockId, block);
        }
        return scoreSortedCandidates(ordinals, blockById, q, limit);
      },
    ),
  );
}
