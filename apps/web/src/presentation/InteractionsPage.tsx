import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import type {
  ActiveIngredient,
  DatasetStateSource,
  DatasetUpdateState,
  DrugInteraction,
  InteractionEvaluation,
  InteractionEvidence,
  InteractionIncompleteReason,
  LocalDatasetGeneration,
  MedicationSearchMatch,
  UnresolvedInteractionInput,
} from '@intermed/domain';
import type {
  InteractionCheckOutcome,
  InteractionCheckService,
  InteractionProviderInfo,
  SelectedInteractionItem,
} from '../application/interactions';
import type { MedicationSearchService } from '../application/medication-search';
import { datasetAgeText } from './dataset-age';
import { useRouteHeadingFocus } from './route-focus';

const NOT_PROVIDED = 'Not provided by source';

function activeGenerationOf(
  state: DatasetUpdateState,
): LocalDatasetGeneration | null {
  return 'generation' in state ? state.generation : null;
}

function statusHeading(status: InteractionEvaluation['status']): string {
  switch (status) {
    case 'reported':
      return 'Reported interactions';
    case 'no-reported-record':
      return 'No reported interaction within evaluated coverage';
    case 'incomplete':
      return 'Incomplete coverage';
    case 'unavailable':
      return 'Unavailable';
  }
}

function incompleteReasonText(reason: InteractionIncompleteReason): string {
  switch (reason) {
    case 'no-products-selected':
      return 'No products or active ingredients were selected.';
    case 'no-pairs-to-evaluate':
      return 'At least 2 distinct active ingredients are required to form an interaction pair.';
    case 'unresolved-inputs':
      return 'One or more selected products or ingredients could not be fully resolved.';
    case 'dataset-version-missing':
      return 'The active local dataset version metadata is missing.';
    case 'pair-limit-exceeded':
      return 'The number of unique ingredient pairs exceeds the configured limit; pairs were not truncated.';
    case 'provider-pair-coverage-incomplete':
      return 'The interaction provider did not return complete coverage for every pair.';
    case 'provider-pair-coverage-invalid':
      return 'The interaction provider returned invalid pair coverage metadata.';
    case 'provider-version-mismatch':
      return 'The provider response version did not match its active descriptor.';
    case 'record-pair-outside-request':
      return 'The provider returned a record outside the requested ingredient pairs.';
    case 'record-dataset-version-mismatch':
      return 'A returned record did not match the pinned local dataset version.';
    case 'outdated-record-source-version':
      return 'A returned record came from an older provider source version.';
    case 'only-inactive-records':
      return 'Only superseded or withdrawn records were returned for one or more pairs.';
    case 'evidence-link-invalid':
      return 'One or more evidence links could not be resolved.';
    case 'unsupported-context':
      return 'The interaction provider does not support the required clinical context.';
    case 'stale-source-data':
      return 'The interaction provider marked one or more covered pairs as stale.';
  }
}

function unavailableReasonText(reason: string | undefined): string {
  switch (reason) {
    case 'online-required':
      return 'This interaction provider requires an online connection while the device is offline.';
    case 'rights-not-permitted':
      return 'Interaction provider rights do not permit evaluation in this environment.';
    case 'provider-timeout':
      return 'The interaction provider timed out before returning a result.';
    case 'provider-error':
      return 'The interaction provider failed while evaluating the selected pairs.';
    default:
      return reason
        ? `Provider unavailable (${reason}).`
        : 'The interaction provider is currently unavailable.';
  }
}

function unresolvedInputText(
  input: UnresolvedInteractionInput,
  productNames: Readonly<Record<string, string>>,
  ingredientNames: Readonly<Record<string, string>>,
): string {
  const subject = input.productId
    ? (productNames[input.productId] ?? input.productId)
    : input.ingredientId
      ? (ingredientNames[input.ingredientId] ?? input.ingredientId)
      : 'Selection';
  switch (input.reason) {
    case 'product-not-found':
      return `${subject}: product was not found in the active local dataset.`;
    case 'no-ingredients':
      return `${subject}: no active ingredients are recorded in the local dataset.`;
    case 'unresolved-mapping':
      return `${subject}: one or more ingredient mappings are unresolved.`;
    case 'unreviewed-ingredient-mapping':
      return `${subject}: ingredient crosswalk mapping is unreviewed, so complete coverage cannot be claimed.`;
    case 'unknown-ingredient':
      return `${subject}: active ingredient was not found in the active local dataset.`;
    case 'dataset-version-mismatch':
      return `${subject}: record belongs to a different dataset version.`;
    default:
      return `${subject}: ${input.reason}.`;
  }
}

function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

function fieldOrNotProvided(value: string | undefined): string {
  return value && value.trim().length > 0 ? value : NOT_PROVIDED;
}

function InteractionFindingCard({
  interaction,
  evidenceById,
  ingredientNames,
  provider,
  generation,
}: {
  readonly interaction: DrugInteraction;
  readonly evidenceById: ReadonlyMap<string, InteractionEvidence>;
  readonly ingredientNames: Readonly<Record<string, string>>;
  readonly provider: InteractionProviderInfo;
  readonly generation: LocalDatasetGeneration;
}) {
  const nameA =
    ingredientNames[interaction.ingredientAId] ?? interaction.ingredientAId;
  const nameB =
    ingredientNames[interaction.ingredientBId] ?? interaction.ingredientBId;
  const linkedEvidence = interaction.evidenceIds
    .map((id) => evidenceById.get(id))
    .filter((item): item is InteractionEvidence => item !== undefined);

  return (
    <article className="interactions-finding">
      <h3>
        {nameA} + {nameB}
      </h3>
      <dl className="interactions-finding-details">
        <div>
          <dt>Source severity</dt>
          <dd>{fieldOrNotProvided(interaction.severity)}</dd>
        </div>
        <div>
          <dt>Mechanism</dt>
          <dd>{fieldOrNotProvided(interaction.mechanism)}</dd>
        </div>
        <div>
          <dt>Clinical effect</dt>
          <dd>{fieldOrNotProvided(interaction.clinicalEffect)}</dd>
        </div>
        <div>
          <dt>Management</dt>
          <dd>{fieldOrNotProvided(interaction.management)}</dd>
        </div>
        <div>
          <dt>Monitoring</dt>
          <dd>{fieldOrNotProvided(interaction.monitoring)}</dd>
        </div>
        <div>
          <dt>Alternatives</dt>
          <dd>{fieldOrNotProvided(interaction.alternatives)}</dd>
        </div>
        <div>
          <dt>Evidence level</dt>
          <dd>{fieldOrNotProvided(interaction.evidenceLevel)}</dd>
        </div>
      </dl>
      {linkedEvidence.length > 0 && (
        <div className="interactions-evidence">
          <h4>Source references</h4>
          <ul>
            {linkedEvidence.map((item) => (
              <li key={item.id}>
                {item.title ?? item.sourceReferenceId ?? item.id}
                {item.organization ? ` — ${item.organization}` : ''}
                {item.publicationDate ? ` (${item.publicationDate})` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      <footer className="interactions-finding-footer">
        Source: {provider.displayName} · Version {interaction.sourceVersion} ·
        Updated {interaction.lastUpdated} · Local dataset {generation.version} (
        {datasetAgeText(generation.downloadedAt)})
      </footer>
    </article>
  );
}

function EvaluationResultsSection({
  outcome,
}: {
  readonly outcome: Extract<InteractionCheckOutcome, { kind: 'evaluated' }>;
}) {
  const { evaluation, generation, provider, productNames, ingredientNames } =
    outcome;
  const evaluatedCount = evaluation.evaluatedPairCoverage.filter(
    (entry) =>
      entry.status === 'reported' || entry.status === 'covered-no-record',
  ).length;
  const totalPairs =
    evaluation.pairLimit?.pairCount ?? evaluation.evaluatedPairCoverage.length;
  const evidenceById = new Map(
    evaluation.evidence.map((entry) => [entry.id, entry]),
  );

  return (
    <section
      className="interactions-results"
      aria-labelledby="interactions-results-heading"
    >
      <h2 id="interactions-results-heading">Evaluation results</h2>
      <p className="interactions-summary" role="status">
        Status: {statusHeading(evaluation.status)} · {evaluatedCount} of{' '}
        {totalPairs} unique pairs evaluated · {provider.displayName}{' '}
        {provider.descriptor.sourceVersion} ·{' '}
        {evaluation.coverageComplete
          ? 'Coverage complete'
          : 'Coverage incomplete'}
        . Local dataset {generation.version} (
        {datasetAgeText(generation.downloadedAt)}). No reported interaction
        within evaluated coverage is not proof of safety.
      </p>

      {evaluation.status === 'unavailable' && (
        <div className="interactions-callout" role="alert">
          <h3>Provider unavailable</h3>
          <p>{unavailableReasonText(evaluation.unavailableReason)}</p>
        </div>
      )}

      {evaluation.pairLimit && (
        <div className="interactions-callout" role="alert">
          <h3>Pair limit exceeded</h3>
          <p>
            {evaluation.pairLimit.ingredientCount} distinct active ingredients
            require {evaluation.pairLimit.pairCount} unique pairs, which exceeds
            the configured limit of {evaluation.pairLimit.maxPairs} pairs.
            Evaluation stopped without silently truncating pairs.
          </p>
        </div>
      )}

      {evaluation.duplicateExposure.length > 0 && (
        <div className="interactions-duplicate-notice" role="note">
          <h3>
            Duplicate ingredient exposure (separate from drug–drug interactions)
          </h3>
          <ul>
            {evaluation.duplicateExposure.map((entry) => {
              const ingredientLabel =
                ingredientNames[entry.ingredientId] ?? entry.ingredientId;
              const sources = [
                ...entry.productIds.map((id) => productNames[id] ?? id),
                ...(entry.directInput
                  ? ['direct active ingredient input']
                  : []),
              ];
              return (
                <li key={entry.ingredientId}>
                  <strong>{ingredientLabel}</strong> appears in:{' '}
                  {sources.join(', ')}.
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {evaluation.selectedProductToIngredientMappings.length > 0 && (
        <div className="interactions-expansion">
          <h3>Product-to-ingredient expansion</h3>
          <ul>
            {evaluation.selectedProductToIngredientMappings.map((mapping) => {
              const productLabel =
                productNames[mapping.productId] ?? mapping.productId;
              const resolved = mapping.ingredientIds.map(
                (id) => ingredientNames[id] ?? id,
              );
              return (
                <li key={mapping.productId}>
                  <strong>{productLabel}</strong>
                  {resolved.length > 1 ? ' (combination product)' : ''} →{' '}
                  {resolved.length > 0
                    ? resolved.join(', ')
                    : 'No confirmed active ingredients resolved'}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {(evaluation.unresolvedInputs.length > 0 ||
        evaluation.incompleteReasons.length > 0) && (
        <div className="interactions-callout" role="note">
          <h3>Coverage limitations</h3>
          <ul>
            {evaluation.incompleteReasons.map((reason) => (
              <li key={reason}>{incompleteReasonText(reason)}</li>
            ))}
            {evaluation.unresolvedInputs.map((input, index) => (
              <li
                key={`${input.productId ?? ''}-${input.ingredientId ?? ''}-${input.reason}-${index}`}
              >
                {unresolvedInputText(input, productNames, ingredientNames)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {evaluation.interactions.length > 0 ? (
        <div className="interactions-findings-list">
          {evaluation.interactions.map((interaction) => (
            <InteractionFindingCard
              key={interaction.id}
              interaction={interaction}
              evidenceById={evidenceById}
              ingredientNames={ingredientNames}
              provider={provider}
              generation={generation}
            />
          ))}
        </div>
      ) : (
        evaluation.status === 'no-reported-record' && (
          <p className="interactions-note">
            No interaction records were reported by {provider.displayName} (
            {provider.descriptor.sourceVersion}) for the evaluated pairs.
            Absence of a reported record is not proof of safety.
          </p>
        )
      )}
    </section>
  );
}

/**
 * Dedicated `/interactions` route for evaluating 2 to 40 products or active
 * ingredients against the pinned local dataset and synthetic development provider.
 */
export function InteractionsPage({
  dataset,
  search,
  interactions,
}: {
  readonly dataset: DatasetStateSource;
  readonly search: MedicationSearchService;
  readonly interactions: InteractionCheckService;
}) {
  useRouteHeadingFocus();
  const datasetState = useSyncExternalStore(
    dataset.subscribe,
    dataset.getState,
  );
  const selection = useSyncExternalStore(
    interactions.subscribeSelection,
    interactions.getSelection,
  );
  const online = useOnlineStatus();
  const generation = activeGenerationOf(datasetState);

  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{
    readonly query: string;
    readonly products: readonly MedicationSearchMatch[];
    readonly ingredients: readonly ActiveIngredient[];
  } | null>(null);
  const [actionNotice, setActionNotice] = useState('');
  const [evaluating, setEvaluating] = useState(false);
  const [outcome, setOutcome] = useState<InteractionCheckOutcome | null>(null);

  const trimmedQuery = query.trim();
  const hasActiveSearch = Boolean(trimmedQuery && generation);
  const resultsMatchQuery =
    hasActiveSearch && searchResults?.query === trimmedQuery;
  const searching = hasActiveSearch && !resultsMatchQuery;
  const productMatches = resultsMatchQuery ? searchResults.products : [];
  const ingredientMatches = resultsMatchQuery ? searchResults.ingredients : [];

  useEffect(() => {
    if (!trimmedQuery || !generation) return;
    const controller = new AbortController();
    let active = true;
    void Promise.all([
      search.search(trimmedQuery, controller.signal).catch(() => null),
      interactions.searchIngredients(trimmedQuery).catch(() => []),
    ]).then(([productResult, ingredientResult]) => {
      if (!active || controller.signal.aborted) return;
      setSearchResults({
        query: trimmedQuery,
        products: productResult ? productResult.results.slice(0, 8) : [],
        ingredients: ingredientResult.map((entry) => entry.ingredient),
      });
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [trimmedQuery, generation, search, interactions]);

  function handleAddProduct(match: MedicationSearchMatch) {
    const { product } = match.record;
    const result = interactions.addProduct({
      productId: product.id,
      label: product.commercialName,
      datasetVersionId: product.datasetVersionId,
    });
    if (result.status === 'added') {
      setActionNotice(
        `Added ${product.commercialName} to the interaction check.`,
      );
      setQuery('');
      setOutcome(null);
    } else if (result.status === 'already-selected') {
      setActionNotice(
        `${product.commercialName} is already in the interaction check.`,
      );
    } else if (result.status === 'limit-reached') {
      setActionNotice(
        `Maximum of ${interactions.maxItems} medications or active ingredients reached.`,
      );
    }
  }

  function handleAddIngredient(ingredient: ActiveIngredient) {
    const result = interactions.addIngredient({
      ingredientId: ingredient.id,
      label: ingredient.preferredName,
      datasetVersionId: ingredient.datasetVersionId,
    });
    if (result.status === 'added') {
      setActionNotice(
        `Added active ingredient ${ingredient.preferredName} to the interaction check.`,
      );
      setQuery('');
      setOutcome(null);
    } else if (result.status === 'already-selected') {
      setActionNotice(
        `${ingredient.preferredName} is already in the interaction check.`,
      );
    } else if (result.status === 'limit-reached') {
      setActionNotice(
        `Maximum of ${interactions.maxItems} medications or active ingredients reached.`,
      );
    }
  }

  function handleRemove(item: SelectedInteractionItem) {
    const id = item.kind === 'product' ? item.productId : item.ingredientId;
    interactions.removeItem(item.kind, id);
    setActionNotice(`Removed ${item.label} from the interaction check.`);
    setOutcome(null);
  }

  function handleClear() {
    interactions.clearSelection();
    setActionNotice('Cleared the interaction check list.');
    setOutcome(null);
  }

  async function handleEvaluate() {
    setEvaluating(true);
    setActionNotice('');
    try {
      const next = await interactions.evaluate({ online });
      setOutcome(next);
    } finally {
      setEvaluating(false);
    }
  }

  function resolvedIngredientsFor(
    item: SelectedInteractionItem,
  ): string | null {
    if (item.kind === 'ingredient') return item.label;
    if (outcome?.kind !== 'evaluated') return null;
    const mapping = outcome.evaluation.selectedProductToIngredientMappings.find(
      (entry) => entry.productId === item.productId,
    );
    if (!mapping || mapping.ingredientIds.length === 0) return null;
    return mapping.ingredientIds
      .map((id) => outcome.ingredientNames[id] ?? id)
      .join(', ');
  }

  return (
    <section
      className="interactions-page"
      aria-labelledby="interactions-title"
      data-testid="interactions-page"
    >
      <h1 id="interactions-title" tabIndex={-1}>
        Drug interaction checker
      </h1>
      <p className="lead">
        Check 2 to {interactions.maxItems} medications or active ingredients
        from the active local dataset. Uses a synthetic nonclinical provider for
        development only.
      </p>
      <div className="interactions-notice" role="note">
        Nonclinical development provider: results are synthetic and must not
        guide patient care.
      </div>

      {!generation && (
        <p className="interactions-callout" role="status">
          No active local medication dataset is available in this browser.{' '}
          <Link to="/status" tabIndex={0}>
            Check dataset status
          </Link>
        </p>
      )}

      <div className="interactions-selector">
        <div className="search-control">
          <label htmlFor="interactions-input">
            Add medication or active ingredient (2 to {interactions.maxItems})
          </label>
          <input
            id="interactions-input"
            type="search"
            value={query}
            disabled={!generation}
            placeholder="Search by product name or active ingredient..."
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        {searching && (
          <p className="interactions-hint" role="status">
            Searching local dataset…
          </p>
        )}

        {(productMatches.length > 0 || ingredientMatches.length > 0) && (
          <div
            className="interactions-suggestions"
            aria-label="Matching medications and active ingredients"
          >
            {productMatches.length > 0 && (
              <div>
                <h2 className="interactions-subheading">Products</h2>
                <ul className="interactions-suggestion-list">
                  {productMatches.map((match) => {
                    const { product, ingredientNames } = match.record;
                    const alreadyAdded = selection.some(
                      (item) =>
                        item.kind === 'product' &&
                        item.productId === product.id,
                    );
                    return (
                      <li key={product.id}>
                        <div>
                          <strong>{product.commercialName}</strong>
                          {product.strengthText.status === 'present'
                            ? ` · ${product.strengthText.value}`
                            : ''}
                          {ingredientNames.length > 0 && (
                            <span className="interactions-suggestion-meta">
                              {' '}
                              ({ingredientNames.join(', ')})
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={
                            alreadyAdded ||
                            selection.length >= interactions.maxItems
                          }
                          onClick={() => handleAddProduct(match)}
                        >
                          {alreadyAdded ? 'Added' : 'Add product'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {ingredientMatches.length > 0 && (
              <div>
                <h2 className="interactions-subheading">
                  Direct active ingredients
                </h2>
                <ul className="interactions-suggestion-list">
                  {ingredientMatches.map((ingredient) => {
                    const alreadyAdded = selection.some(
                      (item) =>
                        item.kind === 'ingredient' &&
                        item.ingredientId === ingredient.id,
                    );
                    return (
                      <li key={ingredient.id}>
                        <div>
                          <strong>{ingredient.preferredName}</strong>
                          <span className="interactions-suggestion-meta">
                            {' '}
                            (direct canonical ingredient)
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={
                            alreadyAdded ||
                            selection.length >= interactions.maxItems
                          }
                          onClick={() => handleAddIngredient(ingredient)}
                        >
                          {alreadyAdded ? 'Added' : 'Add ingredient'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="interactions-card">
          <p className="interactions-count">
            {selection.length} of {interactions.maxItems} selected (session
            only; not saved to browser storage)
          </p>
          {selection.length === 0 ? (
            <p className="interactions-empty">
              No medications or active ingredients selected yet. Search above or
              add a product from its detail page.
            </p>
          ) : (
            <ul
              className="interactions-selected-list"
              aria-label="Selected medications"
            >
              {selection.map((item) => {
                const key =
                  item.kind === 'product'
                    ? `product:${item.productId}`
                    : `ingredient:${item.ingredientId}`;
                const resolved = resolvedIngredientsFor(item);
                return (
                  <li key={key} className="interactions-selected-item">
                    <div>
                      <strong>{item.label}</strong>
                      {item.kind === 'ingredient' ? (
                        <span className="interactions-resolved">
                          {' '}
                          → direct active ingredient
                        </span>
                      ) : resolved ? (
                        <span className="interactions-resolved">
                          {' '}
                          → resolved ingredient: {resolved}
                        </span>
                      ) : (
                        <span className="interactions-resolved">
                          {' '}
                          → ingredients resolve on evaluation
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="interactions-link-button"
                      aria-label={`Remove ${item.label}`}
                      onClick={() => handleRemove(item)}
                    >
                      Remove
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="interactions-actions">
            <button
              type="button"
              disabled={evaluating || selection.length === 0 || !generation}
              onClick={() => void handleEvaluate()}
            >
              {evaluating ? 'Evaluating…' : 'Evaluate interactions'}
            </button>
            <button
              type="button"
              className="interactions-link-button"
              disabled={selection.length === 0}
              onClick={handleClear}
            >
              Clear list
            </button>
          </div>
          {actionNotice && (
            <p className="interactions-hint" role="status" aria-live="polite">
              {actionNotice}
            </p>
          )}
        </div>
      </div>

      {outcome?.kind === 'no-dataset' && (
        <p className="interactions-callout" role="alert">
          No active local dataset is available for evaluation. Check{' '}
          <Link to="/status" tabIndex={0}>
            Dataset status
          </Link>
          .
        </p>
      )}
      {outcome?.kind === 'dataset-changed' && (
        <p className="interactions-callout" role="alert">
          The active local dataset changed during evaluation. Run the check
          again against the active dataset.
        </p>
      )}
      {outcome?.kind === 'evaluated' && (
        <EvaluationResultsSection outcome={outcome} />
      )}
    </section>
  );
}
