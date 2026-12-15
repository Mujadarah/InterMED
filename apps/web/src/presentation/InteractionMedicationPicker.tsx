import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type {
  GenerationReader,
  MedicationProductId,
  MedicationSearchRecord,
} from '@intermed/domain';
import {
  buildPickerIndex,
  formatCandidateMeta,
  loadSyntheticPickerRecords,
  nextActiveOptionIndex,
  searchSyntheticPicker,
  type PickerCandidate,
  type SelectedProductSummary,
} from './interaction-picker';

interface PickerOptionItemProps {
  readonly optionId: string;
  readonly candidate: PickerCandidate;
  readonly active: boolean;
  readonly replacing: boolean;
  readonly onSelect: (candidate: PickerCandidate) => void;
}

function PickerOptionItem({
  optionId,
  candidate,
  active,
  replacing,
  onSelect,
}: PickerOptionItemProps) {
  const metaParts = formatCandidateMeta(candidate);
  const statusTag = candidate.alreadySelected
    ? 'Already selected'
    : replacing
      ? 'Replace with this'
      : 'Select';
  const className = [
    'interaction-picker-option',
    active ? 'interaction-picker-option--active' : '',
    candidate.alreadySelected ? 'interaction-picker-option--selected' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <li
      id={optionId}
      role="option"
      aria-selected={active}
      aria-disabled={candidate.alreadySelected || undefined}
      className={className}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        if (!candidate.alreadySelected) onSelect(candidate);
      }}
      onKeyDown={(event) => {
        if (
          !candidate.alreadySelected &&
          (event.key === 'Enter' || event.key === ' ')
        ) {
          event.preventDefault();
          onSelect(candidate);
        }
      }}
    >
      <div className="interaction-picker-option-main">
        <span className="interaction-picker-option-name">
          {candidate.commercialName}
        </span>
        <span className="interaction-picker-option-action">{statusTag}</span>
      </div>
      {metaParts.length > 0 && (
        <p className="interaction-picker-meta">{metaParts.join(' · ')}</p>
      )}
      {candidate.sourceProductIdSuffix && (
        <p className="interaction-picker-meta">
          Source ID: {candidate.sourceProductIdSuffix}
        </p>
      )}
      {candidate.productIdSuffix && (
        <p className="interaction-picker-meta">
          Product ID: {candidate.productIdSuffix}
        </p>
      )}
    </li>
  );
}

function PickerReplaceBanner({
  product,
  onCancel,
}: {
  product: SelectedProductSummary;
  onCancel: () => void;
}) {
  return (
    <div className="interaction-replace-banner">
      <p>Replacing {product.commercialName}</p>
      <button
        type="button"
        className="interaction-secondary-button"
        onClick={onCancel}
      >
        Cancel replace
      </button>
    </div>
  );
}

function PickerResultsList({
  listboxId,
  candidates,
  activeIndex,
  replacing,
  onSelect,
}: {
  listboxId: string;
  candidates: readonly PickerCandidate[];
  activeIndex: number;
  replacing: boolean;
  onSelect: (candidate: PickerCandidate) => void;
}) {
  return (
    <ul
      id={listboxId}
      role="listbox"
      aria-label="Matching fictional products"
      className="interaction-picker-listbox"
    >
      {candidates.map((candidate, optionIndex) => (
        <PickerOptionItem
          key={candidate.productId}
          optionId={`${listboxId}-opt-${optionIndex}`}
          candidate={candidate}
          active={optionIndex === activeIndex}
          replacing={replacing}
          onSelect={onSelect}
        />
      ))}
    </ul>
  );
}

interface PickerCache {
  readonly generationId: string;
  readonly records: readonly MedicationSearchRecord[];
}

function formatSearchCount(count: number): string {
  if (count === 0) return 'No matching fictional products.';
  return `${count} matching fictional ${count === 1 ? 'product' : 'products'}.`;
}

function useSyntheticPickerState({
  generationId,
  openReader,
  selectedIds,
  replacingId,
  onRecordsLoaded,
  onStatusChange,
}: {
  generationId: string;
  openReader: () => Promise<GenerationReader | null>;
  selectedIds: readonly MedicationProductId[];
  replacingId: MedicationProductId | null;
  onRecordsLoaded: (records: readonly MedicationSearchRecord[]) => void;
  onStatusChange: (message: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [cache, setCache] = useState<PickerCache | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [listClosed, setListClosed] = useState(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const loadingGenerationRef = useRef<string | null>(null);

  const records =
    cache && cache.generationId === generationId ? cache.records : null;
  const index = useMemo(
    () => (records ? buildPickerIndex(records) : null),
    [records],
  );
  const outcome = useMemo(
    () =>
      index
        ? searchSyntheticPicker(index, query, selectedIds, replacingId)
        : { normalizedQuery: '', candidates: [], total: 0, truncated: false },
    [index, query, selectedIds, replacingId],
  );

  function ensureRecordsLoaded() {
    if (records || loadingGenerationRef.current === generationId) return;
    loadingGenerationRef.current = generationId;
    setLoading(true);
    setLoadFailed(false);
    const requestedGeneration = generationId;
    void loadSyntheticPickerRecords(openReader, requestedGeneration).then(
      (loaded) => {
        if (!mounted.current) return;
        loadingGenerationRef.current = null;
        setLoading(false);
        setCache({ generationId: requestedGeneration, records: loaded });
        onRecordsLoaded(loaded);
      },
      () => {
        if (!mounted.current) return;
        loadingGenerationRef.current = null;
        setLoading(false);
        setLoadFailed(true);
      },
    );
  }

  function handleQueryChange(nextValue: string) {
    setQuery(nextValue);
    setActiveIndex(-1);
    setListClosed(false);
    if (!nextValue.trim()) {
      onStatusChange('');
      return;
    }
    ensureRecordsLoaded();
  }

  useEffect(() => {
    if (index && !listClosed && query.trim())
      onStatusChange(formatSearchCount(outcome.candidates.length));
  }, [index, listClosed, query, outcome.candidates.length, onStatusChange]);

  function clearAfterSelect() {
    setQuery('');
    setActiveIndex(-1);
    setListClosed(true);
  }

  return {
    query,
    loading,
    loadFailed,
    activeIndex,
    listClosed,
    outcome,
    setActiveIndex,
    setListClosed,
    handleQueryChange,
    clearAfterSelect,
  };
}

export interface InteractionMedicationPickerProps {
  readonly generationId: string;
  readonly openReader: () => Promise<GenerationReader | null>;
  readonly selectedIds: readonly MedicationProductId[];
  readonly replacingProduct: SelectedProductSummary | null;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onCancelReplace: () => void;
  readonly onRecordsLoaded: (
    records: readonly MedicationSearchRecord[],
  ) => void;
  readonly onPickProduct: (record: MedicationSearchRecord) => void;
  readonly onStatusChange: (message: string) => void;
}

export function InteractionMedicationPicker({
  generationId,
  openReader,
  selectedIds,
  replacingProduct,
  inputRef,
  onCancelReplace,
  onRecordsLoaded,
  onPickProduct,
  onStatusChange,
}: InteractionMedicationPickerProps) {
  const inputId = useId();
  const listboxId = useId();
  const hintId = useId();
  const picker = useSyntheticPickerState({
    generationId,
    openReader,
    selectedIds,
    replacingId: replacingProduct?.productId ?? null,
    onRecordsLoaded,
    onStatusChange,
  });

  const hasQuery = picker.query.trim().length > 0;
  const showListbox =
    hasQuery &&
    !picker.listClosed &&
    !picker.loading &&
    !picker.loadFailed &&
    picker.outcome.candidates.length > 0;
  const activeOptionId =
    showListbox &&
    picker.activeIndex >= 0 &&
    picker.activeIndex < picker.outcome.candidates.length
      ? `${listboxId}-opt-${picker.activeIndex}`
      : undefined;

  function chooseCandidate(candidate: PickerCandidate) {
    if (candidate.alreadySelected) return;
    onPickProduct(candidate.record);
    picker.clearAfterSelect();
    onStatusChange(
      replacingProduct
        ? `Replaced ${replacingProduct.commercialName} with ${candidate.commercialName}.`
        : `Selected ${candidate.commercialName}.`,
    );
    inputRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      if (showListbox || picker.activeIndex >= 0) {
        event.preventDefault();
        picker.setActiveIndex(-1);
        picker.setListClosed(true);
      } else if (picker.query) {
        event.preventDefault();
        picker.handleQueryChange('');
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!showListbox || picker.activeIndex < 0) return;
      const chosen = picker.outcome.candidates[picker.activeIndex];
      if (chosen && !chosen.alreadySelected) chooseCandidate(chosen);
      return;
    }
    if (!showListbox) return;
    const next = nextActiveOptionIndex(
      picker.activeIndex,
      event.key,
      picker.outcome.candidates.length,
    );
    if (next !== null) {
      event.preventDefault();
      picker.setActiveIndex(next);
    }
  }

  const labelText = replacingProduct
    ? `Search fictional replacement for ${replacingProduct.commercialName}`
    : 'Search fictional products to add';

  return (
    <div className="interaction-picker">
      {replacingProduct && (
        <PickerReplaceBanner
          product={replacingProduct}
          onCancel={() => {
            onCancelReplace();
            onStatusChange('');
            inputRef.current?.focus();
          }}
        />
      )}
      <label htmlFor={inputId}>{labelText}</label>
      <div className="interaction-picker-controls">
        <input
          ref={inputRef}
          id={inputId}
          type="search"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          value={picker.query}
          aria-autocomplete="list"
          aria-expanded={showListbox}
          aria-controls={showListbox ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          aria-describedby={hintId}
          placeholder="Type a fictional product or ingredient name"
          onChange={(event) => picker.handleQueryChange(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        {hasQuery && (
          <button
            type="button"
            className="interaction-secondary-button"
            onClick={() => {
              picker.handleQueryChange('');
              inputRef.current?.focus();
            }}
          >
            Clear search
          </button>
        )}
      </div>
      <p id={hintId} className="interaction-picker-hint">
        Synthetic offline fixture only. Choose a product explicitly from the
        list; typing or pressing Enter without choosing a result never selects
        or checks interactions.
      </p>
      {picker.loadFailed && (
        <p role="alert" className="search-error">
          Fictional product list could not be loaded.
        </p>
      )}
      {hasQuery &&
        !picker.loading &&
        !picker.loadFailed &&
        !picker.listClosed &&
        picker.outcome.candidates.length === 0 && (
          <p className="interaction-picker-empty">
            No matching fictional products found.
          </p>
        )}
      {showListbox && (
        <PickerResultsList
          listboxId={listboxId}
          candidates={picker.outcome.candidates}
          activeIndex={picker.activeIndex}
          replacing={Boolean(replacingProduct)}
          onSelect={chooseCandidate}
        />
      )}
    </div>
  );
}
