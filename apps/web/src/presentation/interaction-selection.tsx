import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { ActiveIngredientId, MedicationProductId } from '@intermed/domain';
import {
  InteractionSelectionContext,
  type InteractionSelectionContextValue,
  type SelectedIngredientItem,
  type SelectedProductItem,
} from './interaction-selection-context';

/**
 * In-memory selection state shared between `/search`, `/medication/:productId`,
 * and `/interactions`. Never persisted to IndexedDB, localStorage, or diagnostics.
 */
export function InteractionSelectionProvider({
  children,
  initialProducts = [],
  initialIngredients = [],
}: {
  readonly children: ReactNode;
  readonly initialProducts?: readonly SelectedProductItem[];
  readonly initialIngredients?: readonly SelectedIngredientItem[];
}) {
  const [products, setProducts] = useState<readonly SelectedProductItem[]>(
    () => [...initialProducts],
  );
  const [ingredients, setIngredients] = useState<
    readonly SelectedIngredientItem[]
  >(() => [...initialIngredients]);

  const addProduct = useCallback((item: SelectedProductItem) => {
    setProducts((current) =>
      current.some((entry) => entry.id === item.id)
        ? current
        : [...current, item],
    );
  }, []);

  const removeProduct = useCallback((id: MedicationProductId) => {
    setProducts((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const hasProduct = useCallback(
    (id: MedicationProductId) => products.some((entry) => entry.id === id),
    [products],
  );

  const addIngredient = useCallback((item: SelectedIngredientItem) => {
    setIngredients((current) =>
      current.some((entry) => entry.id === item.id)
        ? current
        : [...current, item],
    );
  }, []);

  const removeIngredient = useCallback((id: ActiveIngredientId) => {
    setIngredients((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const hasIngredient = useCallback(
    (id: ActiveIngredientId) => ingredients.some((entry) => entry.id === id),
    [ingredients],
  );

  const clear = useCallback(() => {
    setProducts([]);
    setIngredients([]);
  }, []);

  const value = useMemo<InteractionSelectionContextValue>(
    () => ({
      available: true,
      products,
      ingredients,
      addProduct,
      removeProduct,
      hasProduct,
      addIngredient,
      removeIngredient,
      hasIngredient,
      clear,
    }),
    [
      products,
      ingredients,
      addProduct,
      removeProduct,
      hasProduct,
      addIngredient,
      removeIngredient,
      hasIngredient,
      clear,
    ],
  );

  return (
    <InteractionSelectionContext.Provider value={value}>
      {children}
    </InteractionSelectionContext.Provider>
  );
}
