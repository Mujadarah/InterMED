import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Link } from 'react-router';
import type {
  ActiveIngredient,
  ActiveIngredientId,
  CanonicalIngredientPair,
  DatasetStateSource,
  DatasetUpdateState,
  InteractionDisagreement,
  InteractionEvaluation,
  LocalDatasetGeneration,
  MedicationProductId,
  ProviderAvailability,
} from '@intermed/domain';
import type {
  InteractionCheckerService,
  InteractionCheckOutcome,
} from '../application/interaction-checker';
import type {
  MedicationSearchResponse,
  MedicationSearchService,
} from '../application/medication-search';
import { datasetAgeText } from './dataset-age';
import { useInteractionSelection } from './interaction-selection-context';
import { useRouteHeadingFocus } from './route-focus';

const SEARCH_DEBOUNCE_MS = 180;
const EMPTY_INGREDIENTS: readonly ActiveIngredient[] = [];

function generationOf(
  state: DatasetUpdateState,
): LocalDatasetGeneration | null {
  return 'generation' in state ? state.generation : null;
}

function subscribeToOnlineStatus(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribeToOnlineStatus,
    () => navigator.onLine,
    () => true,
  );
}

function nonEmpty(value: string | undefined): string | null {
  return value && value.trim() ? value.trim() : null;
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function availabilityText(availability: ProviderAvailability | null): string {
  switch (availability) {
    case 'offline-licensed':
      return 'Local offline provider';
    case 'online-only':
      return 'Online-only provider';
    case null:
      return 'No active provider';
  }
}

function pairKey(pair: CanonicalIngredientPair): string {
  return `${pair[0]}::${pair[1]}`;
}

function ingredientLabel(
  id: ActiveIngredientId,
  names: Readonly<Record<string, string>>,
): string {
  return names[id] ?? id;
}

function pairTitle(
  pair: CanonicalIngredientPair,
  names: Readonly<Record<string, string>>,
): string {
  return `${ingredientLabel(pair[0], names)} + ${ingredientLabel(pair[1], names)}`;
}

function unresolvedReasonText(reason: string): string {
  switch (reason) {
    case 'product-not-found':
      return 'Product is not present in the active local dataset generation.';
    case 'no-ingredients':
      return 'Product has no active ingredient records in the active dataset.';
    case 'unresolved-mapping':
      return 'Product has unmapped or unresolved active ingredient records.';
    case 'confirmed-mapping-missing-ingredient':
    case 'dangling-ingredient':
    case 'unknown-ingredient':
      return 'Active ingredient record is not present in the active local dataset generation.';
    case 'unreviewed-ingredient-mapping':
      return 'Ingredient mapping has not been reviewed for interaction evaluation.';
    default:
      return reason;
  }
}

function productExpansionText(
  productId: MedicationProductId,
  evaluation: InteractionEvaluation | null,
  ingredientNames: Readonly<Record<string, string>>,
): string | null {
  if (!evaluation) return null;
  const expansion = evaluation.selectedProductToIngredientMappings.find(
    (entry) => entry.productId === productId,
  );
  if (!expansion) return null;
  if (expansion.ingredientIds.length === 0)
    return 'No confirmed active ingredient mapping';
  const labels = expansion.ingredientIds.map((id) =>
    ingredientLabel(id, ingredientNames),
  );
  if (labels.length === 1) return `Expanded: ${labels[0]}`;
  return `Expanded combination: ${labels.join(' + ')}`;
}

function DisagreementBox({
  disagreements,
  ingredientNames,
}: {
  readonly disagreements: readonly InteractionDisagreement[];
  readonly ingredientNames: Readonly<Record<string, string>>;
}) {
  if (disagreements.length === 0) return null;
  return (
    <section
      className="interactions-disagreement"
      aria-label="Source disagreements"
    >
      <h3>Source disagreements</h3>
      <p>
        Sources disagree on the following pairs. Each source report is preserved
        without collapsing or silently preferring one source.
      </p>
      <ul>
        {disagreements.map((entry) => (
          <li key={pairKey(entry.pair)}>
            <strong>{pairTitle(entry.pair, ingredientNames)}</strong> (
            {entry.reasons.includes('severity-terms-differ')
              ? 'severity differs across sources'
              : entry.reasons.join(', ')}
            ):{' '}
            {entry.severityTerms
              .map(
                (term) =>
                  `${term.providerId} (${term.sourceVersion}): ${term.severity}`,
              )
              .join(' · ')}
          </li>
        ))}
      </ul>
    </section>
  );
}

function InteractionSuggestionsList({
  productMatches,
  matchingIngredients,
  selection,
  onAddProduct,
  onAddIngredient,
}: {
  readonly productMatches: MedicationSearchResponse | null;
  readonly matchingIngredients: readonly ActiveIngredient[];
  readonly selection: ReturnType<typeof useInteractionSelection>;
  readonly onAddProduct: (id: MedicationProductId, displayName: string) => void;
  readonly onAddIngredient: (
    id: ActiveIngredientId,
    displayName: string,
  ) => void;
}) {
  if (
    (!productMatches || productMatches.results.length === 0) &&
    matchingIngredients.length === 0
  ) {
    return null;
  }
  return (
    <ul
      className="interactions-suggestions"
      aria-label="Matching medications and active ingredients"
    >
      {productMatches?.results.slice(0, 6).map((match) => {
        const product = match.record.product;
        const strength =
          product.strengthText.status === 'present' &&
          product.strengthText.value.trim()
            ? ` ${product.strengthText.value.trim()}`
            : '';
        const displayName = `${product.commercialName}${strength}`;
        const added = selection.hasProduct(product.id);
        return (
          <li key={product.id} className="interactions-suggestion-row">
            <div>
              <span className="interactions-suggestion-name">
                {displayName}
              </span>
              <span className="interactions-suggestion-kind">Product</span>
            </div>
            <button
              type="button"
              className="interactions-secondary-button"
              disabled={added}
              onClick={() => onAddProduct(product.id, displayName)}
            >
              {added ? 'Added' : 'Add'}
            </button>
          </li>
        );
      })}
      {matchingIngredients.map((ingredient) => {
        const added = selection.hasIngredient(ingredient.id);
        return (
          <li key={ingredient.id} className="interactions-suggestion-row">
            <div>
              <span className="interactions-suggestion-name">
                {ingredient.preferredName}
              </span>
              <span className="interactions-suggestion-kind">
                Active ingredient
              </span>
            </div>
            <button
              type="button"
              className="interactions-secondary-button"
              disabled={added}
              onClick={() =>
                onAddIngredient(ingredient.id, ingredient.preferredName)
              }
            >
              {added ? 'Added' : 'Add'}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function SelectedItemsList({
  selection,
  evaluation,
  productNames,
  ingredientNames,
  onAnnounce,
}: {
  readonly selection: ReturnType<typeof useInteractionSelection>;
  readonly evaluation: InteractionEvaluation | null;
  readonly productNames: Readonly<Record<string, string>>;
  readonly ingredientNames: Readonly<Record<string, string>>;
  readonly onAnnounce: (message: string) => void;
}) {
  const totalItems = selection.products.length + selection.ingredients.length;
  if (totalItems === 0) {
    return (
      <p className="interactions-empty-tray">
        No medications or active ingredients selected yet. Add items above or
        from{' '}
        <Link to="/search" tabIndex={0}>
          Medication search
        </Link>
        .
      </p>
    );
  }
  return (
    <ul
      className="interactions-selected-list"
      aria-label="Selected medications and ingredients"
    >
      {selection.products.map((item) => {
        const expansion = productExpansionText(
          item.id,
          evaluation,
          ingredientNames,
        );
        const label = productNames[item.id] ?? item.displayName;
        return (
          <li key={item.id} className="interactions-selected-item">
            <div className="interactions-selected-copy">
              <span className="interactions-selected-name">{label}</span>
              {expansion && (
                <span className="interactions-selected-expansion">
                  {expansion}
                </span>
              )}
            </div>
            <button
              type="button"
              className="interactions-remove-button"
              aria-label={`Remove ${label} from interaction check`}
              onClick={() => {
                selection.removeProduct(item.id);
                onAnnounce(`Removed ${label} from interaction check.`);
              }}
            >
              Remove
            </button>
          </li>
        );
      })}
      {selection.ingredients.map((item) => {
        const label = ingredientNames[item.id] ?? item.displayName;
        return (
          <li key={item.id} className="interactions-selected-item">
            <div className="interactions-selected-copy">
              <span className="interactions-selected-name">{label}</span>
              <span className="interactions-selected-expansion">
                Direct active ingredient
              </span>
            </div>
            <button
              type="button"
              className="interactions-remove-button"
              aria-label={`Remove ${label} from interaction check`}
              onClick={() => {
                selection.removeIngredient(item.id);
                onAnnounce(`Removed ${label} from interaction check.`);
              }}
            >
              Remove
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function TrayNotices({
  evaluation,
  productNames,
  ingredientNames,
}: {
  readonly evaluation: InteractionEvaluation | null;
  readonly productNames: Readonly<Record<string, string>>;
  readonly ingredientNames: Readonly<Record<string, string>>;
}) {
  if (!evaluation) return null;
  return (
    <>
      {evaluation.duplicateExposure.length > 0 && (
        <div className="interactions-duplicate-group">
          {evaluation.duplicateExposure.map((dup) => (
            <p
              key={dup.ingredientId}
              className="interactions-duplicate-notice"
              role="status"
            >
              <strong>Duplicate ingredient exposure:</strong>{' '}
              {ingredientLabel(dup.ingredientId, ingredientNames)} appears in{' '}
              {dup.productIds.length} selected products (not evaluated as a
              self-interaction).
            </p>
          ))}
        </div>
      )}

      {evaluation.unresolvedInputs.length > 0 && (
        <div className="interactions-unresolved" role="alert">
          <h3>Unresolved inputs</h3>
          <ul>
            {evaluation.unresolvedInputs.map((item, index) => (
              <li
                key={`${item.productId ?? item.ingredientId ?? item.reason}-${index}`}
              >
                <strong>
                  {item.productId
                    ? (productNames[item.productId] ?? item.productId)
                    : item.ingredientId
                      ? (ingredientNames[item.ingredientId] ??
                        item.ingredientId)
                      : 'Selected input'}
                </strong>
                : {unresolvedReasonText(item.reason)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function ReportedInteractionCard({
  interaction,
  evidence,
  ingredientNames,
  generationVersion,
  sourceAge,
}: {
  readonly interaction: InteractionEvaluation['interactions'][number];
  readonly evidence: readonly InteractionEvaluation['evidence'][number][];
  readonly ingredientNames: Readonly<Record<string, string>>;
  readonly generationVersion: string;
  readonly sourceAge: string;
}) {
  const pair: CanonicalIngredientPair = [
    interaction.ingredientAId,
    interaction.ingredientBId,
  ];
  const mechanism = nonEmpty(interaction.mechanism);
  const management = nonEmpty(interaction.management);
  const monitoring = nonEmpty(interaction.monitoring);
  const alternatives = nonEmpty(interaction.alternatives);
  const clinicalEffect =
    nonEmpty(interaction.clinicalEffect) ?? 'Not provided by source';
  const severity = nonEmpty(interaction.severity) ?? 'Reported';

  return (
    <article className="interaction-card interaction-card-reported">
      <header className="interaction-card-header">
        <h3>{pairTitle(pair, ingredientNames)}</h3>
        <span className="severity-badge">{severity} (source vocabulary)</span>
      </header>
      <dl className="interaction-details">
        <div>
          <dt>Clinical effect</dt>
          <dd>{clinicalEffect}</dd>
        </div>
        {mechanism && (
          <div>
            <dt>Mechanism</dt>
            <dd>{mechanism}</dd>
          </div>
        )}
        {management && (
          <div>
            <dt>Management</dt>
            <dd>{management}</dd>
          </div>
        )}
        {monitoring && (
          <div>
            <dt>Monitoring</dt>
            <dd>{monitoring}</dd>
          </div>
        )}
        {alternatives && (
          <div>
            <dt>Alternatives</dt>
            <dd>{alternatives}</dd>
          </div>
        )}
        {evidence.length > 0 && (
          <div>
            <dt>Evidence</dt>
            <dd>
              {evidence
                .map((item) =>
                  [
                    nonEmpty(item.evidenceLevel),
                    nonEmpty(item.title),
                    nonEmpty(item.organization),
                  ]
                    .filter(Boolean)
                    .join(' — '),
                )
                .filter(Boolean)
                .join('; ')}
            </dd>
          </div>
        )}
        <div>
          <dt>Source</dt>
          <dd>
            {interaction.sourceVersion} · Local generation {generationVersion} ·{' '}
            {sourceAge}
          </dd>
        </div>
      </dl>
    </article>
  );
}

function PairwiseCoverageCards({
  readyOutcome,
  ingredientNames,
  totalPairCount,
  evaluatedPairCount,
  coveredNoRecordPairs,
  uncoveredOrUnavailablePairs,
}: {
  readonly readyOutcome: Extract<InteractionCheckOutcome, { status: 'ready' }>;
  readonly ingredientNames: Readonly<Record<string, string>>;
  readonly totalPairCount: number;
  readonly evaluatedPairCount: number;
  readonly coveredNoRecordPairs: readonly InteractionEvaluation['evaluatedPairCoverage'][number][];
  readonly uncoveredOrUnavailablePairs: readonly InteractionEvaluation['evaluatedPairCoverage'][number][];
}) {
  const footer = (
    <p className="interaction-card-footer">
      {evaluatedPairCount} of {totalPairCount} pairs evaluated ·{' '}
      {availabilityText(readyOutcome.provider.availability)}
    </p>
  );

  return (
    <>
      {coveredNoRecordPairs.length > 0 && (
        <article className="interaction-card interaction-card-no-record">
          <ul
            className="no-record-pair-list"
            aria-label="Pairs with no reported interaction in evaluated coverage"
          >
            {coveredNoRecordPairs.map((entry) => (
              <li key={pairKey(entry.pair)}>
                {pairTitle(entry.pair, ingredientNames)}
              </li>
            ))}
          </ul>
          <p className="no-record-disclaimer">
            No reported interaction within evaluated coverage — not proof of
            safety.
          </p>
          {footer}
        </article>
      )}

      {uncoveredOrUnavailablePairs.length > 0 && (
        <article className="interaction-card interaction-card-uncovered">
          <h3>Pairs not evaluated</h3>
          <ul className="no-record-pair-list">
            {uncoveredOrUnavailablePairs.map((entry) => (
              <li key={pairKey(entry.pair)}>
                {pairTitle(entry.pair, ingredientNames)} —{' '}
                {entry.status === 'not-covered'
                  ? 'Not covered by active provider'
                  : 'Unsupported clinical context'}
                {entry.reason ? ` (${entry.reason})` : ''}
              </li>
            ))}
          </ul>
          {footer}
        </article>
      )}

      {coveredNoRecordPairs.length === 0 &&
        uncoveredOrUnavailablePairs.length === 0 &&
        footer}
    </>
  );
}

function PairwiseStatusNotice({
  evaluating,
  outcome,
  evaluation,
  totalItems,
  uniqueIngredientCount,
}: {
  readonly evaluating: boolean;
  readonly outcome: InteractionCheckOutcome | null;
  readonly evaluation: InteractionEvaluation | null;
  readonly totalItems: number;
  readonly uniqueIngredientCount: number;
}) {
  if (evaluating) {
    return <p role="status">Evaluating pairwise interactions…</p>;
  }
  if (outcome?.status === 'error') {
    return (
      <p className="interactions-alert" role="alert">
        Interaction evaluation could not be completed. Try again or check{' '}
        <Link to="/status" tabIndex={0}>
          development status
        </Link>
        .
      </p>
    );
  }
  if (totalItems === 0) {
    return (
      <p className="interactions-guidance">
        Select at least two medications or active ingredients to evaluate
        pairwise interactions.
      </p>
    );
  }
  if (evaluation?.pairLimit) {
    return (
      <div className="interactions-alert" role="alert">
        <h3>Pair evaluation limit exceeded</h3>
        <p>
          {evaluation.pairLimit.pairCount} unordered pairs exceed the maximum of{' '}
          {evaluation.pairLimit.maxPairs}. No pairs were silently truncated.
          Remove items to evaluate.
        </p>
      </div>
    );
  }
  if (evaluation?.status === 'unavailable') {
    return (
      <div className="interactions-alert" role="alert">
        <h3>Interaction evaluation unavailable</h3>
        <p>
          {evaluation.unavailableReason === 'offline-provider-requires-network'
            ? 'The active interaction provider requires an internet connection and cannot evaluate while offline.'
            : `The active interaction provider is unavailable (${evaluation.unavailableReason ?? 'unavailable'}).`}
        </p>
      </div>
    );
  }
  if (evaluation && uniqueIngredientCount < 2) {
    return (
      <p className="interactions-guidance">
        Select at least two distinct active ingredients to evaluate pairwise
        interactions.
      </p>
    );
  }
  return null;
}

function PairwiseEvaluationSection({
  evaluating,
  outcome,
  readyOutcome,
  evaluation,
  ingredientNames,
  totalItems,
  uniqueIngredientCount,
  totalPairCount,
  evaluatedPairCount,
  coveredNoRecordPairs,
  uncoveredOrUnavailablePairs,
  evidenceByInteractionId,
}: {
  readonly evaluating: boolean;
  readonly outcome: InteractionCheckOutcome | null;
  readonly readyOutcome: Extract<
    InteractionCheckOutcome,
    { status: 'ready' }
  > | null;
  readonly evaluation: InteractionEvaluation | null;
  readonly ingredientNames: Readonly<Record<string, string>>;
  readonly totalItems: number;
  readonly uniqueIngredientCount: number;
  readonly totalPairCount: number;
  readonly evaluatedPairCount: number;
  readonly coveredNoRecordPairs: readonly InteractionEvaluation['evaluatedPairCoverage'][number][];
  readonly uncoveredOrUnavailablePairs: readonly InteractionEvaluation['evaluatedPairCoverage'][number][];
  readonly evidenceByInteractionId: ReadonlyMap<
    string,
    readonly InteractionEvaluation['evidence'][number][]
  >;
}) {
  const showResults =
    !evaluating &&
    readyOutcome !== null &&
    evaluation !== null &&
    !evaluation.pairLimit &&
    evaluation.status !== 'unavailable' &&
    uniqueIngredientCount >= 2;

  return (
    <section
      className="interactions-results"
      aria-labelledby="pairwise-evaluation-title"
      aria-busy={evaluating}
    >
      <h2 id="pairwise-evaluation-title">Pairwise evaluation</h2>

      <PairwiseStatusNotice
        evaluating={evaluating}
        outcome={outcome}
        evaluation={evaluation}
        totalItems={totalItems}
        uniqueIngredientCount={uniqueIngredientCount}
      />

      {showResults && (
        <>
          {evaluation.interactions.map((interaction) => (
            <ReportedInteractionCard
              key={interaction.id}
              interaction={interaction}
              evidence={evidenceByInteractionId.get(interaction.id) ?? []}
              ingredientNames={ingredientNames}
              generationVersion={readyOutcome.generation.version}
              sourceAge={datasetAgeText(readyOutcome.generation.downloadedAt)}
            />
          ))}

          <DisagreementBox
            disagreements={readyOutcome.disagreements}
            ingredientNames={ingredientNames}
          />

          <PairwiseCoverageCards
            readyOutcome={readyOutcome}
            ingredientNames={ingredientNames}
            totalPairCount={totalPairCount}
            evaluatedPairCount={evaluatedPairCount}
            coveredNoRecordPairs={coveredNoRecordPairs}
            uncoveredOrUnavailablePairs={uncoveredOrUnavailablePairs}
          />
        </>
      )}
    </section>
  );
}

function useSelectableIngredients(
  generationId: string | null,
  interactionChecker: InteractionCheckerService,
) {
  const [ingredientsState, setIngredientsState] = useState<{
    readonly generationId: string;
    readonly rows: readonly ActiveIngredient[];
  } | null>(null);

  useEffect(() => {
    if (!generationId) return;
    let current = true;
    void interactionChecker.listSelectableIngredients().then(
      (rows) => {
        if (current) setIngredientsState({ generationId, rows });
      },
      () => {
        if (current) setIngredientsState({ generationId, rows: [] });
      },
    );
    return () => {
      current = false;
    };
  }, [generationId, interactionChecker]);

  return generationId && ingredientsState?.generationId === generationId
    ? ingredientsState.rows
    : EMPTY_INGREDIENTS;
}

function useProductSuggestions(
  generationId: string | null,
  query: string,
  search: MedicationSearchService,
) {
  const [productSearchState, setProductSearchState] = useState<{
    readonly key: string;
    readonly response: MedicationSearchResponse;
  } | null>(null);
  const trimmedQuery = query.trim();
  const productSearchKey =
    generationId && trimmedQuery ? `${generationId}::${trimmedQuery}` : null;

  useEffect(() => {
    if (!productSearchKey || !trimmedQuery) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void search.search(trimmedQuery, controller.signal).then(
        (response) => {
          if (!controller.signal.aborted)
            setProductSearchState({ key: productSearchKey, response });
        },
        () => {
          if (!controller.signal.aborted) setProductSearchState(null);
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [productSearchKey, search, trimmedQuery]);

  return {
    productMatches:
      productSearchKey && productSearchState?.key === productSearchKey
        ? productSearchState.response
        : null,
    clearProductSearch: () => setProductSearchState(null),
  };
}

function useInteractionEvaluation(
  generationId: string | null,
  online: boolean,
  interactionChecker: InteractionCheckerService,
  selection: ReturnType<typeof useInteractionSelection>,
) {
  const providerStatus = interactionChecker.getProviderStatus();
  const [evaluationState, setEvaluationState] = useState<{
    readonly key: string;
    readonly outcome: InteractionCheckOutcome;
  } | null>(null);
  const evaluationSeq = useRef(0);
  const totalSelected =
    selection.products.length + selection.ingredients.length;
  const evaluationKey =
    generationId && totalSelected > 0
      ? JSON.stringify({
          generationId,
          online,
          products: selection.products.map((item) => item.id),
          ingredients: selection.ingredients.map((item) => item.id),
        })
      : null;

  useEffect(() => {
    const seq = ++evaluationSeq.current;
    if (!evaluationKey) return;
    void interactionChecker
      .evaluate({
        productIds: selection.products.map((item) => item.id),
        ingredientIds: selection.ingredients.map((item) => item.id),
        online,
      })
      .then(
        (result) => {
          if (seq === evaluationSeq.current)
            setEvaluationState({ key: evaluationKey, outcome: result });
        },
        () => {
          if (seq === evaluationSeq.current)
            setEvaluationState({
              key: evaluationKey,
              outcome: { status: 'error', provider: providerStatus },
            });
        },
      );
  }, [
    evaluationKey,
    interactionChecker,
    online,
    providerStatus,
    selection.ingredients,
    selection.products,
  ]);

  const outcome =
    evaluationKey && evaluationState?.key === evaluationKey
      ? evaluationState.outcome
      : null;
  return {
    providerStatus,
    outcome,
    evaluating: Boolean(evaluationKey && outcome === null),
  };
}

function useDerivedEvaluationMetrics(evaluation: InteractionEvaluation | null) {
  const coveredNoRecordPairs = useMemo(
    () =>
      evaluation
        ? evaluation.evaluatedPairCoverage.filter(
            (entry) => entry.status === 'covered-no-record',
          )
        : [],
    [evaluation],
  );
  const uncoveredOrUnavailablePairs = useMemo(
    () =>
      evaluation
        ? evaluation.evaluatedPairCoverage.filter(
            (entry) =>
              entry.status === 'not-covered' ||
              entry.status === 'unsupported-context',
          )
        : [],
    [evaluation],
  );
  const evaluatedPairCount = useMemo(
    () =>
      evaluation
        ? evaluation.evaluatedPairCoverage.filter(
            (entry) =>
              entry.status === 'reported' ||
              entry.status === 'covered-no-record',
          ).length
        : 0,
    [evaluation],
  );
  const evidenceByInteractionId = useMemo(() => {
    const map = new Map<string, InteractionEvaluation['evidence'][number][]>();
    if (!evaluation) return map;
    for (const item of evaluation.evidence) {
      const existing = map.get(item.interactionId) ?? [];
      existing.push(item);
      map.set(item.interactionId, existing);
    }
    return map;
  }, [evaluation]);

  return {
    coveredNoRecordPairs,
    uncoveredOrUnavailablePairs,
    evaluatedPairCount,
    evidenceByInteractionId,
  };
}

interface InteractionTrayProps {
  readonly hasGeneration: boolean;
  readonly query: string;
  readonly onQueryChange: (next: string) => void;
  readonly productMatches: MedicationSearchResponse | null;
  readonly matchingIngredients: readonly ActiveIngredient[];
  readonly selection: ReturnType<typeof useInteractionSelection>;
  readonly evaluation: InteractionEvaluation | null;
  readonly productNames: Readonly<Record<string, string>>;
  readonly ingredientNames: Readonly<Record<string, string>>;
  readonly totalItems: number;
  readonly uniqueIngredientCount: number;
  readonly totalPairCount: number;
  readonly onClearProductSearch: () => void;
  readonly onAnnounce: (message: string) => void;
}

function InteractionTray({
  hasGeneration,
  query,
  onQueryChange,
  productMatches,
  matchingIngredients,
  selection,
  evaluation,
  productNames,
  ingredientNames,
  totalItems,
  uniqueIngredientCount,
  totalPairCount,
  onClearProductSearch,
  onAnnounce,
}: InteractionTrayProps) {
  return (
    <div className="interactions-tray">
      <div className="interactions-tray-header">
        <h2>Selected medications and ingredients</h2>
        <span className="interactions-tray-meta">
          ({pluralize(totalItems, 'item', 'items')} ·{' '}
          {pluralize(
            uniqueIngredientCount,
            'unique ingredient',
            'unique ingredients',
          )}{' '}
          · {pluralize(totalPairCount, 'pair', 'pairs')})
        </span>
      </div>

      <div className="interactions-add-control">
        <label htmlFor="interaction-add-input">
          Add medication or active ingredient
        </label>
        <div className="interactions-add-row">
          <input
            id="interaction-add-input"
            type="search"
            value={query}
            disabled={!hasGeneration}
            autoComplete="off"
            placeholder="Search medications or active ingredients…"
            onChange={(event) => onQueryChange(event.currentTarget.value)}
          />
          <Link
            className="interactions-catalogue-link"
            to="/search"
            tabIndex={0}
          >
            From local catalogue
          </Link>
        </div>

        {!hasGeneration && (
          <p className="interactions-no-dataset" role="status">
            No active local dataset is loaded in this browser.{' '}
            <Link to="/status" tabIndex={0}>
              Check dataset status
            </Link>
            .
          </p>
        )}

        {hasGeneration && query.trim().length > 0 && (
          <InteractionSuggestionsList
            productMatches={productMatches}
            matchingIngredients={matchingIngredients}
            selection={selection}
            onAddProduct={(id, displayName) => {
              selection.addProduct({ id, displayName });
              onQueryChange('');
              onClearProductSearch();
              onAnnounce(`Added ${displayName} to interaction check.`);
            }}
            onAddIngredient={(id, displayName) => {
              selection.addIngredient({ id, displayName });
              onQueryChange('');
              onClearProductSearch();
              onAnnounce(`Added ${displayName} to interaction check.`);
            }}
          />
        )}
      </div>

      <SelectedItemsList
        selection={selection}
        evaluation={evaluation}
        productNames={productNames}
        ingredientNames={ingredientNames}
        onAnnounce={onAnnounce}
      />

      <TrayNotices
        evaluation={evaluation}
        productNames={productNames}
        ingredientNames={ingredientNames}
      />
    </div>
  );
}

function filterMatchingIngredients(
  query: string,
  selectableIngredients: readonly ActiveIngredient[],
): readonly ActiveIngredient[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];
  return selectableIngredients
    .filter((ingredient) => {
      const dci =
        ingredient.dci.status === 'present'
          ? ingredient.dci.value.toLowerCase()
          : '';
      return (
        ingredient.preferredName.toLowerCase().includes(trimmed) ||
        dci.includes(trimmed)
      );
    })
    .slice(0, 6);
}

function ProviderStatusBanner({
  providerStatus,
  schemaVersion,
}: {
  readonly providerStatus: ReturnType<
    InteractionCheckerService['getProviderStatus']
  >;
  readonly schemaVersion: number | null;
}) {
  const schemaSuffix = schemaVersion ? ` · Local store v${schemaVersion}` : '';
  if (providerStatus.status === 'unavailable') {
    return (
      <p className="interactions-banner" role="status">
        Interaction provider unavailable{schemaSuffix} · No approved clinical
        interaction provider is configured.
      </p>
    );
  }
  if (providerStatus.synthetic || !providerStatus.clinicalReleaseApproved) {
    return (
      <p className="interactions-banner" role="status">
        Synthetic development provider{schemaSuffix} · Not for clinical use
      </p>
    );
  }
  return null;
}

interface InteractionsPageProps {
  readonly dataset: DatasetStateSource;
  readonly search: MedicationSearchService;
  readonly interactionChecker: InteractionCheckerService;
  readonly schemaVersion?: number | null;
}

function summarizeEvaluation(
  outcome: InteractionCheckOutcome | null,
  selection: ReturnType<typeof useInteractionSelection>,
) {
  const readyOutcome = outcome?.status === 'ready' ? outcome : null;
  const evaluation = readyOutcome?.evaluation ?? null;
  return {
    readyOutcome,
    evaluation,
    ingredientNames: readyOutcome?.ingredientNames ?? {},
    productNames: readyOutcome?.productNames ?? {},
    totalItems: selection.products.length + selection.ingredients.length,
    uniqueIngredientCount: evaluation
      ? evaluation.evaluatedIngredientIds.length
      : 0,
    totalPairCount: evaluation
      ? evaluation.pairLimit
        ? evaluation.pairLimit.pairCount
        : evaluation.evaluatedPairCoverage.length
      : 0,
  };
}

/** Lazy-loaded multi-drug interaction checker backed by the pinned local dataset. */
export function InteractionsPage({
  dataset,
  search,
  interactionChecker,
  schemaVersion = null,
}: InteractionsPageProps) {
  const datasetState = useSyncExternalStore(
    dataset.subscribe,
    dataset.getState,
  );
  const generation = generationOf(datasetState);
  const generationId = generation?.generationId ?? null;
  const online = useOnlineStatus();
  const selection = useInteractionSelection();
  const [query, setQuery] = useState('');
  const [announcement, setAnnouncement] = useState('');

  useRouteHeadingFocus();

  const selectableIngredients = useSelectableIngredients(
    generationId,
    interactionChecker,
  );
  const { productMatches, clearProductSearch } = useProductSuggestions(
    generationId,
    query,
    search,
  );
  const { providerStatus, outcome, evaluating } = useInteractionEvaluation(
    generationId,
    online,
    interactionChecker,
    selection,
  );
  const matchingIngredients = useMemo(
    () => filterMatchingIngredients(query, selectableIngredients),
    [query, selectableIngredients],
  );
  const summary = summarizeEvaluation(outcome, selection);
  const metrics = useDerivedEvaluationMetrics(summary.evaluation);

  return (
    <section
      className="interactions-page"
      aria-labelledby="interactions-title"
      data-testid="interactions-page"
    >
      <h1 id="interactions-title" tabIndex={-1}>
        Multi-drug interaction checker
      </h1>
      <p className="lead">
        Evaluate pairwise drug interactions across your active local medication
        catalogue.
      </p>
      <ProviderStatusBanner
        providerStatus={providerStatus}
        schemaVersion={schemaVersion}
      />
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <InteractionTray
        hasGeneration={Boolean(generation)}
        query={query}
        onQueryChange={setQuery}
        productMatches={productMatches}
        matchingIngredients={matchingIngredients}
        selection={selection}
        evaluation={summary.evaluation}
        productNames={summary.productNames}
        ingredientNames={summary.ingredientNames}
        totalItems={summary.totalItems}
        uniqueIngredientCount={summary.uniqueIngredientCount}
        totalPairCount={summary.totalPairCount}
        onClearProductSearch={clearProductSearch}
        onAnnounce={setAnnouncement}
      />
      <PairwiseEvaluationSection
        evaluating={evaluating}
        outcome={outcome}
        readyOutcome={summary.readyOutcome}
        evaluation={summary.evaluation}
        ingredientNames={summary.ingredientNames}
        totalItems={summary.totalItems}
        uniqueIngredientCount={summary.uniqueIngredientCount}
        totalPairCount={summary.totalPairCount}
        evaluatedPairCount={metrics.evaluatedPairCount}
        coveredNoRecordPairs={metrics.coveredNoRecordPairs}
        uncoveredOrUnavailablePairs={metrics.uncoveredOrUnavailablePairs}
        evidenceByInteractionId={metrics.evidenceByInteractionId}
      />
    </section>
  );
}
