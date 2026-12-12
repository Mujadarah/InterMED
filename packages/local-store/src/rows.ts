import {
  canonicalPair,
  type DrugInteraction,
  type IngredientCrosswalkEntry,
  type InteractionEvidence,
  type MedicationCatalogueSnapshot,
} from '@intermed/domain';
import { foldFieldForIndex, foldForIndex } from './fold';
import type {
  AtcRow,
  CatalogueRows,
  DatasetVersionRow,
  DocumentRow,
  DosageFormRow,
  HolderRow,
  IngredientCrosswalkRow,
  IngredientRow,
  InteractionEvidenceRow,
  InteractionRecordRow,
  InteractionRows,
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

/**
 * Split one validated snapshot into immutable rows keyed by `[generationId+id]`.
 * Derived fields are index keys only; `entity` keeps the domain record exactly
 * as published and is what readers return.
 */
export function toCatalogueRows(
  generationId: string,
  snapshot: MedicationCatalogueSnapshot,
): CatalogueRows {
  const products: ProductRow[] = snapshot.products.map((entity) => ({
    generationId,
    id: entity.id,
    entity,
    nameFolded: foldForIndex(entity.commercialName),
    dciFolded: foldFieldForIndex(entity.originalDciText),
    status: entity.status,
    atcKeys: entity.atcCodeIds.map((id) => atcKey(generationId, id)),
  }));
  const ingredients: IngredientRow[] = snapshot.activeIngredients.map(
    (entity) => ({
      generationId,
      id: entity.id,
      entity,
      nameFolded: foldForIndex(entity.preferredName),
      dciFolded: foldFieldForIndex(entity.dci),
    }),
  );
  const productIngredients: ProductIngredientRow[] =
    snapshot.medicationIngredients.map((entity) => ({
      generationId,
      id: entity.id,
      entity,
      productId: entity.productId,
      ingredientIdValue:
        entity.ingredientId.status === 'present'
          ? entity.ingredientId.value
          : null,
    }));
  const atcCodes: AtcRow[] = snapshot.atcCodes.map((entity) => ({
    generationId,
    id: entity.id,
    entity,
    code: entity.code,
  }));
  const dosageForms: DosageFormRow[] = snapshot.dosageForms.map((entity) => ({
    generationId,
    id: entity.id,
    entity,
    nameFolded: foldForIndex(entity.displayName),
  }));
  const manufacturers: ManufacturerRow[] = snapshot.manufacturers.map(
    (entity) => ({
      generationId,
      id: entity.id,
      entity,
      nameFolded: foldForIndex(entity.name),
    }),
  );
  const holders: HolderRow[] = snapshot.marketingAuthorizationHolders.map(
    (entity) => ({
      generationId,
      id: entity.id,
      entity,
      nameFolded: foldForIndex(entity.name),
    }),
  );
  const documents: DocumentRow[] = snapshot.regulatoryDocuments.map(
    (entity) => ({
      generationId,
      id: entity.id,
      entity,
      productId: entity.productId,
      type: entity.type,
    }),
  );
  const sources: SourceRow[] = snapshot.dataSources.map((entity) => ({
    generationId,
    id: entity.id,
    entity,
  }));
  const datasetVersions: DatasetVersionRow[] = snapshot.datasetVersions.map(
    (entity) => ({ generationId, id: entity.id, entity }),
  );
  return {
    products,
    ingredients,
    productIngredients,
    atcCodes,
    dosageForms,
    manufacturers,
    holders,
    documents,
    sources,
    datasetVersions,
  };
}

/** Canonical index key for an unordered active ingredient pair. */
export function interactionPairIndexKey(first: string, second: string): string {
  return first <= second
    ? `${first}${UNIT}${second}`
    : `${second}${UNIT}${first}`;
}

/**
 * Split generation-scoped interaction records, linked evidence and ingredient
 * crosswalks into immutable IndexedDB rows keyed by `[generationId+id]`.
 */
export function toInteractionRows(
  generationId: string,
  records: readonly DrugInteraction[],
  evidence: readonly InteractionEvidence[],
  crosswalks: readonly IngredientCrosswalkEntry[],
): InteractionRows {
  const interactionRecords: InteractionRecordRow[] = records.map((entity) => {
    const [ingredientAId, ingredientBId] = canonicalPair(
      entity.ingredientAId,
      entity.ingredientBId,
    );
    return {
      generationId,
      id: entity.id,
      entity,
      pairKey: interactionPairIndexKey(ingredientAId, ingredientBId),
      ingredientAId,
      ingredientBId,
      sourceId: entity.sourceId,
    };
  });
  const interactionEvidence: InteractionEvidenceRow[] = evidence.map(
    (entity) => ({
      generationId,
      id: entity.id,
      entity,
      interactionId: entity.interactionId,
      sourceId: entity.sourceId,
    }),
  );
  const ingredientCrosswalks: IngredientCrosswalkRow[] = crosswalks.map(
    (entity) => ({
      generationId,
      id: entity.id,
      entity,
      canonicalIngredientId: entity.canonicalIngredientId,
      sourceId: entity.sourceId,
      sourceIngredientId: entity.sourceIngredientId,
    }),
  );
  return {
    interactionRecords,
    interactionEvidence,
    ingredientCrosswalks,
  };
}
