import {
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Link, useSearchParams } from 'react-router';
import type {
  DatasetStateSource,
  DatasetUpdateState,
  LocalDatasetGeneration,
  RecentSearchEntry,
} from '@intermed/domain';
import type {
  MedicationSearchResponse,
  MedicationSearchService,
} from '../application/medication-search';
import { datasetAgeText } from './dataset-age';
import { getSearchStatusMessage } from './search-status';
import type { SearchStatus } from './search-status';
import type { PreferencesService } from '../application/preferences';
import { ConfirmationDialog } from './ConfirmationDialog';
import { useRouteHeadingFocus } from './route-focus';
import { createDisambiguatedSearchResults } from './search-disambiguation';

const SEARCH_DEBOUNCE_MS = 200;
type SearchState =
  | {
      status: 'success';
      query: string;
      generationId: string;
      retryRevision: number;
      revision: number;
      response: MedicationSearchResponse;
    }
  | {
      status: 'error';
      query: string;
      generationId: string;
      retryRevision: number;
      revision: number;
    };

interface RecentSearchLoad {
  readonly generationId: string;
  readonly queryRevision: number;
  readonly status: 'ready' | 'error';
  readonly entries: readonly RecentSearchEntry[];
}

function generationOf(
  state: DatasetUpdateState,
): LocalDatasetGeneration | null {
  return 'generation' in state ? state.generation : null;
}

/** Local-only nonclinical search through the active, pinned dataset generation. */
export function MedicationSearchPage({
  dataset,
  search,
  preferences,
}: {
  dataset: DatasetStateSource;
  search: MedicationSearchService;
  preferences: PreferencesService;
}) {
  const state = useSyncExternalStore(dataset.subscribe, dataset.getState);
  const generation = generationOf(state);
  const generationId = generation?.generationId ?? null;
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState(() => searchParams.get('q') ?? '');
  const setSearchParamsRef = useRef(setSearchParams);
  const queryUrlSyncTimeout = useRef<number | null>(null);
  const [searchState, setSearchState] = useState<SearchState | null>(null);
  const [retryRevision, setRetryRevision] = useState(0);
  const [recentLoad, setRecentLoad] = useState<RecentSearchLoad | null>(null);
  const [queryRevision, setQueryRevision] = useState(0);
  const [recentDialogOpen, setRecentDialogOpen] = useState(false);
  const [recentNotice, setRecentNotice] = useState('');
  const [recentError, setRecentError] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const resultListRef = useRef<HTMLOListElement>(null);
  const requestRevision = useRef(0);
  const hasQuery = query.trim().length > 0;
  const currentRecentLoad =
    generationId &&
    !hasQuery &&
    recentLoad?.generationId === generationId &&
    recentLoad.queryRevision === queryRevision
      ? recentLoad
      : null;
  const recentSearches = currentRecentLoad?.entries ?? [];
  const recentLoading = Boolean(
    generationId && !hasQuery && !currentRecentLoad,
  );

  // This route's chunk resolves after the App's pathname effect, so the heading
  // takes the pending route focus once it is in the document.
  useRouteHeadingFocus();

  // React Router hands out a new setSearchParams identity on every location
  // change, so the latest one is kept here instead of being a dependency of the
  // debounced URL write below.
  useEffect(() => {
    setSearchParamsRef.current = setSearchParams;
  }, [setSearchParams]);

  function cancelQueryUrlSync() {
    const timeout = queryUrlSyncTimeout.current;
    if (timeout === null) return;
    window.clearTimeout(timeout);
    queryUrlSyncTimeout.current = null;
  }

  // Keep the settled query in the URL so the browser Back button restores it.
  // The write is debounced like the search itself and replaces the current
  // history entry, so typing never creates history entries.
  //
  // The effect depends on the query alone. Route pages load lazily, so while a
  // detail chunk arrives React keeps this page mounted and the changing
  // location gives setSearchParams a new identity: depending on it would
  // reschedule this write, which would then navigate back to /search from the
  // page the user just opened. The pathname recorded when the debounce is
  // scheduled drops such a write, and opening a result cancels it outright.
  useEffect(() => {
    const pathnameAtSchedule = window.location.pathname;
    const timeout = window.setTimeout(() => {
      queryUrlSyncTimeout.current = null;
      if (window.location.pathname !== pathnameAtSchedule) return;
      setSearchParamsRef.current(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (query.trim()) next.set('q', query);
          else next.delete('q');
          return next;
        },
        { replace: true },
      );
    }, SEARCH_DEBOUNCE_MS);
    queryUrlSyncTimeout.current = timeout;
    return () => {
      window.clearTimeout(timeout);
      if (queryUrlSyncTimeout.current === timeout)
        queryUrlSyncTimeout.current = null;
    };
  }, [query]);

  useEffect(() => {
    if (!generationId || hasQuery) return;
    let current = true;
    void preferences.listRecentSearches().then(
      (entries) => {
        if (current)
          setRecentLoad({
            generationId,
            queryRevision,
            status: 'ready',
            entries,
          });
      },
      () => {
        if (current) {
          setRecentLoad({
            generationId,
            queryRevision,
            status: 'error',
            entries: [],
          });
          setRecentError(
            'Recent searches could not be read from this browser.',
          );
        }
      },
    );
    return () => {
      current = false;
    };
  }, [generationId, hasQuery, preferences, queryRevision]);

  useEffect(() => {
    const revision = ++requestRevision.current;
    const normalizedQuery = query.trim();
    if (!generationId || !normalizedQuery) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      void search.search(query, controller.signal).then(
        (response) => {
          if (
            controller.signal.aborted ||
            revision !== requestRevision.current ||
            response.generationId !== generationId
          )
            return;
          setSearchState({
            status: 'success',
            query,
            generationId,
            retryRevision,
            revision,
            response,
          });
        },
        () => {
          if (controller.signal.aborted || revision !== requestRevision.current)
            return;
          setSearchState({
            status: 'error',
            query,
            generationId,
            retryRevision,
            revision,
          });
        },
      );
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [generationId, query, retryRevision, search]);

  const currentSearchState =
    searchState?.query === query &&
    searchState.generationId === generationId &&
    searchState.retryRevision === retryRevision
      ? searchState
      : null;
  const result =
    currentSearchState?.status === 'success'
      ? currentSearchState.response
      : null;
  const searchError = currentSearchState?.status === 'error';
  const statusSearch: SearchStatus = currentSearchState
    ? currentSearchState.status === 'error'
      ? { status: 'error' }
      : { status: 'success', response: currentSearchState.response }
    : generation && query.trim()
      ? { status: 'pending' }
      : null;
  const statusMessage = getSearchStatusMessage({
    datasetState: state,
    query,
    search: statusSearch,
  });

  function updateQuery(next: string) {
    setSearchState(null);
    setRecentError('');
    setRecentNotice('');
    setQueryRevision((revision) => revision + 1);
    setQuery(next);
  }

  function clearSearch() {
    cancelQueryUrlSync();
    updateQuery('');
    searchInputRef.current?.focus();
  }

  const disambiguatedResults =
    result && result.results.length > 0
      ? createDisambiguatedSearchResults(result.results, query)
      : [];

  const focusResult = (index: number) =>
    resultListRef.current?.querySelectorAll('a')[index]?.focus();

  function onResultKeyDown(
    index: number,
    event: KeyboardEvent<HTMLAnchorElement>,
  ) {
    const { key } = event;
    if (key === 'Enter') return cancelQueryUrlSync();
    const last = disambiguatedResults.length - 1;
    if (key === 'ArrowDown') focusResult(Math.min(index + 1, last));
    else if (key === 'ArrowUp')
      if (index === 0) searchInputRef.current?.focus();
      else focusResult(index - 1);
    else if (key === 'Home') focusResult(0);
    else if (key === 'End') focusResult(last);
    else return;
    event.preventDefault();
  }

  function recordOpenedSearch(datasetVersionId: string) {
    cancelQueryUrlSync();
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return;
    void preferences
      .recordOpenedSearch(trimmedQuery, datasetVersionId)
      .catch(() => {
        setRecentError('Recent search could not be saved in this browser.');
      });
  }

  async function clearRecentSearches() {
    try {
      await preferences.clearRecentSearches();
      setRecentDialogOpen(false);
      if (generationId)
        setRecentLoad({
          generationId,
          queryRevision,
          status: 'ready',
          entries: [],
        });
      setRecentNotice('Recent searches cleared.');
      setRecentError('');
    } catch {
      setRecentDialogOpen(false);
      setRecentError('Recent searches could not be cleared from this browser.');
    }
  }

  return (
    <section
      className="medication-search-page"
      aria-labelledby="medication-search-title"
      data-testid="medication-search-page"
      data-search-revision={
        currentSearchState?.status === 'success'
          ? currentSearchState.revision
          : 0
      }
      data-index-duration-ms={result?.indexDurationMilliseconds ?? 0}
      data-index-product-count={result?.indexedProductCount ?? 0}
      data-search-duration-ms={result?.searchDurationMilliseconds ?? 0}
    >
      <h1 id="medication-search-title" ref={headingRef} tabIndex={-1}>
        Local medication search
      </h1>
      <p className="lead">
        Search candidates from the dataset stored in this browser. This is a
        development feature and does not support care decisions.
      </p>

      {generation && (
        <>
          <dl className="search-dataset-meta">
            <div>
              <dt>Active dataset version</dt>
              <dd>{generation.version}</dd>
            </div>
            <div>
              <dt>Downloaded</dt>
              <dd>
                {generation.downloadedAt} (
                {datasetAgeText(generation.downloadedAt)})
              </dd>
            </div>
          </dl>
          {generation.synthetic && (
            <p className="synthetic-label">
              Synthetic development data — not for clinical use.
            </p>
          )}
        </>
      )}

      <div className="search-control">
        <label htmlFor="local-medication-search">
          Search local medications by name, active ingredient, ATC code, CIM
          code, or manufacturer
        </label>
        <div className="search-input-row">
          <input
            ref={searchInputRef}
            id="local-medication-search"
            type="search"
            value={query}
            disabled={!generation}
            autoComplete="off"
            aria-describedby="local-medication-search-help"
            onChange={(event) => updateQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'ArrowDown' &&
                disambiguatedResults.length > 0
              ) {
                event.preventDefault();
                focusResult(0);
              } else if (event.key === 'Escape' && query.length > 0) {
                event.preventDefault();
                clearSearch();
              }
            }}
          />
          {generation && query.length > 0 && (
            <button
              type="button"
              className="search-clear-button"
              aria-label="Clear search"
              onClick={clearSearch}
            >
              Clear
            </button>
          )}
        </div>
        <p id="local-medication-search-help">
          Search reads only this browser’s active dataset. Your query is not
          sent to a server. Choose a result to continue; no product is selected
          automatically.
        </p>
      </div>

      <p
        className="search-status"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {statusMessage}
      </p>
      {generation && !hasQuery && (
        <section
          className="recent-search-panel"
          aria-labelledby="recent-search-title"
        >
          <h2 id="recent-search-title">Recent searches</h2>
          {recentNotice && (
            <p className="preferences-status" role="status" aria-live="polite">
              {recentNotice}
            </p>
          )}
          {recentError && <p role="alert">{recentError}</p>}
          {recentLoading && <p aria-live="polite">Reading recent searches.</p>}
          {currentRecentLoad?.status === 'error' && !recentError && (
            <p role="alert">
              Recent searches could not be read from this browser.
            </p>
          )}
          {currentRecentLoad?.status === 'ready' &&
            recentSearches.length === 0 && <p>No recent searches yet.</p>}
          {currentRecentLoad?.status === 'ready' &&
            recentSearches.length > 0 && (
              <>
                <ul className="recent-search-list" aria-label="Recent searches">
                  {recentSearches.map((entry) => (
                    <li key={entry.id}>
                      <button
                        className="recent-search-item"
                        type="button"
                        aria-label={`Search again for ${entry.query}`}
                        onClick={() => updateQuery(entry.query)}
                      >
                        {entry.query}
                      </button>
                      <time dateTime={entry.occurredAt}>
                        {entry.occurredAt}
                      </time>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => {
                    setRecentNotice('');
                    setRecentError('');
                    setRecentDialogOpen(true);
                  }}
                >
                  Clear recent searches
                </button>
              </>
            )}
        </section>
      )}
      {searchError && (
        <div className="search-error" role="alert">
          <p>
            Search is temporarily unavailable. Try again or check{' '}
            <Link to="/status" tabIndex={0}>
              dataset status
            </Link>
            .
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchState(null);
              setRetryRevision((current) => current + 1);
            }}
          >
            Retry search
          </button>
        </div>
      )}
      {!generation && (
        <p>
          <Link to="/status" tabIndex={0}>
            Dataset status
          </Link>
        </p>
      )}
      {disambiguatedResults.length > 0 && (
        <ol
          ref={resultListRef}
          className="search-result-list"
          aria-label="Medication search results"
        >
          {disambiguatedResults.map((row, index) => {
            const product = row.match.record.product;
            const path = `/medication/${encodeURIComponent(product.id)}`;
            const href = hasQuery
              ? {
                  pathname: path,
                  search: `?${new URLSearchParams({ q: query })}`,
                }
              : path;
            return (
              <li key={product.id} className="search-result">
                <Link
                  to={href}
                  tabIndex={0}
                  aria-label={row.ariaLabel}
                  onClick={() => recordOpenedSearch(product.datasetVersionId)}
                  onKeyDown={(event) => onResultKeyDown(index, event)}
                >
                  <span className="search-result-header">
                    <span className="search-result-name">
                      {product.commercialName}
                    </span>
                    {product.status !== 'active' && (
                      <span
                        className="search-result-badge"
                        data-status={product.status}
                      >
                        {row.catalogueStatus}
                      </span>
                    )}
                  </span>
                  <div className="search-result-details">
                    {row.summary && (
                      <span className="search-result-primary">
                        {row.summary}
                      </span>
                    )}
                    {row.warning && (
                      <span className="search-result-warning">
                        {row.warning}
                      </span>
                    )}
                    {row.meta && (
                      <span className="search-result-meta">{row.meta}</span>
                    )}
                  </div>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
      {recentDialogOpen && (
        <ConfirmationDialog
          title="Clear recent searches?"
          message="This removes recent searches from this browser."
          confirmLabel="Clear searches"
          fallbackFocusRef={headingRef}
          onCancel={() => setRecentDialogOpen(false)}
          onConfirm={clearRecentSearches}
        />
      )}
    </section>
  );
}
