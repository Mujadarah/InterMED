import { createContext, useContext } from 'react';
import type { ActiveIngredientId, MedicationProductId } from '@intermed/domain';

export interface SelectedProductItem {
  readonly id: MedicationProductId;
  readonly displayName: string;
}

export interface SelectedIngredientItem {
  readonly id: ActiveIngredientId;
  readonly displayName: string;
}

export interface InteractionSelectionContextValue {
  /** False when rendered outside InteractionSelectionProvider (e.g. isolated unit tests). */
  readonly available: boolean;
  readonly products: readonly SelectedProductItem[];
  readonly ingredients: readonly SelectedIngredientItem[];
  addProduct(item: SelectedProductItem): void;
  removeProduct(id: MedicationProductId): void;
  hasProduct(id: MedicationProductId): boolean;
  addIngredient(item: SelectedIngredientItem): void;
  removeIngredient(id: ActiveIngredientId): void;
  hasIngredient(id: ActiveIngredientId): boolean;
  clear(): void;
}

const noop = () => {};

const fallbackSelection: InteractionSelectionContextValue = {
  available: false,
  products: [],
  ingredients: [],
  addProduct: noop,
  removeProduct: noop,
  hasProduct: () => false,
  addIngredient: noop,
  removeIngredient: noop,
  hasIngredient: () => false,
  clear: noop,
};

export const InteractionSelectionContext =
  createContext<InteractionSelectionContextValue>(fallbackSelection);

export function useInteractionSelection(): InteractionSelectionContextValue {
  return useContext(InteractionSelectionContext);
}
