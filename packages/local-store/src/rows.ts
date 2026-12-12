import type {
  ActiveIngredient,
  ATCCode,
  DataSource,
  DatasetVersion,
  DosageForm,
  Manufacturer,
  MarketingAuthorizationHolder,
  MedicationCatalogueSnapshot,
  MedicationIngredient,
  MedicationProduct,
  RegulatoryDocument,
} from '@intermed/domain';
import { foldFieldForIndex, foldForIndex } from './fold';
import type {
  AtcRow,
  CatalogueRows,
  CatalogueStoreName,
  DatasetVersionRow,
  DocumentRow,
  DosageFormRow,
  HolderRow,
  IngredientRow,
  ManufacturerRow,
  ProductIngredientRow,
  ProductRow,
  SourceRow,
} from './schema';

const UNIT = '\u001f';

/** Multi-entry index key binding one ATC id to its generation. */
export function atcKey(generationId: string, atcId: string): string {
  return `${generationId}${UNIT}${atcId}`;
}

/** Snapshot collection key corresponding to each IndexedDB catalogue store. */
export const STORE_SNAPSHOT_COLLECTION: Readonly<
  Record<CatalogueStoreName, keyof MedicationCatalogueSnapshot>
> = {
  products: 'products',
  ingredients: 'activeIngredients',
  productIngredients: 'medicationIngredients',
  atcCodes: 'atcCodes',
  dosageForms: 'dosageForms',
  manufacturers: 'manufacturers',
  holders: 'marketingAuthorizationHolders',
  documents: 'regulatoryDocuments',
  sources: 'dataSources',
  datasetVersions: 'datasetVersions',
};

function projectProduct(
  generationId: string,
  entity: MedicationProduct,
): ProductRow {
  return {
    generationId,
    id: entity.id,
    entity,
    nameFolded: foldForIndex(entity.commercialName),
    dciFolded: foldFieldForIndex(entity.originalDciText),
    status: entity.status,
    atcKeys: entity.atcCodeIds.map((id) => atcKey(generationId, id)),
  };
}

function projectIngredient(
  generationId: string,
  entity: ActiveIngredient,
): IngredientRow {
  return {
    generationId,
    id: entity.id,
    entity,
    nameFolded: foldForIndex(entity.preferredName),
    dciFolded: foldFieldForIndex(entity.dci),
  };
}

function projectProductIngredient(
  generationId: string,
  entity: MedicationIngredient,
): ProductIngredientRow {
  return {
    generationId,
    id: entity.id,
    entity,
    productId: entity.productId,
    ingredientIdValue:
      entity.ingredientId.status === 'present'
        ? entity.ingredientId.value
        : null,
  };
}

function projectAtc(generationId: string, entity: ATCCode): AtcRow {
  return {
    generationId,
    id: entity.id,
    entity,
    code: entity.code,
  };
}

function projectDosageForm(
  generationId: string,
  entity: DosageForm,
): DosageFormRow {
  return {
    generationId,
    id: entity.id,
    entity,
    nameFolded: foldForIndex(entity.displayName),
  };
}

function projectManufacturer(
  generationId: string,
  entity: Manufacturer,
): ManufacturerRow {
  return {
    generationId,
    id: entity.id,
    entity,
    nameFolded: foldForIndex(entity.name),
  };
}

function projectHolder(
  generationId: string,
  entity: MarketingAuthorizationHolder,
): HolderRow {
  return {
    generationId,
    id: entity.id,
    entity,
    nameFolded: foldForIndex(entity.name),
  };
}

function projectDocument(
  generationId: string,
  entity: RegulatoryDocument,
): DocumentRow {
  return {
    generationId,
    id: entity.id,
    entity,
    productId: entity.productId,
    type: entity.type,
  };
}

function projectSource(generationId: string, entity: DataSource): SourceRow {
  return {
    generationId,
    id: entity.id,
    entity,
  };
}

function projectDatasetVersion(
  generationId: string,
  entity: DatasetVersion,
): DatasetVersionRow {
  return {
    generationId,
    id: entity.id,
    entity,
  };
}

function projectSlice<T, R>(
  items: readonly T[],
  start: number,
  end: number,
  project: (entity: T) => R,
): R[] {
  const limit = Math.min(end, items.length);
  const count = Math.max(0, limit - start);
  const result = new Array<R>(count);
  for (let index = 0; index < count; index += 1)
    result[index] = project(items[start + index]!);
  return result;
}

/** Number of source rows belonging to one catalogue store in a snapshot. */
export function storeRowCount(
  snapshot: MedicationCatalogueSnapshot,
  store: CatalogueStoreName,
): number {
  return snapshot[STORE_SNAPSHOT_COLLECTION[store]].length;
}

const STORE_SLICE_PROJECTORS: {
  readonly [K in CatalogueStoreName]: (
    generationId: string,
    snapshot: MedicationCatalogueSnapshot,
    start: number,
    end: number,
  ) => CatalogueRows[K];
} = {
  products: (generationId, snapshot, start, end) =>
    projectSlice(snapshot.products, start, end, (entity) =>
      projectProduct(generationId, entity),
    ),
  ingredients: (generationId, snapshot, start, end) =>
    projectSlice(snapshot.activeIngredients, start, end, (entity) =>
      projectIngredient(generationId, entity),
    ),
  productIngredients: (generationId, snapshot, start, end) =>
    projectSlice(snapshot.medicationIngredients, start, end, (entity) =>
      projectProductIngredient(generationId, entity),
    ),
  atcCodes: (generationId, snapshot, start, end) =>
    projectSlice(snapshot.atcCodes, start, end, (entity) =>
      projectAtc(generationId, entity),
    ),
  dosageForms: (generationId, snapshot, start, end) =>
    projectSlice(snapshot.dosageForms, start, end, (entity) =>
      projectDosageForm(generationId, entity),
    ),
  manufacturers: (generationId, snapshot, start, end) =>
    projectSlice(snapshot.manufacturers, start, end, (entity) =>
      projectManufacturer(generationId, entity),
    ),
  holders: (generationId, snapshot, start, end) =>
    projectSlice(snapshot.marketingAuthorizationHolders, start, end, (entity) =>
      projectHolder(generationId, entity),
    ),
  documents: (generationId, snapshot, start, end) =>
    projectSlice(snapshot.regulatoryDocuments, start, end, (entity) =>
      projectDocument(generationId, entity),
    ),
  sources: (generationId, snapshot, start, end) =>
    projectSlice(snapshot.dataSources, start, end, (entity) =>
      projectSource(generationId, entity),
    ),
  datasetVersions: (generationId, snapshot, start, end) =>
    projectSlice(snapshot.datasetVersions, start, end, (entity) =>
      projectDatasetVersion(generationId, entity),
    ),
};

/**
 * Project a slice `[start, end)` of one store's domain entities into immutable
 * Dexie rows keyed by `[generationId+id]`.
 */
export function projectStoreRowsSlice<K extends CatalogueStoreName>(
  generationId: string,
  snapshot: MedicationCatalogueSnapshot,
  store: K,
  start: number,
  end: number,
): CatalogueRows[K] {
  return STORE_SLICE_PROJECTORS[store](generationId, snapshot, start, end);
}

/** Project all rows of one store from a validated snapshot. */
export function projectStoreRows<K extends CatalogueStoreName>(
  generationId: string,
  snapshot: MedicationCatalogueSnapshot,
  store: K,
): CatalogueRows[K] {
  return projectStoreRowsSlice(
    generationId,
    snapshot,
    store,
    0,
    storeRowCount(snapshot, store),
  );
}

/**
 * Split one validated snapshot into immutable rows keyed by `[generationId+id]`.
 * Derived fields are index keys only; `entity` keeps the domain record exactly
 * as published and is what readers return.
 */
export function toCatalogueRows(
  generationId: string,
  snapshot: MedicationCatalogueSnapshot,
): CatalogueRows {
  return {
    products: projectStoreRows(generationId, snapshot, 'products'),
    ingredients: projectStoreRows(generationId, snapshot, 'ingredients'),
    productIngredients: projectStoreRows(
      generationId,
      snapshot,
      'productIngredients',
    ),
    atcCodes: projectStoreRows(generationId, snapshot, 'atcCodes'),
    dosageForms: projectStoreRows(generationId, snapshot, 'dosageForms'),
    manufacturers: projectStoreRows(generationId, snapshot, 'manufacturers'),
    holders: projectStoreRows(generationId, snapshot, 'holders'),
    documents: projectStoreRows(generationId, snapshot, 'documents'),
    sources: projectStoreRows(generationId, snapshot, 'sources'),
    datasetVersions: projectStoreRows(
      generationId,
      snapshot,
      'datasetVersions',
    ),
  };
}
