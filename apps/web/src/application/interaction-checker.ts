import {
  evaluateInteractions,
  type EvaluatedPairCoverage,
  type GenerationReader,
  type MedicationProductId,
  type MedicationCatalogueSnapshot,
} from '@intermed/domain';
import { createSyntheticInteractionProvider } from '../preview/synthetic-interaction-provider';

const provider = createSyntheticInteractionProvider();
export const checkerSource = provider.describe();

export function coverageLabel(entry: EvaluatedPairCoverage) {
  if (entry.status === 'reported') return 'Synthetic record reported';
  if (
    entry.status === 'covered-no-record' &&
    !entry.stale &&
    entry.sourceId === checkerSource.sourceId &&
    entry.sourceVersion === checkerSource.sourceVersion &&
    entry.providerId === checkerSource.providerId
  )
    return 'No record in the evaluated synthetic source';
  return 'Not evaluated';
}

// Use one pinned generation for the entire check. Read only the selected
// product joins, without migrating or duplicating the offline catalogue.
export async function checkInteractions(
  openReader: () => Promise<GenerationReader | null>,
  generationId: string,
  productIds: readonly MedicationProductId[],
) {
  const reader = await openReader();
  if (!reader) throw new Error('No local catalogue');
  try {
    if (reader.generationId !== generationId || !reader.generation.synthetic)
      throw new Error('Synthetic generation required');
    const details = await Promise.all(
      [...new Set(productIds)].map(async (id) => {
        const detail = await reader.productDetail(id);
        if (
          !detail ||
          detail.generation.generationId !== generationId ||
          detail.datasetVersion?.id !== generationId ||
          detail.product.datasetVersionId !== generationId
        )
          throw new Error('Unavailable selection');
        return detail;
      }),
    );
    const version = details[0]?.datasetVersion;
    if (!version) throw new Error('Select a product');
    const links = details.flatMap((item) => item.ingredients);
    const ingredients = new Map(
      links.flatMap((link) =>
        link.activeIngredient
          ? [[link.activeIngredient.id, link.activeIngredient] as const]
          : [],
      ),
    );
    const snapshot: MedicationCatalogueSnapshot = {
      datasetVersions: [version],
      products: details.map((item) => item.product),
      medicationIngredients: links.map((link) => link.medicationIngredient),
      activeIngredients: [...ingredients.values()],
      dataSources: [],
      atcCodes: [],
      dosageForms: [],
      manufacturers: [],
      marketingAuthorizationHolders: [],
      regulatoryDocuments: [],
    };
    const evaluation = await evaluateInteractions(
      { snapshot, productIds, datasetVersionId: version.id },
      provider,
      { online: false, maxPairs: 780 },
    );
    return { evaluation, ingredients, products: snapshot.products };
  } finally {
    reader.release();
  }
}
