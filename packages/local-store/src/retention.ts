/**
 * Retention and readers: in-tab pins, the cross-tab retention window, the
 * completeness check a generation must pass before it is trusted, and the
 * deletion of one generation's rows (Greptile review fixes G2, G3, G7).
 */
import type {
  ActiveIngredient,
  GenerationReader,
  MedicationProduct,
  MedicationProductDetail,
  MedicationProductDetailIngredient,
  MedicationProductId,
  MedicationSearchIndexEntry,
  MedicationSearchRecord,
} from '@intermed/domain';
import {
  MAX_MEDICATION_SEARCH_RESULTS,
  MedicationDetailIntegrityError,
  normalizeFoldedSearchTerm,
  normalizeMedicationSearchQuery,
  type MedicationDetailEntityKind,
} from '@intermed/domain';
import Dexie from 'dexie';
import { foldForIndex } from './fold';
import type { MaintenanceTask } from './maintenance';
import type { DatasetWriterLock, WriterLease } from './locks';
import { atcKey } from './rows';
import {
  CATALOGUE_STORE_NAMES,
  catalogueTable,
  scopedCatalogueTable,
  RECORD_COUNT_COLLECTIONS,
  toLocalGeneration,
  type AnyCatalogueTable,
  type CatalogueStoreName,
  type DatasetStateRecord,
  type EntityRow,
  type GenerationRecord,
  type LocalDatasetDatabase,
  type ProductIngredientRow,
  type RowKey,
  type WriterLockRecord,
} from './schema';

/** Maximum number of rows deleted in a single IndexedDB GC transaction. */
export const DELETE_CHUNK_SIZE = 500;

/** Yield one macrotask turn so concurrent reads and writer-lease heartbeats can run. */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * One stored row of a pinned, published generation, or a fail-closed
 * {@link MedicationDetailIntegrityError}: a reference that does not resolve
 * inside a generation whose import checked it is local data damage. A field the
 * source legitimately marked absent or unknown is not read this way at all, so
 * it stays null and keeps its "Not provided by source" meaning.
 */
async function entityOf<T>(
  kind: MedicationDetailEntityKind,
  row: Promise<EntityRow<T> | undefined>,
): Promise<T> {
  const stored = await row;
  if (!stored) throw new MedicationDetailIntegrityError(kind);
  return stored.entity;
}

function searchIngredientNames(
  product: MedicationProduct,
  links: readonly ProductIngredientRow[],
  ingredientById: ReadonlyMap<string, ActiveIngredient>,
): readonly string[] {
  const ingredientNames = new Set<string>();
  if (product.originalDciText.status === 'present')
    ingredientNames.add(product.originalDciText.value);
  for (const link of links) {
    if (link.entity.sourceIngredientText.trim())
      ingredientNames.add(link.entity.sourceIngredientText);
    if (link.entity.ingredientId.status !== 'present') continue;
    const ingredient = ingredientById.get(link.entity.ingredientId.value);
    if (!ingredient) continue;
    ingredientNames.add(ingredient.preferredName);
    if (ingredient.dci.status === 'present')
      ingredientNames.add(ingredient.dci.value);
  }

  return [...ingredientNames];
}

function assembleSearchRecord(
  product: MedicationProduct,
  links: readonly ProductIngredientRow[],
  ingredientById: ReadonlyMap<string, ActiveIngredient>,
  atcById: ReadonlyMap<string, string>,
  dosageFormById: ReadonlyMap<string, string>,
  manufacturerById: ReadonlyMap<string, string>,
  names = searchIngredientNames(product, links, ingredientById),
): MedicationSearchRecord {
  return {
    product,
    ingredientNames: names,
    atcCodes: product.atcCodeIds.flatMap((id) => {
      const code = atcById.get(id);
      return code === undefined ? [] : [code];
    }),
    dosageFormName:
      product.dosageFormId.status === 'present'
        ? (dosageFormById.get(product.dosageFormId.value) ?? null)
        : null,
    manufacturerNames: product.manufacturerIds.flatMap((id) => {
      const name = manufacturerById.get(id);
      return name === undefined ? [] : [name];
    }),
  };
}

/** Everything retention needs from the rest of the store. */
export interface RetentionDeps {
  readonly now: () => number;
  /** Cross-tab retention window for ready generations. */
  readonly retainReadyForMs: number;
  /** Grace period before an abandoned staged generation is collected. */
  readonly staleStagingMs: number;
  readonly database: () => LocalDatasetDatabase | null;
  readonly requireDatabase: () => LocalDatasetDatabase;
  /** Diagnostics/test seam invoked at the start of a collection run. */
  readonly onMaintenance?:
    ((task: MaintenanceTask) => void | Promise<void>) | undefined;
  /** Invoked when a reader observes missing rows or broken referential integrity. */
  readonly onIntegrityFailure?: (() => void | Promise<unknown>) | undefined;
  /** Run fire-and-forget work whose failure becomes a diagnostic. */
  readonly background: (label: string, work: () => Promise<unknown>) => void;
  /** The writer lease, or null when the store cannot write. */
  readonly writerLock: () => DatasetWriterLock | null;
}

export interface Retention {
  isPinned(generationId: string): boolean;
  createReader(record: GenerationRecord): GenerationReader;
  pinnedReader(record: GenerationRecord): Promise<GenerationReader>;
  openPinned(generationId: string): Promise<GenerationReader | null>;
  countsMatch(
    record: GenerationRecord,
    table?: (name: CatalogueStoreName) => AnyCatalogueTable,
  ): Promise<boolean>;
  deleteGenerationRows(
    generationId: string,
    lease?: WriterLease,
  ): Promise<boolean>;
  collectGenerations(lease?: WriterLease): Promise<readonly string[]>;
  collectUnderLock(): Promise<readonly string[]>;
  cleanupIncompleteStaging(): Promise<void>;
}

export function createRetention(deps: RetentionDeps): Retention {
  const pins = new Map<string, number>();

  function addPin(generationId: string): void {
    pins.set(generationId, (pins.get(generationId) ?? 0) + 1);
  }

  function removePin(generationId: string): void {
    const count = (pins.get(generationId) ?? 0) - 1;
    if (count > 0) pins.set(generationId, count);
    else pins.delete(generationId);
  }

  function isPinned(generationId: string): boolean {
    return (pins.get(generationId) ?? 0) > 0;
  }

  function isProtectedGeneration(
    meta: DatasetStateRecord | undefined,
    generationId: string,
  ): boolean {
    return (
      meta?.activeGenerationId === generationId ||
      meta?.previousGenerationId === generationId ||
      isPinned(generationId)
    );
  }

  function createReader(record: GenerationRecord): GenerationReader {
    const generationId = record.generationId;
    const generation = toLocalGeneration(record);
    addPin(generationId);
    let released = false;
    // The pinned generation is immutable. Reuse display strings from the cold
    // scan without retaining product, ingredient or relationship entities.
    let namesByProduct: Map<MedicationProductId, readonly string[]> | undefined;
    return {
      generationId,
      generation,
      product: async (id) =>
        (await deps.requireDatabase().products.get([generationId, id]))
          ?.entity ?? null,
      ingredient: async (id) =>
        (await deps.requireDatabase().ingredients.get([generationId, id]))
          ?.entity ?? null,
      productIngredients: async (productId) => {
        const rows = await deps
          .requireDatabase()
          .productIngredients.where('[generationId+productId]')
          .equals([generationId, productId])
          .toArray();
        return rows.map((row) => row.entity);
      },
      productDetail: async (
        productId,
      ): Promise<MedicationProductDetail | null> => {
        const db = deps.requireDatabase();
        // One read-only transaction over every table the projection touches, so
        // the projection is atomic: it can never mix rows from two moments
        // (GPT-6 review fix 1). Inside a pinned, published generation every
        // reference resolved at import, so an id that does not resolve here is
        // local data damage. The read fails closed on it instead of dropping
        // the row and presenting damage as a source gap.
        try {
          return await Dexie.ignoreTransaction(() =>
            db.transaction('r', CATALOGUE_STORE_NAMES, async () => {
              const productRow = await db.products.get([
                generationId,
                productId,
              ]);
              if (!productRow) return null;
              const product = productRow.entity;

              const joinRows = await db.productIngredients
                .where('[generationId+productId]')
                .equals([generationId, productId])
                .toArray();
              const ingredients: MedicationProductDetailIngredient[] = [];
              for (const row of joinRows) {
                const medicationIngredient = row.entity;
                const ingredientId = medicationIngredient.ingredientId;
                if (ingredientId.status !== 'present') {
                  ingredients.push({
                    medicationIngredient,
                    activeIngredient: null,
                  });
                  continue;
                }
                ingredients.push({
                  medicationIngredient,
                  activeIngredient: await entityOf(
                    'ActiveIngredient',
                    db.ingredients.get([generationId, ingredientId.value]),
                  ),
                });
              }

              const [
                dosageForm,
                atcCodes,
                manufacturers,
                marketingAuthorizationHolder,
                regulatoryDocuments,
                dataSource,
                datasetVersion,
              ] = await Promise.all([
                product.dosageFormId.status === 'present'
                  ? entityOf(
                      'DosageForm',
                      db.dosageForms.get([
                        generationId,
                        product.dosageFormId.value,
                      ]),
                    )
                  : Promise.resolve(null),
                Promise.all(
                  product.atcCodeIds.map((id) =>
                    entityOf('ATCCode', db.atcCodes.get([generationId, id])),
                  ),
                ),
                Promise.all(
                  product.manufacturerIds.map((id) =>
                    entityOf(
                      'Manufacturer',
                      db.manufacturers.get([generationId, id]),
                    ),
                  ),
                ),
                product.marketingAuthorizationHolderId.status === 'present'
                  ? entityOf(
                      'MarketingAuthorizationHolder',
                      db.holders.get([
                        generationId,
                        product.marketingAuthorizationHolderId.value,
                      ]),
                    )
                  : Promise.resolve(null),
                Promise.all(
                  product.regulatoryDocumentIds.map((id) =>
                    entityOf(
                      'RegulatoryDocument',
                      db.documents.get([generationId, id]),
                    ),
                  ),
                ),
                entityOf(
                  'DataSource',
                  db.sources.get([generationId, product.sourceId]),
                ),
                entityOf(
                  'DatasetVersion',
                  db.datasetVersions.get([
                    generationId,
                    product.datasetVersionId,
                  ]),
                ),
              ]);

              return {
                generation,
                product,
                ingredients,
                dosageForm,
                atcCodes,
                manufacturers,
                marketingAuthorizationHolder,
                regulatoryDocuments,
                dataSource,
                datasetVersion,
              };
            }),
          );
        } catch (error) {
          if (error instanceof MedicationDetailIntegrityError)
            await deps.onIntegrityFailure?.();
          throw error;
        }
      },
      productsByNamePrefix: async (prefix) => {
        const folded = foldForIndex(prefix);
        const rows = await deps
          .requireDatabase()
          .products.where('[generationId+nameFolded]')
          .between(
            [generationId, folded],
            [generationId, `${folded}\uffff`],
            true,
            true,
          )
          .toArray();
        return rows.map((row) => row.entity);
      },
      ingredientsByDciPrefix: async (prefix) => {
        const folded = foldForIndex(prefix);
        const rows = await deps
          .requireDatabase()
          .ingredients.where('[generationId+dciFolded]')
          .between(
            [generationId, folded],
            [generationId, `${folded}\uffff`],
            true,
            true,
          )
          .toArray();
        return rows.map((row) => row.entity);
      },
      productsByAtcCode: async (code) => {
        const db = deps.requireDatabase();
        const atcRows = await db.atcCodes
          .where('[generationId+code]')
          .equals([generationId, code])
          .toArray();
        const products = [];
        for (const atc of atcRows) {
          const rows = await db.products
            .where('atcKeys')
            .equals(atcKey(generationId, atc.id))
            .toArray();
          for (const row of rows) products.push(row.entity);
        }
        return products;
      },
      productIds: async () => {
        const rows = await deps
          .requireDatabase()
          .products.where('generationId')
          .equals(generationId)
          .toArray();
        return rows.map((row) => row.entity.id).sort();
      },
      searchRecords: async () => {
        const db = deps.requireDatabase();
        return Dexie.ignoreTransaction(() =>
          db.transaction(
            'r',
            [
              db.products,
              db.ingredients,
              db.productIngredients,
              db.atcCodes,
              db.dosageForms,
              db.manufacturers,
            ],
            async () => {
              const [
                products,
                ingredients,
                links,
                atcCodes,
                dosageForms,
                manufacturers,
              ] = await Promise.all([
                db.products
                  .where('generationId')
                  .equals(generationId)
                  .toArray(),
                db.ingredients
                  .where('generationId')
                  .equals(generationId)
                  .toArray(),
                db.productIngredients
                  .where('generationId')
                  .equals(generationId)
                  .toArray(),
                db.atcCodes
                  .where('generationId')
                  .equals(generationId)
                  .toArray(),
                db.dosageForms
                  .where('generationId')
                  .equals(generationId)
                  .toArray(),
                db.manufacturers
                  .where('generationId')
                  .equals(generationId)
                  .toArray(),
              ]);
              const ingredientById = new Map(
                ingredients.map((row) => [row.id, row.entity]),
              );
              const linksByProduct = new Map<string, ProductIngredientRow[]>();
              for (const link of links) {
                const productLinks = linksByProduct.get(link.productId);
                if (productLinks) productLinks.push(link);
                else linksByProduct.set(link.productId, [link]);
              }
              const atcById = new Map(
                atcCodes.map((row) => [row.id, row.entity.code]),
              );
              const dosageFormById = new Map(
                dosageForms.map((row) => [row.id, row.entity.displayName]),
              );
              const manufacturerById = new Map(
                manufacturers.map((row) => [row.id, row.entity.name]),
              );

              return products.map((row) =>
                assembleSearchRecord(
                  row.entity,
                  linksByProduct.get(row.entity.id) ?? [],
                  ingredientById,
                  atcById,
                  dosageFormById,
                  manufacturerById,
                ),
              );
            },
          ),
        );
      },
      searchIndexEntries: async (): Promise<
        readonly MedicationSearchIndexEntry[]
      > => {
        const db = deps.requireDatabase();
        const names = new Map<MedicationProductId, readonly string[]>();
        const entries = await Dexie.ignoreTransaction(() =>
          db.transaction(
            'r',
            [
              db.products,
              db.ingredients,
              db.productIngredients,
              db.atcCodes,
              db.manufacturers,
            ],
            async () => {
              const [products, ingredients, links, atcCodes, manufacturers] =
                await Promise.all([
                  db.products
                    .where('generationId')
                    .equals(generationId)
                    .toArray(),
                  db.ingredients
                    .where('generationId')
                    .equals(generationId)
                    .toArray(),
                  db.productIngredients
                    .where('generationId')
                    .equals(generationId)
                    .toArray(),
                  db.atcCodes
                    .where('generationId')
                    .equals(generationId)
                    .toArray(),
                  db.manufacturers
                    .where('generationId')
                    .equals(generationId)
                    .toArray(),
                ]);

              const ingredientsForDisplay = new Map(
                ingredients.map((row) => [row.id, row.entity]),
              );
              const ingredientTermsById = new Map<string, readonly string[]>();
              for (const row of ingredients) {
                const terms: string[] = [];
                const preferred = normalizeFoldedSearchTerm(row.nameFolded);
                if (preferred) terms.push(preferred);
                const dci = normalizeFoldedSearchTerm(row.dciFolded);
                if (dci && dci !== preferred) terms.push(dci);
                ingredientTermsById.set(row.id, terms);
              }

              const linksByProduct = new Map<string, ProductIngredientRow[]>();
              for (const link of links) {
                const productLinks = linksByProduct.get(link.productId);
                if (productLinks) productLinks.push(link);
                else linksByProduct.set(link.productId, [link]);
              }

              const atcById = new Map<string, string>();
              for (const row of atcCodes) {
                const folded = normalizeMedicationSearchQuery(row.code);
                if (folded) atcById.set(row.id, folded);
              }

              const manufacturerById = new Map<string, string>();
              for (const row of manufacturers) {
                const folded = normalizeFoldedSearchTerm(row.nameFolded);
                if (folded) manufacturerById.set(row.id, folded);
              }

              const foldedSourceTextCache = new Map<string, string>();
              const foldSourceText = (raw: string): string => {
                const cached = foldedSourceTextCache.get(raw);
                if (cached !== undefined) return cached;
                const folded = normalizeMedicationSearchQuery(raw);
                foldedSourceTextCache.set(raw, folded);
                return folded;
              };

              return products.map((row) => {
                const product = row.entity;
                names.set(
                  product.id,
                  searchIngredientNames(
                    product,
                    linksByProduct.get(row.id) ?? [],
                    ingredientsForDisplay,
                  ),
                );
                const foldedCommercialName = normalizeFoldedSearchTerm(
                  row.nameFolded,
                );
                const textSeen = new Set<string>();
                const textTerms: string[] = [];
                const addTextTerm = (term: string | undefined): void => {
                  if (!term || textSeen.has(term)) return;
                  textSeen.add(term);
                  textTerms.push(term);
                };

                addTextTerm(foldedCommercialName);
                addTextTerm(normalizeFoldedSearchTerm(row.dciFolded));

                for (const link of linksByProduct.get(row.id) ?? []) {
                  const sourceText = link.entity.sourceIngredientText;
                  if (sourceText) addTextTerm(foldSourceText(sourceText));
                  if (link.ingredientIdValue !== null) {
                    const terms = ingredientTermsById.get(
                      link.ingredientIdValue,
                    );
                    if (terms) {
                      for (const term of terms) addTextTerm(term);
                    }
                  }
                }

                for (const manufacturerId of product.manufacturerIds) {
                  addTextTerm(manufacturerById.get(manufacturerId));
                }

                const atcSeen = new Set<string>();
                const atcTerms: string[] = [];
                for (const atcId of product.atcCodeIds) {
                  const code = atcById.get(atcId);
                  if (code && !atcSeen.has(code)) {
                    atcSeen.add(code);
                    atcTerms.push(code);
                  }
                }

                const cimTerms: string[] = [];
                if (product.cim.status === 'present') {
                  const foldedCim = normalizeMedicationSearchQuery(
                    product.cim.value,
                  );
                  if (foldedCim) cimTerms.push(foldedCim);
                }

                return {
                  productId: product.id,
                  foldedCommercialName,
                  textTerms,
                  atcTerms,
                  cimTerms,
                };
              });
            },
          ),
        );
        if (!released) namesByProduct = names;
        return entries;
      },
      searchRecordsByIds: async (
        productIds: readonly MedicationProductId[],
      ): Promise<readonly MedicationSearchRecord[]> => {
        const requestedIds = productIds.slice(0, MAX_MEDICATION_SEARCH_RESULTS);
        if (requestedIds.length === 0) return [];
        const db = deps.requireDatabase();
        const indexedNames = namesByProduct;
        let missingProducts = false;
        const records = await Dexie.ignoreTransaction(() =>
          db.transaction(
            'r',
            [
              db.products,
              db.ingredients,
              db.productIngredients,
              db.atcCodes,
              db.dosageForms,
              db.manufacturers,
            ],
            async () => {
              const uniqueRequestedIds = [...new Set(requestedIds)];
              const [productRows, linkArrays] = await Promise.all([
                db.products.bulkGet(
                  uniqueRequestedIds.map((id): RowKey => [generationId, id]),
                ),
                Promise.all(
                  uniqueRequestedIds.map((id) =>
                    indexedNames?.has(id)
                      ? []
                      : db.productIngredients
                          .where('[generationId+productId]')
                          .equals([generationId, id])
                          .toArray(),
                  ),
                ),
              ]);
              const productById = new Map<
                MedicationProductId,
                MedicationProduct
              >();
              const linksByProduct = new Map<string, ProductIngredientRow[]>();
              const ingredientIds = new Set<string>();
              for (let i = 0; i < uniqueRequestedIds.length; i += 1) {
                const row = productRows[i];
                if (!row) {
                  missingProducts = true;
                  continue;
                }
                const product = row.entity;
                productById.set(product.id, product);
                const productLinks = linkArrays[i] ?? [];
                linksByProduct.set(product.id, productLinks);
                for (const link of productLinks) {
                  if (link.ingredientIdValue !== null)
                    ingredientIds.add(link.ingredientIdValue);
                }
              }
              if (productById.size === 0) return [];

              const atcIds = new Set<string>();
              const dosageFormIds = new Set<string>();
              const manufacturerIds = new Set<string>();
              for (const product of productById.values()) {
                for (const id of product.atcCodeIds) atcIds.add(id);
                if (product.dosageFormId.status === 'present')
                  dosageFormIds.add(product.dosageFormId.value);
                for (const id of product.manufacturerIds)
                  manufacturerIds.add(id);
              }

              const [
                ingredientRows,
                atcRows,
                dosageFormRows,
                manufacturerRows,
              ] = await Promise.all([
                ingredientIds.size > 0
                  ? db.ingredients.bulkGet(
                      [...ingredientIds].map((id): RowKey => [
                        generationId,
                        id,
                      ]),
                    )
                  : Promise.resolve([]),
                atcIds.size > 0
                  ? db.atcCodes.bulkGet(
                      [...atcIds].map((id): RowKey => [generationId, id]),
                    )
                  : Promise.resolve([]),
                dosageFormIds.size > 0
                  ? db.dosageForms.bulkGet(
                      [...dosageFormIds].map((id): RowKey => [
                        generationId,
                        id,
                      ]),
                    )
                  : Promise.resolve([]),
                manufacturerIds.size > 0
                  ? db.manufacturers.bulkGet(
                      [...manufacturerIds].map((id): RowKey => [
                        generationId,
                        id,
                      ]),
                    )
                  : Promise.resolve([]),
              ]);

              const ingredientById = new Map<string, ActiveIngredient>();
              for (const row of ingredientRows) {
                if (row) ingredientById.set(row.id, row.entity);
              }
              const atcById = new Map<string, string>();
              for (const row of atcRows) {
                if (row) atcById.set(row.id, row.entity.code);
              }
              const dosageFormById = new Map<string, string>();
              for (const row of dosageFormRows) {
                if (row) dosageFormById.set(row.id, row.entity.displayName);
              }
              const manufacturerById = new Map<string, string>();
              for (const row of manufacturerRows) {
                if (row) manufacturerById.set(row.id, row.entity.name);
              }

              const hydrated: MedicationSearchRecord[] = [];
              for (const id of requestedIds) {
                const product = productById.get(id);
                if (!product) continue;
                hydrated.push(
                  assembleSearchRecord(
                    product,
                    linksByProduct.get(id) ?? [],
                    ingredientById,
                    atcById,
                    dosageFormById,
                    manufacturerById,
                    indexedNames?.get(id),
                  ),
                );
              }
              return hydrated;
            },
          ),
        );
        if (missingProducts) await deps.onIntegrityFailure?.();
        return records;
      },
      release: () => {
        if (released) return;
        released = true;
        namesByProduct = undefined;
        removePin(generationId);
      },
    };
  }

  async function pinnedReader(
    record: GenerationRecord,
  ): Promise<GenerationReader> {
    // Pin before anything else: a generation someone is reading keeps its
    // cross-tab retention window, so the pin also refreshes the retention
    // anchor (Greptile review fix G2). Pin bookkeeping never joins another
    // in-flight transaction: it must run whatever else is writing.
    const reader = createReader(record);
    await Dexie.ignoreTransaction(() =>
      deps
        .requireDatabase()
        .generations.update(record.generationId, {
          lastUsedAt: new Date(deps.now()).toISOString(),
        })
        .catch((error: unknown) =>
          // Diagnostics only; the pin itself already protects the generation.
          deps.background('pin retention refresh', () => Promise.reject(error)),
        ),
    );
    return reader;
  }

  /**
   * Pin one generation of this database. The pin is taken before the reader
   * is validated and handed over to it, so a collection that runs right now
   * already sees it (Greptile review fix G2); a generation that turns out
   * unusable gives the pin back and reports no reader (Greptile review fix G7).
   */
  async function openPinned(
    generationId: string,
  ): Promise<GenerationReader | null> {
    addPin(generationId);
    let held = true;
    const unwind = (): null => {
      if (held) {
        held = false;
        removePin(generationId);
      }
      return null;
    };
    try {
      const db = deps.requireDatabase();
      const record = await Dexie.ignoreTransaction(() =>
        db.generations.get(generationId),
      );
      if (!record || record.status !== 'ready') return unwind();
      if (!(await countsMatch(record))) return unwind();
      unwind();
      return pinnedReader(record);
    } catch (error) {
      unwind();
      throw error;
    }
  }

  /**
   * Whether the stored rows of one generation match the counts its record
   * promises (Greptile review fixes G3 and G7). Runs outside any ambient
   * transaction unless its tables come from one; unscoped calls share one
   * read-only transaction across the asserted stores.
   */
  async function countsMatch(
    record: GenerationRecord,
    table?: (name: CatalogueStoreName) => AnyCatalogueTable,
  ): Promise<boolean> {
    const checks: Array<readonly [CatalogueStoreName, number]> = [];
    for (const [key, name] of Object.entries(RECORD_COUNT_COLLECTIONS)) {
      const expected = record.recordCounts[key];
      // A count the record does not declare is not asserted: published
      // manifests may declare only some counts (Greptile round 2 finding 3).
      if (expected === undefined) continue;
      checks.push([name, expected]);
    }
    if (checks.length === 0) return true;

    const matchWith = async (
      resolveTable: (name: CatalogueStoreName) => AnyCatalogueTable,
    ): Promise<boolean> => {
      // Stop at the first mismatch so callers can recover the missing
      // generation even if a subsequent store could not be queried.
      for (const [name, expected] of checks) {
        const actual = await resolveTable(name)
          .where('generationId')
          .equals(record.generationId)
          .count();
        if (actual !== expected) return false;
      }
      return true;
    };

    if (table) return Dexie.ignoreTransaction(() => matchWith(table));

    const db = deps.requireDatabase();
    const stores = checks.map(([name]) => name);
    return Dexie.ignoreTransaction(() =>
      db.transaction('r', stores, (transaction) =>
        matchWith((name) => scopedCatalogueTable(transaction, name)),
      ),
    );
  }

  /**
   * Phase 1: claim one generation for deletion in a metadata-only rw
   * transaction. Re-checks active/previous pointers, in-tab pins, and the
   * writer lease before claiming an existing `deleting` tombstone or marking
   * the record `deleting`.
   */
  async function claimForDeletion(
    db: LocalDatasetDatabase,
    generationId: string,
    options: {
      readonly lease?: WriterLease | undefined;
      readonly onlyStaging?: boolean;
    },
  ): Promise<'claimed' | 'skip' | 'lease-lost'> {
    const tables = options.lease
      ? [db.generations, db.meta, db.writerLock]
      : [db.generations, db.meta];
    return db.transaction('rw', tables, async (transaction) => {
      if (
        options.lease &&
        !(await options.lease.revalidate(
          transaction.table<WriterLockRecord, string>('writerLock'),
        ))
      )
        return 'lease-lost';
      const generations = transaction.table<GenerationRecord, string>(
        'generations',
      );
      const staged = await generations.get(generationId);
      if (!staged) return 'skip';
      const current = await transaction
        .table<DatasetStateRecord, string>('meta')
        .get('dataset-state');
      if (isProtectedGeneration(current, generationId)) return 'skip';
      if (staged.status === 'deleting') return 'claimed';
      if (options.onlyStaging && staged.status !== 'staging') return 'skip';
      await generations.update(generationId, { status: 'deleting' });
      return 'claimed';
    });
  }

  /**
   * Phase 2: sweep one generation across every catalogue store using
   * single-store primary-key range transactions bounded to DELETE_CHUNK_SIZE
   * rows. Revalidates the writer lease and active/previous/pin guards on every
   * chunk and yields to the event loop between chunks so concurrent reads and
   * heartbeats are never starved.
   */
  async function sweepGenerationRows(
    db: LocalDatasetDatabase,
    generationId: string,
    lease?: WriterLease,
    expectedStatus?: GenerationRecord['status'],
  ): Promise<boolean> {
    for (const name of CATALOGUE_STORE_NAMES) {
      const storeTable = catalogueTable(db, name);
      const tables = [
        ...(lease ? [db.writerLock] : []),
        db.meta,
        ...(expectedStatus ? [db.generations] : []),
        storeTable,
      ];
      for (;;) {
        const deleted = await db.transaction(
          'rw',
          tables,
          async (transaction): Promise<number | 'aborted'> => {
            if (
              lease &&
              !(await lease.revalidate(
                transaction.table<WriterLockRecord, string>('writerLock'),
              ))
            )
              return 'aborted';
            const current = await transaction
              .table<DatasetStateRecord, string>('meta')
              .get('dataset-state');
            if (isProtectedGeneration(current, generationId)) return 'aborted';
            if (expectedStatus) {
              const record = await transaction
                .table<GenerationRecord, string>('generations')
                .get(generationId);
              if (!record || record.status !== expectedStatus) return 'aborted';
            }
            const table = scopedCatalogueTable(transaction, name);
            const keys = await table
              .where('[generationId+id]')
              .between(
                [generationId, Dexie.minKey],
                [generationId, Dexie.maxKey],
                true,
                true,
              )
              .limit(DELETE_CHUNK_SIZE)
              .primaryKeys();
            if (keys.length > 0) {
              await table
                .where('[generationId+id]')
                .between(keys[0]!, keys[keys.length - 1]!, true, true)
                .delete();
            }
            return keys.length;
          },
        );
        if (deleted === 'aborted') return false;
        if (deleted > 0) await yieldToEventLoop();
        if (deleted < DELETE_CHUNK_SIZE) break;
      }
    }
    return true;
  }

  /**
   * Phase 3: delete the `generations` metadata row only after all 10 catalogue
   * stores are empty for `generationId` and it remains unprotected.
   */
  async function finalizeDeletion(
    db: LocalDatasetDatabase,
    generationId: string,
    lease?: WriterLease,
    expectedStatus?: GenerationRecord['status'],
  ): Promise<boolean> {
    const tables = lease
      ? [db.generations, db.meta, db.writerLock]
      : [db.generations, db.meta];
    return db.transaction('rw', tables, async (transaction) => {
      if (
        lease &&
        !(await lease.revalidate(
          transaction.table<WriterLockRecord, string>('writerLock'),
        ))
      )
        return false;
      const current = await transaction
        .table<DatasetStateRecord, string>('meta')
        .get('dataset-state');
      if (isProtectedGeneration(current, generationId)) return false;
      const generations = transaction.table<GenerationRecord, string>(
        'generations',
      );
      if (expectedStatus) {
        const record = await generations.get(generationId);
        if (!record || record.status !== expectedStatus) return false;
      }
      await generations.delete(generationId);
      return true;
    });
  }

  async function deleteGenerationRows(
    generationId: string,
    lease?: WriterLease,
  ): Promise<boolean> {
    const db = deps.requireDatabase();
    const markTables = lease
      ? [db.generations, db.meta, db.writerLock]
      : [db.generations, db.meta];
    const markResult = await db.transaction(
      'rw',
      markTables,
      async (
        transaction,
      ): Promise<'marked' | 'absent' | 'protected' | 'lease-lost'> => {
        if (
          lease &&
          !(await lease.revalidate(
            transaction.table<WriterLockRecord, string>('writerLock'),
          ))
        )
          return 'lease-lost';
        const current = await transaction
          .table<DatasetStateRecord, string>('meta')
          .get('dataset-state');
        if (isProtectedGeneration(current, generationId)) return 'protected';
        const generations = transaction.table<GenerationRecord, string>(
          'generations',
        );
        const existing = await generations.get(generationId);
        if (!existing) return 'absent';
        if (existing.status !== 'deleting')
          await generations.update(generationId, { status: 'deleting' });
        return 'marked';
      },
    );
    if (markResult === 'lease-lost' || markResult === 'protected') return false;
    const expectedStatus = markResult === 'marked' ? 'deleting' : undefined;
    const swept = await sweepGenerationRows(
      db,
      generationId,
      lease,
      expectedStatus,
    );
    if (!swept) return false;
    return finalizeDeletion(db, generationId, lease, expectedStatus);
  }

  async function collectGenerations(
    lease?: WriterLease,
  ): Promise<readonly string[]> {
    await deps.onMaintenance?.({ kind: 'generation-gc' });
    const db = deps.database();
    if (!db) return [];
    const meta = await db.meta.get('dataset-state');
    const keep = new Set<string>();
    if (meta?.activeGenerationId) keep.add(meta.activeGenerationId);
    if (meta?.previousGenerationId) keep.add(meta.previousGenerationId);
    for (const [generationId, count] of pins)
      if (count > 0) keep.add(generationId);
    const candidates: GenerationRecord[] = [];
    for (const record of await db.generations.toArray()) {
      if (keep.has(record.generationId)) continue;
      // Any unprotected generation already marked `deleting` is immediately
      // eligible for Phase 2 resumption, bypassing staleStagingMs and
      // retainReadyForMs.
      if (record.status === 'deleting') {
        candidates.push(record);
        continue;
      }
      const abandonedStaging =
        record.status !== 'ready' &&
        deps.now() - Date.parse(record.stagedAt) >= deps.staleStagingMs;
      // Retention is measured from the last activation (or rollback, or pin),
      // never from the original staging time (Codex review fix #3).
      const retainedAt = record.lastUsedAt ?? record.readyAt;
      const expiredReady =
        record.status === 'ready' &&
        retainedAt !== null &&
        deps.now() - Date.parse(retainedAt) >= deps.retainReadyForMs;
      if (abandonedStaging || expiredReady) candidates.push(record);
    }
    const removed: string[] = [];
    for (const record of candidates) {
      // Phase 1: re-check pointers, pins, and lease in a metadata-only tx
      // before transitioning to `deleting` (Greptile review fix G2).
      const claimed = await claimForDeletion(db, record.generationId, {
        lease,
      });
      if (claimed === 'lease-lost') break;
      if (claimed === 'skip') continue;
      // Phase 2: chunked single-store primary-key sweep.
      const swept = await sweepGenerationRows(
        db,
        record.generationId,
        lease,
        'deleting',
      );
      if (!swept) break;
      // Phase 3: delete the metadata row once all 10 stores are empty.
      const finalized = await finalizeDeletion(
        db,
        record.generationId,
        lease,
        'deleting',
      );
      if (!finalized) break;
      removed.push(record.generationId);
    }
    return removed;
  }

  /**
   * Run collection under the writer lease. It is refused - nothing is
   * collected - while another tab stages or activates (Greptile G2).
   */
  async function collectUnderLock(): Promise<readonly string[]> {
    const writerLock = deps.writerLock();
    if (!writerLock) return [];
    const outcome = await writerLock.withExclusiveUpdate(async (lease) =>
      collectGenerations(lease),
    );
    return outcome.ok ? outcome.value : [];
  }

  /**
   * Remove staging generations whose writer crashed mid-write (Greptile G3)
   * and resume any interrupted `deleting` generations. Only stale staging
   * leftovers or `deleting` records are touched, and the lease is claimed only
   * when there is something to clean. Every candidate is re-checked in a
   * metadata-only transaction before its rows are swept in chunks (Greptile
   * round 2 finding 2).
   */
  async function cleanupIncompleteStaging(): Promise<void> {
    const db = deps.database();
    const writerLock = deps.writerLock();
    if (!db || !writerLock) return;
    const meta = await db.meta.get('dataset-state');
    const leftovers = (await db.generations.toArray()).filter(
      (record) =>
        !isProtectedGeneration(meta, record.generationId) &&
        (record.status === 'deleting' ||
          (record.status === 'staging' &&
            deps.now() - Date.parse(record.stagedAt) >= deps.staleStagingMs)),
    );
    if (leftovers.length === 0) return;
    await writerLock.withExclusiveUpdate(async (lease) => {
      for (const record of leftovers) {
        const claimed = await claimForDeletion(db, record.generationId, {
          lease,
          onlyStaging: true,
        });
        if (claimed === 'lease-lost') break;
        if (claimed === 'skip') continue;
        const swept = await sweepGenerationRows(
          db,
          record.generationId,
          lease,
          'deleting',
        );
        if (!swept) break;
        const finalized = await finalizeDeletion(
          db,
          record.generationId,
          lease,
          'deleting',
        );
        if (!finalized) break;
      }
      return true;
    });
  }

  return {
    isPinned,
    createReader,
    pinnedReader,
    openPinned,
    countsMatch,
    deleteGenerationRows,
    collectGenerations,
    collectUnderLock,
    cleanupIncompleteStaging,
  };
}
